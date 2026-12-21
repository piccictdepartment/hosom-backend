import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { Prisma, Role } from "../../generated/prisma/client.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { feeService } from "../payments/fee.service.js";
import { notifyLater } from "../notifications/notification.service.js";
import { classTakesStudent, stampCourseAcademicPeriods } from "../../utils/coursePeriods.js";

export { classTakesStudent };

const YEAR_PAGES: Partial<Record<Role, string>> = {
  HEAD_OF_PROGRAMS: "/portal/head-of-programs/academic-years",
  HEAD_OF_HOSOM: "/portal/head-of-hosom/academic-years",
  SECRETARIAT: "/portal/secretariat/overview",
  FINANCE: "/portal/finance/overview",
  DIRECTOR: "/portal/director/overview",
  ADMINISTRATION: "/portal/administration/overview",
};

/** Same message to each staff role, each linking to that role's own page. */
function notifyStaff(roles: Role[], note: { title: string; message: string; entityId: string }, except?: string | null) {
  for (const role of roles) {
    notifyLater({ roles: [role], except: [except] }, { ...note, entityType: "academic-year", href: YEAR_PAGES[role] });
  }
}

const YEAR_STAFF: Role[] = ["HEAD_OF_PROGRAMS", "HEAD_OF_HOSOM", "SECRETARIAT", "FINANCE", "DIRECTOR", "ADMINISTRATION"];

/**
 * Academic year lifecycle.
 *
 *   PLANNING  → the Head of Programs sets up semesters, programmes, their intakes and each intake's courses per semester.
 *   ACTIVE    → started (on the start date, or by hand): students are enrolled in the year's classes.
 *   PAUSED    → deactivated after starting; enrolments are kept.
 *   CLOSED    → the end date passed (or closed by hand): enrolments are marked completed and the year is read-only.
 */

export type YearState = "PLANNING" | "ACTIVE" | "PAUSED" | "CLOSED";
export type YearPhase = "UPCOMING" | "IN_PROGRESS" | "ENDED";

const DAY = 86_400_000;

export interface Actor {
  id: string;
  role: Role;
}

export function yearState(year: { isActive: boolean; startedAt: Date | null; closedAt: Date | null }): YearState {
  if (year.closedAt) return "CLOSED";
  if (year.isActive) return "ACTIVE";
  return year.startedAt ? "PAUSED" : "PLANNING";
}

