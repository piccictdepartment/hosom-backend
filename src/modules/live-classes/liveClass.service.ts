import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { LiveClassStatus, Prisma, Role } from "../../generated/prisma/client.js";
import { notifyLater } from "../notifications/notification.service.js";
import { parseYouTubeVideoId, youtubeWatchUrl } from "../../utils/youtube.js";

function classWhen(date: Date) {
  return date.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function notifyClassStudents(
  row: { id: string; title: string; courseId: string; startsAt: Date; course?: { code: string } | null },
  actorId: string,
  title: string,
  message: string,
) {
  notifyLater(
    { courseStudents: [row.courseId], except: [actorId] },
    { title, message: `${row.course?.code ? `${row.course.code}: ` : ""}${message}`, entityType: "live-class", entityId: row.id, href: "/portal/student/learning-space" },
  );
}
import {
  assertCourseTeachingAccess,
  assertStudentEnrolled,
  isAcademicOversightRole,
  requireCourse,
  requireStudentForUser,
} from "../../utils/courseAccess.js";
import type {
  CreateLiveClassInput,
  ListLiveClassesQuery,
  SaveAttendanceInput,
  UpdateLiveClassInput,
} from "./liveClass.validation.js";

/** Students may open the classroom this many minutes before the start time. */
const JOIN_WINDOW_BEFORE_MS = 15 * 60 * 1000;
/** Joining later than this after the start is recorded as LATE. */
const LATE_AFTER_MS = 10 * 60 * 1000;

export type LivePhase = "LIVE" | "UPCOMING" | "PAST" | "DRAFT" | "CANCELLED";

const liveClassInclude = {
  course: { select: { id: true, code: true, title: true } },
  academicPeriod: { select: { id: true, name: true, academicYear: true, semester: true } },
  host: { select: { id: true, firstName: true, surname: true, email: true } },
  _count: { select: { attendance: true } },
} satisfies Prisma.LiveClassInclude;

type LiveClassWithRelations = Prisma.LiveClassGetPayload<{ include: typeof liveClassInclude }>;

function endsAt(item: { startsAt: Date; durationMinutes: number }) {
  return new Date(item.startsAt.getTime() + item.durationMinutes * 60 * 1000);
}

export function livePhase(
  item: { status: LiveClassStatus; startsAt: Date; durationMinutes: number },
  now = new Date(),
): LivePhase {
  if (item.status === "CANCELLED") return "CANCELLED";
  if (item.status === "DRAFT") return "DRAFT";
  if (item.status === "COMPLETED") return "PAST";
  if (now >= item.startsAt && now <= endsAt(item)) return "LIVE";
  return now < item.startsAt ? "UPCOMING" : "PAST";
}

function present(item: LiveClassWithRelations, forStudent = false) {
  const phase = livePhase(item);
  const now = Date.now();
  const canJoin =
    item.status === "SCHEDULED" &&
    now >= item.startsAt.getTime() - JOIN_WINDOW_BEFORE_MS &&
    now <= endsAt(item).getTime();
  return {
    ...item,
    // Students only receive the meeting link once the classroom opens.
    meetingUrl: forStudent && !canJoin ? null : item.meetingUrl,
    endsAt: endsAt(item),
    phase,
    canJoin,
  };
}

async function requireLiveClass(id: string) {
  const item = await prisma.liveClass.findUnique({ where: { id }, include: liveClassInclude });
  if (!item) throw new AppError(404, "LIVE_CLASS_NOT_FOUND", "Live class not found");
  return item;
}

function phaseWhere(phase: LivePhase | undefined): Prisma.LiveClassWhereInput {
  // Coarse database filter; the precise phase is re-checked after loading.
  switch (phase) {
    case "DRAFT":
      return { status: "DRAFT" };
    case "CANCELLED":
      return { status: "CANCELLED" };
    case "UPCOMING":
      return { status: "SCHEDULED", startsAt: { gt: new Date() } };
    case "LIVE":
      return { status: "SCHEDULED", startsAt: { lte: new Date() } };
    case "PAST":
      return { status: { in: ["SCHEDULED", "COMPLETED"] }, startsAt: { lte: new Date() } };
    default:
      return {};
  }
}

async function defaultAcademicPeriodId(courseId: string) {
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { academicPeriodId: true } });
  if (course?.academicPeriodId) return course.academicPeriodId;
  const current = await prisma.academicPeriod.findFirst({ where: { isCurrent: true }, select: { id: true } });
  return current?.id ?? null;
}

