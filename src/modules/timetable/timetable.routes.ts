import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { classTakesStudent, programmeStudentsWhere } from "../academic-years/academicYear.service.js";
import { notifyLater } from "../notifications/notification.service.js";

/**
 * The timetable. The Head of HOSOM builds it per academic year: weekly class sessions and dated exams for
 * each course an intake takes in a semester (an AcademicYearClass). Sessions start as drafts and are
 * published to students (the programme's students in that intake) and to the session's lecturer.
 */

const MANAGERS = ["HEAD_OF_HOSOM", "SYSTEM_ADMIN"] as const;
const VIEWERS = [...MANAGERS, "HEAD_OF_PROGRAMS", "DIRECTOR", "SECRETARIAT", "ADMINISTRATION"] as const;
const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const uuid = z.uuid();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00");
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((value) => value || null);
const examDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in YYYY-MM-DD format")
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

const slotFields = {
  classId: uuid,
  kind: z.enum(["CLASS", "EXAM"]),
  dayOfWeek: z.number().int().min(1).max(7).optional().nullable(),
  examDate: examDate.optional().nullable(),
  startTime: time,
  endTime: time,
  venue: optionalText(120),
  mode: z.enum(["IN_PERSON", "ONLINE", "HYBRID"]).default("IN_PERSON"),
  meetingUrl: z.url("Enter a full link starting with https://").max(500).optional().nullable().or(z.literal("").transform(() => null)),
  lecturerId: uuid.optional().nullable(),
  notes: optionalText(500),
};
type SlotInput = {
  classId: string;
  kind: "CLASS" | "EXAM";
  dayOfWeek?: number | null;
  examDate?: Date | null;
  startTime: string;
  endTime: string;
  venue: string | null;
  mode: "IN_PERSON" | "ONLINE" | "HYBRID";
  meetingUrl?: string | null;
  lecturerId?: string | null;
  notes: string | null;
};

const yearSchema = z.object({ params: z.object({ yearId: uuid }) });
const createSchema = z.object({ params: z.object({ yearId: uuid }), body: z.object(slotFields).strict() });
const updateSchema = z.object({ params: z.object({ slotId: uuid }), body: z.object(slotFields).strict() });
const slotSchema = z.object({ params: z.object({ slotId: uuid }) });
const publishSchema = z.object({
  params: z.object({ yearId: uuid }),
  body: z
    .object({ yearIntakeId: uuid.optional().nullable(), yearProgramId: uuid.optional().nullable(), termId: uuid.optional().nullable() })
    .strict(),
});

const slotInclude = {
  lecturer: { select: { id: true, firstName: true, surname: true } },
  class: {
    select: {
      id: true,
      termId: true,
      yearIntakeId: true,
      yearProgramId: true,
      yearOfStudy: true,
      course: { select: { id: true, code: true, title: true } },
      term: { select: { id: true, name: true, semester: true } },
      yearIntake: { select: { id: true, name: true } },
      yearProgram: { select: { id: true, program: { select: { id: true, code: true, name: true } } } },
    },
  },
} satisfies Prisma.TimetableSlotInclude;
type SlotRow = Prisma.TimetableSlotGetPayload<{ include: typeof slotInclude }>;

const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const dateKey = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);
const person = (user: { firstName: string; surname: string } | null) => (user ? `${user.firstName} ${user.surname}` : null);

function present(row: SlotRow) {
  return {
    id: row.id,
    kind: row.kind,
    dayOfWeek: row.dayOfWeek,
    day: row.dayOfWeek ? DAYS[row.dayOfWeek] : null,
    examDate: dateKey(row.examDate),
    startTime: row.startTime,
    endTime: row.endTime,
    venue: row.venue,
    mode: row.mode,
    meetingUrl: row.meetingUrl,
    notes: row.notes,
    status: row.status,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
    lecturer: row.lecturer ? { id: row.lecturer.id, name: person(row.lecturer)! } : null,
    classId: row.class.id,
    course: row.class.course,
    term: row.class.term,
    intake: row.class.yearIntake,
    programme: row.class.yearProgram.program,
    yearProgramId: row.class.yearProgramId,
  };
}