/** Today at 00:00 UTC, the form stored academic dates use. */
export function startOfToday(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function yearPhase(year: { startDate: Date; endDate: Date }, now = new Date()): YearPhase {
  const today = startOfToday(now);
  if (today < year.startDate) return "UPCOMING";
  return today > year.endDate ? "ENDED" : "IN_PROGRESS";
}

// ------------------------------------------------------------------ terms

export function termLabels(count: number) {
  if (count === 1) return ["Full year"];
  if (count === 2) return ["Semester 1", "Semester 2"];
  return Array.from({ length: count }, (_, index) => `Term ${index + 1}`);
}

export function termName(yearName: string, label: string) {
  return `${yearName} · ${label}`;
}

/** Splits the year into equal consecutive terms. */
export function planTerms(yearName: string, startDate: Date, endDate: Date, count: number) {
  const days = Math.round((endDate.getTime() - startDate.getTime()) / DAY) + 1;
  return termLabels(count).map((label, index) => {
    const first = new Date(startDate.getTime() + Math.floor((days * index) / count) * DAY);
    const last = index === count - 1 ? endDate : new Date(startDate.getTime() + (Math.floor((days * (index + 1)) / count) - 1) * DAY);
    return { name: termName(yearName, label), academicYear: yearName, semester: label, startDate: first, endDate: last };
  });
}

// ------------------------------------------------------------------ students

/** Students who belong to a programme: an active programme enrolment, or the programme named on their record. */
export function programmeStudentsWhere(program: { id: string; code: string; name: string }): Prisma.StudentWhereInput {
  return {
    status: "ACTIVE",
    OR: [
      { programEnrollments: { some: { programId: program.id, status: { in: ["ACTIVE", "PROVISIONAL"] } } } },
      { program: program.name },
      { program: program.code },
    ],
  };
}

/** Intake names are compared the way people write them: ignoring case and extra spaces. */
export function sameIntake(a: string | null | undefined, b: string | null | undefined) {
  const clean = (value: string | null | undefined) => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return Boolean(clean(a)) && clean(a) === clean(b);
}

// ------------------------------------------------------------------ lifecycle

const lifecycleInclude = {
  terms: { select: { id: true, startDate: true, endDate: true }, orderBy: { startDate: "asc" } },
  programs: {
    where: { status: "OFFERED" },
    include: {
      program: { select: { id: true, code: true, name: true, isActive: true } },
      classes: { include: { course: { select: { id: true, code: true, status: true } }, yearIntake: { select: { name: true } } } },
    },
  },
} satisfies Prisma.AcademicYearInclude;

async function loadForLifecycle(yearId: string) {
  const year = await prisma.academicYear.findUnique({ where: { id: yearId }, include: lifecycleInclude });
  if (!year) throw new AppError(404, "ACADEMIC_YEAR_NOT_FOUND", "Academic year not found");
  return year;
}

function audit(actor: Actor | null, action: string, yearId: string, summary: string) {
  return recordAudit({
    actorId: actor?.id ?? null,
    actorRole: actor?.role ?? null,
    actorEmail: actor ? null : "system (academic calendar)",
    action,
    resource: "academic-years",
    resourceId: yearId,
    summary,
    outcome: "SUCCESS",
  });
}

/** Marks the term that covers today as the school's current academic period. */
export async function refreshCurrentTerm(yearId: string, now = new Date()) {
  const terms = await prisma.academicPeriod.findMany({
    where: { academicYearId: yearId },
    select: { id: true, startDate: true, endDate: true, isCurrent: true },
    orderBy: { startDate: "asc" },
  });
  if (!terms.length) return null;
  const today = startOfToday(now);
  const current =
    terms.find((term) => term.startDate && term.endDate && term.startDate <= today && today <= term.endDate) ??
    (terms[0]!.startDate && today < terms[0]!.startDate ? terms[0]! : terms[terms.length - 1]!);
  if (current.isCurrent && !(await prisma.academicPeriod.count({ where: { isCurrent: true, id: { not: current.id } } }))) return current.id;
  await prisma.$transaction([
    prisma.academicPeriod.updateMany({ where: { id: { not: current.id }, isCurrent: true }, data: { isCurrent: false } }),
    prisma.academicPeriod.update({ where: { id: current.id }, data: { isCurrent: true } }),
  ]);
  return current.id;
}

export interface SyncResult {
  students: number;
  enrolmentsCreated: number;
  skippedCourses: string[];
}

/**
 * Enrols every student of each offered programme into that programme's classes.
 * Safe to repeat: existing enrolments (including dropped ones) are never duplicated or reactivated.
 */
export async function syncEnrolments(yearId: string, onlyYearProgramId?: string): Promise<SyncResult> {
  const year = await loadForLifecycle(yearId);
  const skipped = new Set<string>();
  const reached = new Set<string>();
  let created = 0;

  for (const offered of year.programs) {
    if (onlyYearProgramId && offered.id !== onlyYearProgramId) continue;
    const classes = offered.classes.filter((row) => {
      if (row.course.status === "ACTIVE") return true;
      skipped.add(row.course.code);
      return false;
    });
    if (!classes.length || !offered.program.isActive) continue;

    // Keep each course pointing at a semester it is taught in, including courses whose period is still empty.
    await stampCourseAcademicPeriods(classes.map((row) => row.courseId));

    const students = await prisma.student.findMany({
      where: programmeStudentsWhere(offered.program),
      select: { id: true, userId: true, yearOfStudy: true, intake: true },
    });

    for (const student of students) {
      const mine = classes.filter((row) => classTakesStudent(row, student));
      if (!mine.length) continue;
      const byTerm = new Map<string, string[]>();
      for (const row of mine) byTerm.set(row.termId, [...(byTerm.get(row.termId) ?? []), row.courseId]);

      const added = await prisma.$transaction(async (tx) => {
        let count = 0;
        for (const [termId, courseIds] of byTerm) {
          const programEnrollment = await tx.programEnrollment.upsert({
            where: { studentId_programId_academicPeriodId: { studentId: student.id, programId: offered.programId, academicPeriodId: termId } },
            update: {},
            create: { studentId: student.id, programId: offered.programId, academicPeriodId: termId, status: "ACTIVE" },
          });
          await feeService.assignFeesForProgramEnrollment(tx, { studentId: student.id, programId: offered.programId, academicPeriodId: termId });
          // A null period is a different unique key from the term, so fill those rows first
          // instead of creating a second enrolment for the same course.
          const existing = await tx.enrollment.findMany({
            where: { studentId: student.id, courseId: { in: courseIds } },
            select: { id: true, courseId: true, academicPeriodId: true },
          });
          const stamped = new Set(existing.filter((row) => row.academicPeriodId === termId).map((row) => row.courseId));
          const blank = existing.filter((row) => row.academicPeriodId === null && !stamped.has(row.courseId));
          if (blank.length) {
            await tx.enrollment.updateMany({
              where: { id: { in: blank.map((row) => row.id) } },
              data: { academicPeriodId: termId, programEnrollmentId: programEnrollment.id },
            });
            for (const row of blank) stamped.add(row.courseId);
          }
          const missing = courseIds.filter((courseId) => !existing.some((row) => row.courseId === courseId));
          const result = missing.length
            ? await tx.enrollment.createMany({
                data: missing.map((courseId) => ({
                  studentId: student.id,
                  courseId,
                  academicPeriodId: termId,
                  programEnrollmentId: programEnrollment.id,
                })),
                skipDuplicates: true,
              })
            : { count: 0 };
          count += result.count + blank.length;
        }
        return count;
      });
      created += added;
      if (added > 0) {
        notifyLater(
          { users: [student.userId] },
          {
            title: "New courses added",
            message: `You were enrolled in ${added} course${added === 1 ? "" : "s"} for ${year.name}: ${mine.map((row) => row.course.code).join(", ")}.`,
            entityType: "academic-year",
            entityId: year.id,
            href: "/portal/student/my-courses",
          },
        );
      }
      reached.add(student.id);
    }
  }

  return { students: reached.size, enrolmentsCreated: created, skippedCourses: [...skipped] };
}

/** What a year still needs before it can start. Empty when it is ready. `programs` are the offered ones. */
export function startBlockers(
  year: { closedAt: Date | null; endDate: Date; terms: unknown[]; programs: { classes: unknown[] }[] },
  now = new Date(),
) {
  const blockers: string[] = [];
  if (year.closedAt) blockers.push("The academic year is closed");
  if (startOfToday(now) > year.endDate) blockers.push("The end date has already passed");
  if (!year.terms.length) blockers.push("Add at least one term");
  if (!year.programs.length) blockers.push("Offer at least one programme");
  else if (!year.programs.some((row) => row.classes.length)) blockers.push("Add courses to a semester for at least one offered programme");
  return blockers;
}

/** Activates the year (first start or resume) and enrols students in its classes. */
export async function startYear(yearId: string, actor: Actor | null, now = new Date()) {
  const year = await loadForLifecycle(yearId);
  const blockers = startBlockers(year, now);
  if (blockers.length) throw new AppError(409, "ACADEMIC_YEAR_NOT_READY", `${year.name} cannot start yet: ${blockers.join("; ")}`);

  const otherActive = await prisma.academicYear.findFirst({ where: { isActive: true, id: { not: year.id } }, select: { name: true } });
  if (otherActive) throw new AppError(409, "ANOTHER_YEAR_ACTIVE", `${otherActive.name} is still active. Close or deactivate it first.`);

  const resumed = Boolean(year.startedAt);
  await prisma.academicYear.update({ where: { id: year.id }, data: { isActive: true, startedAt: year.startedAt ?? now } });
  await refreshCurrentTerm(year.id, now);
  const result = await syncEnrolments(year.id);
  notifyStaff(YEAR_STAFF, {
    title: resumed ? "Academic year resumed" : "Academic year started",
    message: `${year.name} is now running. ${result.enrolmentsCreated} course enrolment${result.enrolmentsCreated === 1 ? "" : "s"} created for ${result.students} student${result.students === 1 ? "" : "s"}.`,
    entityId: year.id,
  }, actor?.id);
  const yearCourses = [...new Set(year.programs.flatMap((row) => row.classes.map((item) => item.courseId)))];
  notifyLater(
    { courseLecturers: yearCourses, except: [actor?.id] },
    { title: resumed ? "Academic year resumed" : "Academic year started", message: `${year.name} has ${resumed ? "resumed" : "started"}. Your classes and enrolled students are ready.`, entityType: "academic-year", entityId: year.id, href: "/portal/lecturer/my-courses" },
  );
  await audit(
    actor,
    resumed ? "academic-year.resume" : "academic-year.start",
    year.id,
    `${resumed ? "Resumed" : "Started"} ${year.name}: ${result.enrolmentsCreated} new enrolments for ${result.students} students`,
  );
  return result;
}

/** Deactivates a running year without touching its enrolments. */
export async function pauseYear(yearId: string, actor: Actor) {
  const year = await prisma.academicYear.findUnique({ where: { id: yearId }, select: { id: true, name: true, isActive: true } });
  if (!year) throw new AppError(404, "ACADEMIC_YEAR_NOT_FOUND", "Academic year not found");
  if (!year.isActive) throw new AppError(409, "ACADEMIC_YEAR_NOT_ACTIVE", `${year.name} is not active`);
  await prisma.academicYear.update({ where: { id: year.id }, data: { isActive: false } });
  await audit(actor, "academic-year.pause", year.id, `Deactivated ${year.name}`);
  notifyStaff(["HEAD_OF_PROGRAMS", "HEAD_OF_HOSOM", "SECRETARIAT"], { title: "Academic year paused", message: `${year.name} was deactivated. Enrolments are unchanged.`, entityId: year.id }, actor.id);
}

/** Ends the year: completes its active enrolments and makes it read-only. */
export async function closeYear(yearId: string, actor: Actor | null, now = new Date()) {
  const year = await prisma.academicYear.findUnique({
    where: { id: yearId },
    select: { id: true, name: true, startedAt: true, closedAt: true, terms: { select: { id: true } } },
  });
  if (!year) throw new AppError(404, "ACADEMIC_YEAR_NOT_FOUND", "Academic year not found");
  if (year.closedAt) throw new AppError(409, "ACADEMIC_YEAR_CLOSED", `${year.name} is already closed`);
  if (!year.startedAt) throw new AppError(409, "ACADEMIC_YEAR_NOT_STARTED", `${year.name} never started, so there is nothing to close. Delete it instead.`);

  const termIds = year.terms.map((term) => term.id);
  const finishing = await prisma.enrollment.findMany({
    where: { academicPeriodId: { in: termIds }, status: "ACTIVE" },
    select: { student: { select: { userId: true } } },
  });
  const [completed] = await prisma.$transaction([
    prisma.enrollment.updateMany({ where: { academicPeriodId: { in: termIds }, status: "ACTIVE" }, data: { status: "COMPLETED", completedAt: now } }),
    prisma.academicPeriod.updateMany({ where: { id: { in: termIds } }, data: { isCurrent: false } }),
    prisma.academicYear.update({ where: { id: year.id }, data: { isActive: false, closedAt: now } }),
  ]);
  await audit(actor, "academic-year.close", year.id, `Closed ${year.name}: ${completed.count} enrolments completed`);
  notifyStaff(YEAR_STAFF, { title: "Academic year closed", message: `${year.name} is closed. ${completed.count} course enrolment${completed.count === 1 ? " was" : "s were"} marked complete.`, entityId: year.id }, actor?.id);
  notifyLater(
    { users: finishing.map((row) => row.student.userId) },
    { title: "Academic year completed", message: `${year.name} has ended and your courses for it are complete. Results will appear once published.`, entityType: "academic-year", entityId: year.id, href: "/portal/student/academic-years" },
  );
  return { enrolmentsCompleted: completed.count };
}

// ------------------------------------------------------------------ calendar job

/**
 * Runs the calendar: starts years whose start date has arrived, closes years whose end date has passed,
 * keeps the current term in step, and enrols students added to a programme since the year started.
 */
export async function runAcademicCalendar(now = new Date()) {
  const today = startOfToday(now);
  const report = { started: [] as string[], closed: [] as string[], waiting: [] as string[], enrolled: 0 };

  const toClose = await prisma.academicYear.findMany({
    where: { closedAt: null, startedAt: { not: null }, endDate: { lt: today } },
    select: { id: true, name: true },
  });
  for (const year of toClose) {
    await closeYear(year.id, null, now);
    report.closed.push(year.name);
  }

  const toStart = await prisma.academicYear.findMany({
    where: { autoStart: true, startedAt: null, closedAt: null, isActive: false, startDate: { lte: today }, endDate: { gte: today } },
    select: { id: true, name: true },
    orderBy: { startDate: "asc" },
  });
  for (const year of toStart) {
    try {
      const result = await startYear(year.id, null, now);
      report.started.push(year.name);
      report.enrolled += result.enrolmentsCreated;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      report.waiting.push(`${year.name}: ${error.message}`);
    }
  }

  const running = await prisma.academicYear.findMany({ where: { isActive: true }, select: { id: true } });
  for (const year of running) {
    await refreshCurrentTerm(year.id, now);
    report.enrolled += (await syncEnrolments(year.id)).enrolmentsCreated;
  }
  return report;
}