export const liveClassService = {
  async list(userId: string, role: Role, query: ListLiveClassesQuery) {
    const where: Prisma.LiveClassWhereInput = {
      ...phaseWhere(query.phase),
      ...(query.search
        ? { OR: [{ title: { contains: query.search } }, { platform: { contains: query.search } }] }
        : {}),
    };
    if (query.from || query.to) {
      where.AND = [{ startsAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }];
    }

    let forStudent = false;
    if (role === "STUDENT") {
      forStudent = true;
      const student = await requireStudentForUser(userId);
      const enrollments = await prisma.enrollment.findMany({
        where: { studentId: student.id, status: "ACTIVE" },
        select: { courseId: true },
      });
      const courseIds = enrollments.map((row) => row.courseId);
      if (query.courseId && !courseIds.includes(query.courseId)) {
        throw new AppError(403, "NOT_ENROLLED", "You are not enrolled in this course");
      }
      where.courseId = query.courseId ?? { in: courseIds };
      // Students never see drafts.
      where.NOT = { status: "DRAFT" };
    } else if (role === "LECTURER") {
      const teaching = await prisma.courseLecturer.findMany({ where: { lecturerId: userId }, select: { courseId: true } });
      const courseIds = teaching.map((row) => row.courseId);
      if (query.courseId && !courseIds.includes(query.courseId)) {
        throw new AppError(403, "COURSE_ACCESS_DENIED", "You are not assigned to this course");
      }
      where.courseId = query.courseId ?? { in: courseIds };
    } else if (isAcademicOversightRole(role)) {
      if (query.courseId) where.courseId = query.courseId;
    } else {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to view live classes");
    }

    const rows = await prisma.liveClass.findMany({
      where,
      include: liveClassInclude,
      orderBy: { startsAt: query.phase === "PAST" ? "desc" : "asc" },
      take: 500,
    });

    const items = rows.map((row) => present(row, forStudent));
    return query.phase ? items.filter((item) => item.phase === query.phase) : items;
  },

  async getById(userId: string, role: Role, id: string) {
    const item = await requireLiveClass(id);
    if (role === "STUDENT") {
      const student = await assertStudentEnrolled(userId, item.courseId);
      if (item.status === "DRAFT") throw new AppError(404, "LIVE_CLASS_NOT_FOUND", "Live class not found");
      const attendance = await prisma.liveClassAttendance.findUnique({
        where: { liveClassId_studentId: { liveClassId: id, studentId: student.id } },
        select: { status: true, joinedAt: true },
      });
      return { ...present(item, true), myAttendance: attendance };
    }
    await assertCourseTeachingAccess(userId, role, item.courseId);
    return present(item);
  },

  async create(userId: string, role: Role, input: CreateLiveClassInput) {
    await requireCourse(input.courseId);
    await assertCourseTeachingAccess(userId, role, input.courseId);
    if (input.status === "SCHEDULED" && input.startsAt.getTime() < Date.now() - 60 * 60 * 1000) {
      throw new AppError(400, "START_IN_PAST", "Schedule the class for a future date and time");
    }
    const created = await prisma.liveClass.create({
      data: {
        courseId: input.courseId,
        academicPeriodId: await defaultAcademicPeriodId(input.courseId),
        hostId: userId,
        title: input.title,
        agenda: input.agenda ?? null,
        instructions: input.instructions ?? null,
        startsAt: input.startsAt,
        durationMinutes: input.durationMinutes,
        platform: input.platform,
        meetingUrl: input.meetingUrl ?? null,
        status: input.status,
        publishedAt: input.status === "SCHEDULED" ? new Date() : null,
      },
      include: liveClassInclude,
    });
    if (created.status === "SCHEDULED") {
      notifyClassStudents(created, userId, "Live class scheduled", `"${created.title}" is scheduled for ${classWhen(created.startsAt)} (${created.durationMinutes} min).`);
    }
    return present(created);
  },

  async update(userId: string, role: Role, id: string, input: UpdateLiveClassInput) {
    const existing = await requireLiveClass(id);
    await assertCourseTeachingAccess(userId, role, existing.courseId);
    if (existing.status === "CANCELLED" && input.status !== "SCHEDULED" && input.status !== "DRAFT") {
      throw new AppError(409, "LIVE_CLASS_CANCELLED", "Reschedule a cancelled class by setting its status first");
    }
    if (input.courseId && input.courseId !== existing.courseId) {
      await requireCourse(input.courseId);
      await assertCourseTeachingAccess(userId, role, input.courseId);
    }

    const { publishRecording, ...changes } = input;
    const nextStatus = changes.status ?? existing.status;

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.liveClass.update({
        where: { id },
        data: {
          ...changes,
          ...(changes.courseId && changes.courseId !== existing.courseId
            ? { academicPeriodId: await defaultAcademicPeriodId(changes.courseId) }
            : {}),
          ...(nextStatus === "SCHEDULED" && !existing.publishedAt ? { publishedAt: new Date() } : {}),
          ...(nextStatus !== "CANCELLED" ? { cancelReason: null } : {}),
        },
        include: liveClassInclude,
      });

      const recordingUrl = changes.recordingUrl ?? null;
      if (publishRecording && recordingUrl) {
        const already = await tx.learningMaterial.findFirst({
          where: { courseId: row.courseId, type: "RECORDED_CLASS", url: recordingUrl },
          select: { id: true },
        });
        if (!already) {
          const youtubeVideoId = parseYouTubeVideoId(recordingUrl);
          await tx.learningMaterial.create({
            data: {
              courseId: row.courseId,
              createdById: userId,
              title: `Recording · ${row.title}`,
              description: `Recorded live class from ${row.startsAt.toISOString().slice(0, 10)}.`,
              type: "RECORDED_CLASS",
              status: "PUBLISHED",
              url: youtubeVideoId ? youtubeWatchUrl(youtubeVideoId) : recordingUrl,
              youtubeVideoId,
              allowDownload: false,
              approvedExternal: true,
              publishedAt: new Date(),
              expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            },
          });
        }
      }
      return row;
    });

    if (updated.status === "SCHEDULED" && existing.status !== "SCHEDULED") {
      notifyClassStudents(updated, userId, existing.status === "CANCELLED" ? "Live class rescheduled" : "Live class scheduled", `"${updated.title}" is scheduled for ${classWhen(updated.startsAt)}.`);
    } else if (updated.status === "SCHEDULED" && updated.startsAt.getTime() !== existing.startsAt.getTime()) {
      notifyClassStudents(updated, userId, "Live class time changed", `"${updated.title}" moved to ${classWhen(updated.startsAt)}.`);
    } else if (updated.status === "SCHEDULED" && (changes.meetingUrl !== undefined && changes.meetingUrl !== existing.meetingUrl)) {
      notifyClassStudents(updated, userId, "Live class link updated", `The joining link for "${updated.title}" has changed.`);
    }
    if (publishRecording && changes.recordingUrl) {
      notifyClassStudents(updated, userId, "Class recording available", `The recording of "${updated.title}" is now in your learning space.`);
    }
    return present(updated);
  },

  async cancel(userId: string, role: Role, id: string, reason?: string | null) {
    const existing = await requireLiveClass(id);
    await assertCourseTeachingAccess(userId, role, existing.courseId);
    if (existing.status === "COMPLETED") {
      throw new AppError(409, "LIVE_CLASS_COMPLETED", "A completed class cannot be cancelled");
    }
    const updated = await prisma.liveClass.update({
      where: { id },
      data: { status: "CANCELLED", cancelReason: reason ?? null },
      include: liveClassInclude,
    });
    if (existing.status === "SCHEDULED") {
      notifyClassStudents(updated, userId, "Live class cancelled", `"${updated.title}" on ${classWhen(updated.startsAt)} was cancelled${reason ? `: ${reason}` : "."}`);
    }
    return present(updated);
  },

  async remove(userId: string, role: Role, id: string) {
    const existing = await requireLiveClass(id);
    await assertCourseTeachingAccess(userId, role, existing.courseId);
    if (existing._count.attendance > 0) {
      throw new AppError(409, "LIVE_CLASS_HAS_ATTENDANCE", "Cancel this class instead; attendance has already been recorded");
    }
    await prisma.liveClass.delete({ where: { id } });
  },

  /** Student opens the classroom: records attendance automatically and returns the meeting link. */
  async join(userId: string, id: string) {
    const item = await requireLiveClass(id);
    const student = await assertStudentEnrolled(userId, item.courseId);
    const now = Date.now();
    if (item.status !== "SCHEDULED") {
      throw new AppError(409, "LIVE_CLASS_UNAVAILABLE", "This class is not open for joining");
    }
    if (now < item.startsAt.getTime() - JOIN_WINDOW_BEFORE_MS) {
      throw new AppError(409, "LIVE_CLASS_NOT_OPEN", "The classroom opens 15 minutes before the class starts");
    }
    if (now > endsAt(item).getTime()) {
      throw new AppError(409, "LIVE_CLASS_ENDED", "This class has already ended");
    }

    const status = now > item.startsAt.getTime() + LATE_AFTER_MS ? "LATE" : "PRESENT";
    const existing = await prisma.liveClassAttendance.findUnique({
      where: { liveClassId_studentId: { liveClassId: id, studentId: student.id } },
    });
    const attendance =
      existing ??
      (await prisma.liveClassAttendance.create({
        data: { liveClassId: id, studentId: student.id, status, joinedAt: new Date() },
      }));

    return { meetingUrl: item.meetingUrl, platform: item.platform, attendance };
  },

  /** Enrolled roster for the class merged with any recorded attendance. */
  async getAttendance(userId: string, role: Role, id: string) {
    const item = await requireLiveClass(id);
    await assertCourseTeachingAccess(userId, role, item.courseId);

    const [enrollments, records] = await Promise.all([
      prisma.enrollment.findMany({
        where: {
          courseId: item.courseId,
          status: { in: ["ACTIVE", "COMPLETED"] },
          ...(item.academicPeriodId ? { OR: [{ academicPeriodId: item.academicPeriodId }, { academicPeriodId: null }] } : {}),
        },
        include: {
          student: {
            select: {
              id: true,
              studentNumber: true,
              program: true,
              user: { select: { firstName: true, surname: true, email: true } },
            },
          },
        },
      }),
      prisma.liveClassAttendance.findMany({ where: { liveClassId: id } }),
    ]);

    const byStudent = new Map(records.map((row) => [row.studentId, row]));
    const seen = new Set<string>();
    const roster = enrollments
      .filter((row) => (seen.has(row.studentId) ? false : (seen.add(row.studentId), true)))
      .map((row) => {
        const record = byStudent.get(row.studentId);
        return {
          student: row.student,
          status: record?.status ?? null,
          joinedAt: record?.joinedAt ?? null,
          note: record?.note ?? null,
          selfRecorded: Boolean(record && !record.recordedById),
        };
      })
      .sort((a, b) => `${a.student.user.surname} ${a.student.user.firstName}`.localeCompare(`${b.student.user.surname} ${b.student.user.firstName}`));

    const counts = { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, NOT_RECORDED: 0 };
    roster.forEach((row) => {
      counts[row.status ?? "NOT_RECORDED"] += 1;
    });

    return { liveClass: present(item), roster, counts };
  },

  async saveAttendance(userId: string, role: Role, id: string, input: SaveAttendanceInput) {
    const item = await requireLiveClass(id);
    await assertCourseTeachingAccess(userId, role, item.courseId);
    if (item.status === "DRAFT" || item.status === "CANCELLED") {
      throw new AppError(409, "LIVE_CLASS_UNAVAILABLE", "Attendance can only be recorded for scheduled classes");
    }
    if (item.startsAt.getTime() > Date.now() + JOIN_WINDOW_BEFORE_MS) {
      throw new AppError(409, "LIVE_CLASS_NOT_STARTED", "Attendance can be recorded once the class has started");
    }

    const studentIds = [...new Set(input.records.map((row) => row.studentId))];
    const enrolled = await prisma.enrollment.findMany({
      where: { courseId: item.courseId, studentId: { in: studentIds } },
      select: { studentId: true },
    });
    const enrolledIds = new Set(enrolled.map((row) => row.studentId));
    const invalid = studentIds.filter((studentId) => !enrolledIds.has(studentId));
    if (invalid.length) {
      throw new AppError(400, "STUDENT_NOT_ENROLLED", "Some students are not enrolled in this course", { studentIds: invalid });
    }

    await prisma.$transaction([
      ...input.records.map((row) =>
        prisma.liveClassAttendance.upsert({
          where: { liveClassId_studentId: { liveClassId: id, studentId: row.studentId } },
          create: { liveClassId: id, studentId: row.studentId, status: row.status, note: row.note ?? null, recordedById: userId },
          update: { status: row.status, note: row.note ?? null, recordedById: userId },
        }),
      ),
      ...(input.markCompleted ? [prisma.liveClass.update({ where: { id }, data: { status: "COMPLETED" } })] : []),
    ]);

    return this.getAttendance(userId, role, id);
  },
};