function describe(row: Pick<SlotRow, "kind" | "dayOfWeek" | "examDate" | "startTime" | "endTime">) {
  const when =
    row.kind === "EXAM"
      ? new Date(row.examDate!).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
      : DAYS[row.dayOfWeek ?? 0];
  return `${when} ${row.startTime}–${row.endTime}`;
}

async function requireOpenYear(yearId: string) {
  const year = await prisma.academicYear.findUnique({ where: { id: yearId }, select: { id: true, name: true, closedAt: true } });
  if (!year) throw new AppError(404, "ACADEMIC_YEAR_NOT_FOUND", "Academic year not found");
  if (year.closedAt) throw new AppError(409, "ACADEMIC_YEAR_CLOSED", `${year.name} is closed, so its timetable can no longer change`);
  return year;
}

/** Checks the session fits: valid times, the right day/date fields, and no clash for the intake, lecturer or room. */
async function checkSlot(yearId: string, input: SlotInput, ignoreId?: string) {
  if (minutes(input.endTime) <= minutes(input.startTime)) {
    throw new AppError(400, "INVALID_TIME", "The end time must be after the start time");
  }
  if (input.kind === "CLASS" && !input.dayOfWeek) throw new AppError(400, "DAY_REQUIRED", "Choose the day of the week");
  if (input.kind === "EXAM" && !input.examDate) throw new AppError(400, "DATE_REQUIRED", "Choose the examination date");
  if (input.mode !== "IN_PERSON" && !input.meetingUrl) {
    throw new AppError(400, "LINK_REQUIRED", "Add the online meeting link for an online or hybrid session");
  }
  if (input.mode !== "ONLINE" && !input.venue) throw new AppError(400, "VENUE_REQUIRED", "Enter the venue (room)");

  const klass = await prisma.academicYearClass.findFirst({
    where: { id: input.classId, academicYearId: yearId },
    select: { id: true, termId: true, yearIntakeId: true, yearProgramId: true, term: { select: { startDate: true, endDate: true, name: true } } },
  });
  if (!klass) throw new AppError(404, "CLASS_NOT_FOUND", "That course is not scheduled in this academic year");

  if (input.kind === "EXAM" && input.examDate && klass.term.startDate && klass.term.endDate) {
    const start = new Date(klass.term.startDate.toISOString().slice(0, 10));
    const end = new Date(klass.term.endDate.toISOString().slice(0, 10));
    if (input.examDate < start || input.examDate > end) {
      throw new AppError(400, "EXAM_OUTSIDE_SEMESTER", `The exam date must fall within ${klass.term.name} (${dateKey(start)} to ${dateKey(end)})`);
    }
  }

  if (input.lecturerId) {
    const lecturer = await prisma.user.findFirst({ where: { id: input.lecturerId, role: "LECTURER" }, select: { id: true } });
    if (!lecturer) throw new AppError(400, "LECTURER_NOT_FOUND", "Choose a lecturer from the list");
  }

  // Sessions that happen at the same moment: same weekday in the same semester, or the same exam date.
  const sameMoment: Prisma.TimetableSlotWhereInput =
    input.kind === "EXAM"
      ? { kind: "EXAM", examDate: input.examDate }
      : { kind: "CLASS", dayOfWeek: input.dayOfWeek, class: { termId: klass.termId } };
  const candidates = await prisma.timetableSlot.findMany({
    where: { academicYearId: yearId, ...(ignoreId ? { id: { not: ignoreId } } : {}), ...sameMoment },
    include: slotInclude,
  });
  const overlapping = candidates.filter(
    (row) => minutes(row.startTime) < minutes(input.endTime) && minutes(input.startTime) < minutes(row.endTime),
  );
  const label = (row: SlotRow) => `${row.class.course.code} (${describe(row)})`;

  const intakeClash = overlapping.find((row) =>
    klass.yearIntakeId
      ? row.class.yearIntakeId === klass.yearIntakeId || (row.class.yearIntakeId === null && row.class.yearProgramId === klass.yearProgramId)
      : row.class.yearProgramId === klass.yearProgramId,
  );
  if (intakeClash) {
    throw new AppError(409, "INTAKE_CLASH", `These students already have ${label(intakeClash)} at that time`);
  }
  if (input.lecturerId) {
    const lecturerClash = overlapping.find((row) => row.lecturerId === input.lecturerId);
    if (lecturerClash) {
      throw new AppError(409, "LECTURER_CLASH", `${person(lecturerClash.lecturer)} is already teaching ${label(lecturerClash)} at that time`);
    }
  }
  if (input.venue && input.mode !== "ONLINE") {
    const room = input.venue.trim().toLowerCase();
    const roomClash = overlapping.find((row) => row.mode !== "ONLINE" && row.venue?.trim().toLowerCase() === room);
    if (roomClash) throw new AppError(409, "VENUE_CLASH", `${input.venue} is already booked for ${label(roomClash)} at that time`);
  }
  return klass;
}

