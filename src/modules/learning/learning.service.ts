import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { SubmissionStatus } from "../../generated/prisma/client.js";
import { assertStudentEnrolled, requireStudentForUser } from "../../utils/courseAccess.js";
import { resolveEnrollmentPeriods } from "../../utils/coursePeriods.js";
import { livePhase } from "../live-classes/liveClass.service.js";
import {
  allowedWatchPosition,
  applyHeartbeat,
  parseWatchedRanges,
  type HeartbeatInput,
  type WatchState,
} from "./videoWatch.js";

const lecturerSelect = {
  isPrimary: true,
  lecturer: { select: { id: true, firstName: true, surname: true, email: true } },
} as const;

function visibleMaterialWhere(now = new Date()) {
  return { status: "PUBLISHED" as const, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
}

const COUNTS_AS_SUBMITTED: SubmissionStatus[] = [
  "SUBMITTED",
  "AWAITING_MARKING",
  "MARKED",
  "READY_FOR_REVIEW",
  "SUBMITTED_FOR_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
  "PUBLISHED",
];

/** Hide marks and feedback until results are published. */
/** Once the lecturer has marked a submission, the student sees the mark and comments: provisional until results are published. */
const MARKED_FOR_STUDENT: SubmissionStatus[] = ["MARKED", "READY_FOR_REVIEW", "SUBMITTED_FOR_REVIEW", "APPROVED", "PUBLISHED"];

function studentSafeSubmission<
  T extends { status: SubmissionStatus; mark: number | null; feedback: string | null; gradedAt?: Date | null; gradedBy?: unknown },
>(row: T) {
  if (row.mark !== null && MARKED_FOR_STUDENT.includes(row.status)) return { ...row, resultFinal: row.status === "PUBLISHED" };
  // Not marked yet, or sent back for re-marking: keep the mark and comments hidden.
  return { ...row, mark: null, feedback: null, gradedAt: null, gradedBy: null, resultFinal: false };
}

export const learningService = {
  /** Every course the student is enrolled in, grouped-ready by academic period, with progress. */
  async myCourses(userId: string, academicPeriodId?: string) {
    const student = await requireStudentForUser(userId);
    const profile = await prisma.student.findUnique({ where: { id: student.id }, select: { intake: true, yearOfStudy: true } });
    const now = new Date();
    const stored = await prisma.enrollment.findMany({
      where: {
        studentId: student.id,
        ...(academicPeriodId ? { OR: [{ academicPeriodId }, { academicPeriodId: null }] } : {}),
      },
      include: {
        academicPeriod: { select: { id: true, name: true, academicYear: true, semester: true, isCurrent: true } },
        programEnrollment: { select: { id: true, status: true, program: { select: { id: true, code: true, name: true } } } },
        course: {
          select: {
            id: true,
            code: true,
            title: true,
            description: true,
            credits: true,
            status: true,
            program: { select: { id: true, code: true, name: true } },
            lecturers: { select: lecturerSelect },
          },
        },
      },
      orderBy: [{ enrolledAt: "desc" }],
    });
    const resolved = await resolveEnrollmentPeriods(stored, {
      intake: profile?.intake ?? null,
      yearOfStudy: profile?.yearOfStudy ?? null,
    });
    const enrollments = academicPeriodId ? resolved.filter((row) => row.academicPeriod?.id === academicPeriodId) : resolved;

    const courseIds = enrollments.map((row) => row.courseId);
    const [materials, completed, assignments, submissions, classes] = await Promise.all([
      prisma.learningMaterial.groupBy({ by: ["courseId"], where: { courseId: { in: courseIds }, ...visibleMaterialWhere(now) }, _count: { _all: true } }),
      prisma.materialProgress.findMany({
        where: { studentId: student.id, material: { courseId: { in: courseIds }, ...visibleMaterialWhere(now) } },
        select: { material: { select: { courseId: true } } },
      }),
      prisma.assignment.findMany({
        where: { courseId: { in: courseIds }, status: { in: ["PUBLISHED", "CLOSED"] } },
        select: { id: true, courseId: true, deadline: true },
      }),
      prisma.assignmentSubmission.findMany({
        where: { studentId: student.id, assignment: { courseId: { in: courseIds } } },
        select: { assignmentId: true, status: true },
      }),
      prisma.liveClass.findMany({
        where: { courseId: { in: courseIds }, status: "SCHEDULED", startsAt: { gte: new Date(now.getTime() - 6 * 60 * 60 * 1000) } },
        orderBy: { startsAt: "asc" },
        select: { id: true, courseId: true, title: true, startsAt: true, durationMinutes: true, platform: true, status: true },
      }),
    ]);

    const submittedIds = new Set(submissions.filter((row) => COUNTS_AS_SUBMITTED.includes(row.status)).map((row) => row.assignmentId));

    return enrollments.map((row) => {
      const materialTotal = materials.find((item) => item.courseId === row.courseId)?._count._all ?? 0;
      const materialDone = completed.filter((item) => item.material.courseId === row.courseId).length;
      const courseAssignments = assignments.filter((item) => item.courseId === row.courseId);
      const assignmentDone = courseAssignments.filter((item) => submittedIds.has(item.id)).length;
      const dueSoon = courseAssignments.filter(
        (item) => !submittedIds.has(item.id) && item.deadline > now && item.deadline.getTime() - now.getTime() < 7 * 24 * 60 * 60 * 1000,
      ).length;
      const totalItems = materialTotal + courseAssignments.length;
      const progress =
        row.status === "COMPLETED" ? 100 : totalItems ? Math.round(((materialDone + assignmentDone) / totalItems) * 100) : 0;
      const nextClass = classes
        .filter((item) => item.courseId === row.courseId)
        .map((item) => ({ ...item, phase: livePhase(item, now) }))
        .find((item) => item.phase === "LIVE" || item.phase === "UPCOMING");

      return {
        enrollmentId: row.id,
        enrollmentStatus: row.status,
        enrolledAt: row.enrolledAt,
        completedAt: row.completedAt,
        academicPeriod: row.academicPeriod,
        program: row.programEnrollment?.program ?? row.course.program,
        course: row.course,
        stats: {
          materials: materialTotal,
          materialsCompleted: materialDone,
          assignments: courseAssignments.length,
          assignmentsSubmitted: assignmentDone,
          assignmentsDueSoon: dueSoon,
        },
        progress,
        nextLiveClass: nextClass ?? null,
      };
    });
  },

  /** Everything a student needs inside one course: units, materials, assignments and classes. */
  async courseWorkspace(userId: string, courseId: string) {
    const student = await assertStudentEnrolled(userId, courseId);
    const now = new Date();

    const [course, enrollment, units, materials, progress, watchRows, assignments, classes] = await Promise.all([
      prisma.course.findUnique({
        where: { id: courseId },
        select: {
          id: true,
          code: true,
          title: true,
          description: true,
          credits: true,
          program: { select: { id: true, code: true, name: true } },
          academicPeriod: { select: { id: true, name: true, academicYear: true, semester: true, isCurrent: true } },
          lecturers: { select: lecturerSelect },
        },
      }),
      prisma.enrollment.findFirst({
        where: { studentId: student.id, courseId, status: "ACTIVE" },
        include: { academicPeriod: { select: { id: true, name: true, academicYear: true, semester: true, isCurrent: true } } },
      }),
      prisma.courseUnit.findMany({ where: { courseId }, orderBy: { order: "asc" } }),
      prisma.learningMaterial.findMany({
        where: { courseId, ...visibleMaterialWhere(now) },
        orderBy: [{ order: "asc" }, { publishedAt: "asc" }],
        select: {
          id: true,
          unitId: true,
          title: true,
          description: true,
          body: true,
          type: true,
          order: true,
          url: true,
          fileName: true,
          mimeType: true,
          fileSize: true,
          thumbnailKey: true,
          durationSeconds: true,
          pageCount: true,
          allowDownload: true,
          youtubeVideoId: true,
          publishedAt: true,
          expiresAt: true,
          createdBy: { select: { firstName: true, surname: true } },
        },
      }),
      prisma.materialProgress.findMany({ where: { studentId: student.id, material: { courseId } }, select: { materialId: true, completedAt: true } }),
      prisma.videoWatchProgress.findMany({
        where: { studentId: student.id, material: { courseId } },
        select: {
          materialId: true,
          durationSeconds: true,
          lastPositionSeconds: true,
          furthestWatchedSeconds: true,
          watchedSeconds: true,
          percentWatched: true,
          completedAt: true,
        },
      }),
      prisma.assignment.findMany({
        where: { courseId, status: { in: ["PUBLISHED", "CLOSED"] } },
        orderBy: { deadline: "asc" },
        select: {
          id: true,
          title: true,
          instructions: true,
          totalMarks: true,
          submissionFormat: true,
          attachmentName: true,
          attachmentUrl: true,
          deadline: true,
          allowLate: true,
          status: true,
          publishedAt: true,
          submissions: {
            where: { studentId: student.id },
            select: {
              id: true,
              status: true,
              mark: true,
              feedback: true,
              gradedAt: true,
              gradedBy: { select: { firstName: true, surname: true } },
              submittedAt: true,
              isLate: true,
              answerText: true,
              attachmentName: true,
              attachmentUrl: true,
            },
          },
        },
      }),
      prisma.liveClass.findMany({
        where: { courseId, status: { in: ["SCHEDULED", "COMPLETED", "CANCELLED"] } },
        orderBy: { startsAt: "asc" },
        include: {
          host: { select: { firstName: true, surname: true } },
          attendance: { where: { studentId: student.id }, select: { status: true, joinedAt: true } },
        },
      }),
    ]);
    if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");

    const done = new Map(progress.map((row) => [row.materialId, row.completedAt]));
    const watches = new Map(watchRows.map((row) => [row.materialId, row]));
    const withProgress = materials.map((item) => {
      const watch = watches.get(item.id);
      return {
        ...item,
        completedAt: done.get(item.id) ?? null,
        watch: item.youtubeVideoId
          ? {
              durationSeconds: watch?.durationSeconds ?? item.durationSeconds,
              lastPositionSeconds: watch?.lastPositionSeconds ?? 0,
              furthestWatchedSeconds: watch?.furthestWatchedSeconds ?? 0,
              watchedSeconds: watch?.watchedSeconds ?? 0,
              percentWatched: watch?.percentWatched ?? 0,
              completedAt: watch?.completedAt ?? done.get(item.id) ?? null,
            }
          : null,
      };
    });
    const unitIds = new Set(units.map((unit) => unit.id));

    const assignmentRows = assignments.map(({ submissions, ...item }) => {
      const mine = submissions[0] ? studentSafeSubmission(submissions[0]) : null;
      const closed = item.status === "CLOSED" || (item.deadline < now && !item.allowLate);
      return { ...item, mySubmission: mine, isOpen: !closed, isOverdue: item.deadline < now };
    });

    const liveClasses = classes.map(({ attendance, meetingUrl, ...item }) => ({
      ...item,
      meetingUrl: null as string | null,
      hasMeetingLink: Boolean(meetingUrl),
      phase: livePhase(item, now),
      myAttendance: attendance[0] ?? null,
    }));

    const submitted = assignmentRows.filter((row) => row.mySubmission && COUNTS_AS_SUBMITTED.includes(row.mySubmission.status)).length;
    const totalItems = materials.length + assignmentRows.length;
    const profile = await prisma.student.findUnique({ where: { id: student.id }, select: { intake: true, yearOfStudy: true } });
    const [resolvedEnrollment] = enrollment
      ? await resolveEnrollmentPeriods([{ ...enrollment, courseId }], {
          intake: profile?.intake ?? null,
          yearOfStudy: profile?.yearOfStudy ?? null,
        })
      : [enrollment];

    return {
      course,
      enrollment: resolvedEnrollment,
      progress: totalItems ? Math.round(((done.size + submitted) / totalItems) * 100) : 0,
      units: units.map((unit) => ({ ...unit, materials: withProgress.filter((item) => item.unitId === unit.id) })),
      generalMaterials: withProgress.filter((item) => !item.unitId || !unitIds.has(item.unitId)),
      assignments: assignmentRows,
      liveClasses,
    };
  },

  async setMaterialComplete(userId: string, materialId: string, complete: boolean) {
    const material = await prisma.learningMaterial.findUnique({
      where: { id: materialId },
      select: { id: true, courseId: true, status: true, expiresAt: true, youtubeVideoId: true },
    });
    if (!material || material.status !== "PUBLISHED") throw new AppError(404, "MATERIAL_NOT_FOUND", "Learning material not found");
    if (material.youtubeVideoId) {
      throw new AppError(
        400,
        "VIDEO_WATCH_REQUIRED",
        "Watch this YouTube lesson from start to finish in the learning space. Completion is recorded automatically.",
      );
    }
    const student = await assertStudentEnrolled(userId, material.courseId);
    if (complete) {
      return prisma.materialProgress.upsert({
        where: { materialId_studentId: { materialId, studentId: student.id } },
        create: { materialId, studentId: student.id },
        update: {},
      });
    }
    await prisma.materialProgress.deleteMany({ where: { materialId, studentId: student.id } });
    return null;
  },

  async recordWatchHeartbeat(userId: string, materialId: string, input: HeartbeatInput) {
    const material = await prisma.learningMaterial.findUnique({
      where: { id: materialId },
      select: {
        id: true,
        courseId: true,
        status: true,
        expiresAt: true,
        youtubeVideoId: true,
        durationSeconds: true,
      },
    });
    if (!material || material.status !== "PUBLISHED") {
      throw new AppError(404, "MATERIAL_NOT_FOUND", "Learning material not found");
    }
    if (material.expiresAt && material.expiresAt <= new Date()) {
      throw new AppError(403, "MATERIAL_EXPIRED", "This recorded learning material has expired");
    }
    if (!material.youtubeVideoId) {
      throw new AppError(400, "NOT_A_YOUTUBE_LESSON", "Watch progress is recorded only for YouTube lessons");
    }

    const student = await assertStudentEnrolled(userId, material.courseId);
    const existing = await prisma.videoWatchProgress.findUnique({
      where: { materialId_studentId: { materialId, studentId: student.id } },
    });

    const current: WatchState = {
      durationSeconds: existing?.durationSeconds ?? material.durationSeconds,
      lastPositionSeconds: existing?.lastPositionSeconds ?? 0,
      furthestWatchedSeconds: existing?.furthestWatchedSeconds ?? 0,
      watchedSeconds: existing?.watchedSeconds ?? 0,
      percentWatched: existing?.percentWatched ?? 0,
      watchedRanges: parseWatchedRanges(existing?.watchedRanges),
      lastHeartbeatAt: existing?.lastHeartbeatAt ?? null,
      completedAt: existing?.completedAt ?? null,
    };

    const result = applyHeartbeat(current, input);
    const saved = await prisma.videoWatchProgress.upsert({
      where: { materialId_studentId: { materialId, studentId: student.id } },
      create: {
        materialId,
        studentId: student.id,
        youtubeVideoId: material.youtubeVideoId,
        durationSeconds: result.state.durationSeconds,
        lastPositionSeconds: result.state.lastPositionSeconds,
        furthestWatchedSeconds: result.state.furthestWatchedSeconds,
        watchedSeconds: result.state.watchedSeconds,
        percentWatched: result.state.percentWatched,
        watchedRanges: result.state.watchedRanges,
        lastHeartbeatAt: result.state.lastHeartbeatAt,
        completedAt: result.state.completedAt,
      },
      update: {
        durationSeconds: result.state.durationSeconds,
        lastPositionSeconds: result.state.lastPositionSeconds,
        furthestWatchedSeconds: result.state.furthestWatchedSeconds,
        watchedSeconds: result.state.watchedSeconds,
        percentWatched: result.state.percentWatched,
        watchedRanges: result.state.watchedRanges,
        lastHeartbeatAt: result.state.lastHeartbeatAt,
        completedAt: result.state.completedAt,
      },
    });

    if (result.state.durationSeconds && material.durationSeconds !== result.state.durationSeconds) {
      await prisma.learningMaterial.update({
        where: { id: material.id },
        data: { durationSeconds: result.state.durationSeconds },
      });
    }

    if (saved.completedAt) {
      await prisma.materialProgress.upsert({
        where: { materialId_studentId: { materialId, studentId: student.id } },
        create: { materialId, studentId: student.id, completedAt: saved.completedAt },
        update: {},
      });
    }

    return {
      materialId,
      youtubeVideoId: material.youtubeVideoId,
      durationSeconds: saved.durationSeconds,
      lastPositionSeconds: saved.lastPositionSeconds,
      furthestWatchedSeconds: saved.furthestWatchedSeconds,
      allowedPositionSeconds: allowedWatchPosition(saved),
      watchedSeconds: saved.watchedSeconds,
      percentWatched: saved.percentWatched,
      completed: Boolean(saved.completedAt),
      completedAt: saved.completedAt,
      jumpRejected: result.jumpRejected,
      rateRejected: result.rateRejected,
    };
  },
};