function slotData(input: SlotInput) {
  return {
    classId: input.classId,
    kind: input.kind,
    dayOfWeek: input.kind === "CLASS" ? input.dayOfWeek! : null,
    examDate: input.kind === "EXAM" ? input.examDate! : null,
    startTime: input.startTime,
    endTime: input.endTime,
    venue: input.mode === "ONLINE" ? null : input.venue,
    mode: input.mode,
    meetingUrl: input.mode === "IN_PERSON" ? null : (input.meetingUrl ?? null),
    lecturerId: input.lecturerId ?? null,
    notes: input.notes,
  };
}

/** User ids of the students a set of classes is for: the programme's active students in the class's intake. */
async function studentUsersFor(classIds: string[]) {
  if (!classIds.length) return [];
  const classes = await prisma.academicYearClass.findMany({
    where: { id: { in: classIds } },
    select: { yearOfStudy: true, yearIntake: { select: { name: true } }, yearProgram: { select: { program: { select: { id: true, code: true, name: true } } } } },
  });
  const users = new Set<string>();
  const byProgramme = new Map<string, { program: { id: string; code: string; name: string }; rows: typeof classes }>();
  for (const row of classes) {
    const entry = byProgramme.get(row.yearProgram.program.id) ?? { program: row.yearProgram.program, rows: [] };
    entry.rows.push(row);
    byProgramme.set(row.yearProgram.program.id, entry);
  }
  for (const { program, rows } of byProgramme.values()) {
    const students = await prisma.student.findMany({
      where: programmeStudentsWhere(program),
      select: { userId: true, intake: true, yearOfStudy: true },
    });
    for (const student of students) {
      if (rows.some((row) => classTakesStudent(row, student))) users.add(student.userId);
    }
  }
  return [...users];
}

function notifyChange(rows: SlotRow[], title: string, message: string, actorId: string) {
  void (async () => {
    const students = await studentUsersFor(rows.map((row) => row.class.id));
    notifyLater({ users: students, except: [actorId] }, { title, message, entityType: "timetable", href: "/portal/student/timetable" });
    const lecturers = [...new Set(rows.map((row) => row.lecturerId).filter((id): id is string => Boolean(id)))];
    if (lecturers.length) {
      notifyLater({ users: lecturers, except: [actorId] }, { title, message, entityType: "timetable", href: "/portal/lecturer/timetable" });
    }
  })().catch((error) => console.error("[timetable] notify failed", error));
}

// ------------------------------------------------------------------ handlers

/** Everything the builder needs for one academic year: its sessions, the lecturers, and each course's lecturers. */
const yearTimetable: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof yearSchema>;
  const year = await prisma.academicYear.findUnique({ where: { id: params.yearId }, select: { id: true } });
  if (!year) throw new AppError(404, "ACADEMIC_YEAR_NOT_FOUND", "Academic year not found");
  const [slots, lecturers, courseLecturers] = await Promise.all([
    prisma.timetableSlot.findMany({ where: { academicYearId: params.yearId }, include: slotInclude, orderBy: [{ startTime: "asc" }] }),
    prisma.user.findMany({
      where: { role: "LECTURER", isActive: true },
      select: { id: true, firstName: true, surname: true },
      orderBy: [{ firstName: "asc" }, { surname: "asc" }],
    }),
    prisma.courseLecturer.findMany({
      where: { course: { yearClasses: { some: { academicYearId: params.yearId } } } },
      select: { courseId: true, lecturerId: true, isPrimary: true },
      orderBy: { isPrimary: "desc" },
    }),
  ]);
  const byCourse: Record<string, string[]> = {};
  for (const row of courseLecturers) (byCourse[row.courseId] ??= []).push(row.lecturerId);
  sendSuccess(res, {
    slots: slots.map(present),
    lecturers: lecturers.map((user) => ({ id: user.id, name: person(user)! })),
    courseLecturers: byCourse,
  });
};

const createSlot: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof createSchema>;
  await requireOpenYear(params.yearId);
  await checkSlot(params.yearId, body as SlotInput);
  const row = await prisma.timetableSlot.create({
    data: { ...slotData(body as SlotInput), academicYearId: params.yearId, createdById: req.user!.id },
    include: slotInclude,
  });
  sendSuccess(res, present(row), 201);
};

const updateSlot: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateSchema>;
  const existing = await prisma.timetableSlot.findUnique({ where: { id: params.slotId }, include: slotInclude });
  if (!existing) throw new AppError(404, "SLOT_NOT_FOUND", "Timetable session not found");
  await requireOpenYear(existing.academicYearId);
  await checkSlot(existing.academicYearId, body as SlotInput, existing.id);
  const row = await prisma.timetableSlot.update({ where: { id: existing.id }, data: slotData(body as SlotInput), include: slotInclude });
  if (existing.status === "PUBLISHED") {
    const before = `${describe(existing)}${existing.venue ? ` in ${existing.venue}` : ""}`;
    const after = `${describe(row)}${row.venue ? ` in ${row.venue}` : row.mode === "ONLINE" ? " online" : ""}`;
    notifyChange(
      [existing, row],
      row.kind === "EXAM" ? "Exam timetable changed" : "Timetable changed",
      before === after
        ? `${row.class.course.code} ${row.class.course.title}: session details were updated.`
        : `${row.class.course.code} ${row.class.course.title} moved from ${before} to ${after}.`,
      req.user!.id,
    );
  }
  sendSuccess(res, present(row));
};

const removeSlot: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof slotSchema>;
  const existing = await prisma.timetableSlot.findUnique({ where: { id: params.slotId }, include: slotInclude });
  if (!existing) throw new AppError(404, "SLOT_NOT_FOUND", "Timetable session not found");
  await requireOpenYear(existing.academicYearId);
  await prisma.timetableSlot.delete({ where: { id: existing.id } });
  if (existing.status === "PUBLISHED") {
    notifyChange(
      [existing],
      existing.kind === "EXAM" ? "Exam removed from timetable" : "Class removed from timetable",
      `${existing.class.course.code} ${existing.class.course.title} on ${describe(existing)} has been removed from the timetable.`,
      req.user!.id,
    );
  }
  sendSuccess(res, { id: existing.id });
};

/** Publishes draft sessions (optionally for one programme, intake or semester) and tells the people affected. */
const publish: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof publishSchema>;
  const year = await requireOpenYear(params.yearId);
  const where: Prisma.TimetableSlotWhereInput = {
    academicYearId: params.yearId,
    status: "DRAFT",
    class: {
      ...(body.yearIntakeId ? { yearIntakeId: body.yearIntakeId } : {}),
      ...(body.yearProgramId ? { yearProgramId: body.yearProgramId } : {}),
      ...(body.termId ? { termId: body.termId } : {}),
    },
  };
  const drafts = await prisma.timetableSlot.findMany({ where, include: slotInclude });
  if (!drafts.length) throw new AppError(400, "NOTHING_TO_PUBLISH", "There are no draft sessions to publish");
  const now = new Date();
  await prisma.timetableSlot.updateMany({ where: { id: { in: drafts.map((row) => row.id) } }, data: { status: "PUBLISHED", publishedAt: now } });

  const classes = drafts.filter((row) => row.kind === "CLASS").length;
  const exams = drafts.length - classes;
  const parts = [classes ? `${classes} class session${classes === 1 ? "" : "s"}` : "", exams ? `${exams} exam${exams === 1 ? "" : "s"}` : ""]
    .filter(Boolean)
    .join(" and ");
  notifyChange(drafts, exams && !classes ? "Exam timetable published" : "Timetable published", `The ${year.name} timetable now has ${parts} for you. Check your days, times and venues.`, req.user!.id);
  sendSuccess(res, { published: drafts.length, classes, exams });
};

/** A student's or lecturer's own published timetable, across academic years that are still open. */
const mine: RequestHandler = async (req, res) => {
  const user = req.user!;
  const base: Prisma.TimetableSlotWhereInput = { status: "PUBLISHED", academicYear: { closedAt: null } };
  let rows: SlotRow[] = [];

  if (user.role === "STUDENT") {
    const student = await prisma.student.findUnique({ where: { userId: user.id }, select: { id: true, intake: true, yearOfStudy: true, program: true } });
    if (student) {
      const candidates = await prisma.timetableSlot.findMany({
        where: {
          ...base,
          class: {
            yearProgram: {
              program: {
                OR: [
                  { programEnrollments: { some: { studentId: student.id, status: { in: ["ACTIVE", "PROVISIONAL"] } } } },
                  ...(student.program ? [{ name: student.program }, { code: student.program }] : []),
                ],
              },
            },
          },
        },
        include: { ...slotInclude, class: { select: { ...slotInclude.class.select, yearIntake: { select: { id: true, name: true } } } } },
      });
      rows = candidates.filter((row) => classTakesStudent({ yearIntake: row.class.yearIntake, yearOfStudy: row.class.yearOfStudy }, student));
    }
  } else if (user.role === "LECTURER") {
    rows = await prisma.timetableSlot.findMany({
      where: { ...base, OR: [{ lecturerId: user.id }, { lecturerId: null, class: { course: { lecturers: { some: { lecturerId: user.id } } } } }] },
      include: slotInclude,
    });
  } else {
    throw new AppError(403, "FORBIDDEN", "Only students and lecturers have a personal timetable");
  }

  rows.sort((a, b) =>
    a.kind !== b.kind
      ? a.kind.localeCompare(b.kind)
      : (dateKey(a.examDate) ?? String(a.dayOfWeek)).localeCompare(dateKey(b.examDate) ?? String(b.dayOfWeek)) || a.startTime.localeCompare(b.startTime),
  );
  const terms = await prisma.academicPeriod.findMany({
    where: { id: { in: [...new Set(rows.map((row) => row.class.termId))] } },
    select: { id: true, name: true, semester: true, startDate: true, endDate: true, year: { select: { name: true } } },
    orderBy: { startDate: "asc" },
  });
  sendSuccess(res, { slots: rows.map(present), terms });
};

export const timetableRouter = Router();
timetableRouter.use(authenticate);
timetableRouter.get("/mine", authorize("STUDENT", "LECTURER"), mine);
timetableRouter.get("/years/:yearId", authorize(...VIEWERS), validate(yearSchema), yearTimetable);
timetableRouter.post("/years/:yearId/slots", authorize(...MANAGERS), validate(createSchema), createSlot);
timetableRouter.post("/years/:yearId/publish", authorize(...MANAGERS), validate(publishSchema), publish);
timetableRouter.patch("/slots/:slotId", authorize(...MANAGERS), validate(updateSchema), updateSlot);
timetableRouter.delete("/slots/:slotId", authorize(...MANAGERS), validate(slotSchema), removeSlot);
