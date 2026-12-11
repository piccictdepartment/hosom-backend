import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import type { Prisma } from "../../generated/prisma/client.js";
import {
  closeYear,
  pauseYear,
  planTerms,
  programmeStudentsWhere,
  startBlockers,
  startYear,
  syncEnrolments,
  termName,
  yearPhase,
  yearState,
  type Actor,
} from "./academicYear.service.js";

/**
 * Academic years (e.g. 2026/2027): their terms, the programmes offered and the classes taught in each.
 * The Head of Programs manages them; the Head of HOSOM and other leaders can view them.
 */

const MANAGERS = ["HEAD_OF_PROGRAMS", "SYSTEM_ADMIN"] as const;
const VIEWERS = [...MANAGERS, "HEAD_OF_HOSOM", "DIRECTOR", "SECRETARIAT", "ADMINISTRATION", "FINANCE"] as const;
const DAY = 86_400_000;

const uuid = z.uuid();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in YYYY-MM-DD format")
  .transform((value) => new Date(`${value}T00:00:00.000Z`))
  .refine((value) => !Number.isNaN(value.getTime()), "Enter a valid date");
const yearName = z
  .string()
  .trim()
  .regex(/^\d{4}\/\d{4}$/, "Use the format 2026/2027")
  .refine((value) => {
    const [first, second] = value.split("/").map(Number);
    return second === first! + 1;
  }, "The second year must follow the first, as in 2026/2027");
const description = z.string().trim().max(2000).optional().nullable().transform((value) => value || null);
const capacity = z.number().int().min(1).max(100_000).optional().nullable();
const programStatus = z.enum(["OFFERED", "SUSPENDED"]);
const notes = z.string().trim().max(1000).optional().nullable().transform((value) => value || null);
const yearOfStudy = z.number().int().min(1).max(8).optional().nullable();
const termLabel = z.string().trim().min(1).max(40);

const assignmentInput = z
  .object({ programId: uuid, intakeCapacity: capacity, notes, status: programStatus.optional() })
  .strict();

const listSchema = z.object({
  query: z.object({
    search: z.string().trim().max(50).optional(),
    state: z.enum(["PLANNING", "ACTIVE", "PAUSED", "CLOSED"]).optional(),
  }),
});
const idSchema = z.object({ params: z.object({ id: uuid }) });
const createSchema = z.object({
  body: z
    .object({
      name: yearName,
      startDate: day,
      endDate: day,
      description,
      autoStart: z.boolean().optional(),
      terms: z.number().int().min(1).max(4).optional(),
      programs: z.array(assignmentInput).max(200).optional(),
    })
    .strict(),
});
const updateSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({ name: yearName.optional(), startDate: day.optional(), endDate: day.optional(), description, autoStart: z.boolean().optional() })
    .strict()
    .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" }),
});
const addProgramsSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ programs: z.array(assignmentInput).min(1).max(200) }).strict(),
});
const assignmentSchema = z.object({ params: z.object({ id: uuid, assignmentId: uuid }) });
const updateAssignmentSchema = z.object({
  params: z.object({ id: uuid, assignmentId: uuid }),
  body: z
    .object({ status: programStatus.optional(), intakeCapacity: capacity, notes })
    .strict()
    .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" }),
});
const copySchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ fromYearId: uuid, includeClasses: z.boolean().optional() }).strict(),
});
const addTermSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ label: termLabel, startDate: day, endDate: day }).strict(),
});
const termSchema = z.object({ params: z.object({ id: uuid, termId: uuid }) });
const updateTermSchema = z.object({
  params: z.object({ id: uuid, termId: uuid }),
  body: z
    .object({ label: termLabel.optional(), startDate: day.optional(), endDate: day.optional() })
    .strict()
    .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" }),
});
const addClassesSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      yearProgramId: uuid,
      termId: uuid,
      courses: z.array(z.object({ courseId: uuid, yearOfStudy }).strict()).min(1).max(100),
      notes,
    })
    .strict(),
});
const classSchema = z.object({ params: z.object({ id: uuid, classId: uuid }) });
const updateClassSchema = z.object({
  params: z.object({ id: uuid, classId: uuid }),
  body: z
    .object({ termId: uuid.optional(), yearOfStudy, notes })
    .strict()
    .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" }),
});

// ------------------------------------------------------------------ loading and presenting

const programSelect = { select: { id: true, code: true, name: true, awardType: true, duration: true, isActive: true } } as const;
const personSelect = { select: { id: true, firstName: true, surname: true } } as const;
const yearInclude = {
  createdBy: personSelect,
  terms: {
    select: { id: true, name: true, semester: true, startDate: true, endDate: true, isCurrent: true },
    orderBy: { startDate: "asc" },
  },
  programs: {
    include: {
      program: programSelect,
      assignedBy: personSelect,
      classes: {
        include: {
          course: {
            select: {
              id: true,
              code: true,
              title: true,
              credits: true,
              status: true,
              lecturers: { select: { isPrimary: true, lecturer: personSelect } },
            },
          },
          term: { select: { id: true, name: true, semester: true } },
        },
        orderBy: { course: { code: "asc" } },
      },
    },
    orderBy: { program: { code: "asc" } },
  },
} satisfies Prisma.AcademicYearInclude;

type YearRecord = Prisma.AcademicYearGetPayload<{ include: typeof yearInclude }>;

/** Adds lifecycle, readiness and enrolment figures to stored years. */
async function present(years: YearRecord[]) {
  const termIds = years.flatMap((year) => year.terms.map((term) => term.id));
  const [enrolments, programmeEnrolments] = termIds.length
    ? await Promise.all([
        prisma.enrollment.groupBy({
          by: ["courseId", "academicPeriodId"],
          where: { academicPeriodId: { in: termIds }, status: { in: ["ACTIVE", "COMPLETED"] } },
          _count: { _all: true },
        }),
        prisma.programEnrollment.findMany({
          where: { academicPeriodId: { in: termIds } },
          select: { studentId: true, programId: true, academicPeriodId: true },
        }),
      ])
    : [[], []];

  // Students who would be enrolled, counted once per programme, only for years still to run.
  const openProgrammes = new Map<string, { id: string; code: string; name: string }>();
  for (const year of years) {
    if (year.closedAt) continue;
    for (const row of year.programs) openProgrammes.set(row.programId, row.program);
  }
  const eligible = new Map<string, number>();
  await Promise.all(
    [...openProgrammes.values()].map(async (program) => {
      eligible.set(program.id, await prisma.student.count({ where: programmeStudentsWhere(program) }));
    }),
  );

  return years.map((year) => {
    const yearTerms = new Set(year.terms.map((term) => term.id));
    const mine = programmeEnrolments.filter((row) => yearTerms.has(row.academicPeriodId));
    const studentsIn = (programId?: string) =>
      new Set(mine.filter((row) => !programId || row.programId === programId).map((row) => row.studentId)).size;
    const offered = year.programs.filter((row) => row.status === "OFFERED");
    const state = yearState(year);
    const blockers = state === "PLANNING" || state === "PAUSED" ? startBlockers({ ...year, programs: offered }) : [];

    const programs = year.programs.map((row) => ({
      ...row,
      enrolledStudents: studentsIn(row.programId),
      eligibleStudents: year.closedAt ? null : (eligible.get(row.programId) ?? 0),
      classes: row.classes.map((item) => ({
        ...item,
        enrolled: enrolments.find((group) => group.courseId === item.courseId && group.academicPeriodId === item.termId)?._count._all ?? 0,
      })),
    }));

    const nextEvent =
      state === "PLANNING" && year.autoStart
        ? { type: "AUTO_START" as const, date: year.startDate }
        : state === "ACTIVE" || state === "PAUSED"
          ? { type: "AUTO_CLOSE" as const, date: new Date(year.endDate.getTime() + DAY) }
          : null;

    return {
      ...year,
      programs,
      state,
      phase: yearPhase(year),
      nextEvent,
      readiness: {
        ready: blockers.length === 0,
        blockers,
        programmesWithoutClasses: offered.filter((row) => !row.classes.length).map((row) => row.program.code),
      },
      summary: {
        programmes: year.programs.length,
        offered: offered.length,
        suspended: year.programs.length - offered.length,
        intakeCapacity: offered.reduce((sum, row) => sum + (row.intakeCapacity ?? 0), 0),
        terms: year.terms.length,
        classes: year.programs.reduce((sum, row) => sum + row.classes.length, 0),
        enrolledStudents: studentsIn(),
        eligibleStudents: year.closedAt ? null : offered.reduce((sum, row) => sum + (eligible.get(row.programId) ?? 0), 0),
      },
    };
  });
}

async function requireYear(id: string) {
  const year = await prisma.academicYear.findUnique({ where: { id }, include: yearInclude });
  if (!year) throw new AppError(404, "ACADEMIC_YEAR_NOT_FOUND", "Academic year not found");
  return year;
}

async function presentOne(id: string) {
  return (await present([await requireYear(id)]))[0]!;
}

function actorOf(req: Parameters<RequestHandler>[0]): Actor {
  return { id: req.user!.id, role: req.user!.role };
}

function assertNotClosed(year: { name: string; closedAt: Date | null }) {
  if (year.closedAt) throw new AppError(409, "ACADEMIC_YEAR_CLOSED", `${year.name} is closed and can no longer be changed`);
}

/** Academic years must not overlap; also checks the order of the dates. */
async function assertDates(startDate: Date, endDate: Date, excludeId?: string) {
  if (endDate <= startDate) throw new AppError(400, "INVALID_DATE_RANGE", "The end date must be after the start date");
  const days = (endDate.getTime() - startDate.getTime()) / DAY;
  if (days > 550) throw new AppError(400, "YEAR_TOO_LONG", "An academic year cannot run for more than 18 months");
  const overlap = await prisma.academicYear.findFirst({
    where: { ...(excludeId ? { id: { not: excludeId } } : {}), startDate: { lte: endDate }, endDate: { gte: startDate } },
    select: { name: true },
  });
  if (overlap) throw new AppError(409, "ACADEMIC_YEAR_OVERLAP", `These dates overlap with academic year ${overlap.name}`);
}

async function assertNameFree(name: string, excludeId?: string) {
  const existing = await prisma.academicYear.findFirst({
    where: { name, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (existing) throw new AppError(409, "ACADEMIC_YEAR_EXISTS", `Academic year ${name} already exists`);
}

/** Only active catalogue programmes can be newly offered. */
async function assertProgramsAssignable(programIds: string[]) {
  const unique = [...new Set(programIds)];
  if (unique.length !== programIds.length) throw new AppError(400, "DUPLICATE_PROGRAMME", "Each programme can be added once");
  const programs = await prisma.program.findMany({ where: { id: { in: unique } }, select: { id: true, code: true, isActive: true } });
  if (programs.length !== unique.length) throw new AppError(404, "PROGRAM_NOT_FOUND", "One or more programmes were not found");
  const inactive = programs.filter((program) => !program.isActive);
  if (inactive.length) {
    throw new AppError(400, "PROGRAM_INACTIVE", `Inactive programmes cannot be offered: ${inactive.map((program) => program.code).join(", ")}`);
  }
}

/** Terms sit inside the year and never overlap each other. */
function assertTermFits(
  year: { name: string; startDate: Date; endDate: Date; terms: { id: string; name: string; startDate: Date | null; endDate: Date | null }[] },
  startDate: Date,
  endDate: Date,
  excludeId?: string,
) {
  if (endDate < startDate) throw new AppError(400, "INVALID_DATE_RANGE", "A term must end on or after its start date");
  if (startDate < year.startDate || endDate > year.endDate) {
    throw new AppError(400, "TERM_OUTSIDE_YEAR", `Terms must fall within ${year.name}`);
  }
  const clash = year.terms.find(
    (term) => term.id !== excludeId && term.startDate && term.endDate && term.startDate <= endDate && term.endDate >= startDate,
  );
  if (clash) throw new AppError(409, "TERM_OVERLAP", `These dates overlap with ${clash.name}`);
}

async function assertTermNameFree(name: string, excludeId?: string) {
  const existing = await prisma.academicPeriod.findFirst({ where: { name, ...(excludeId ? { id: { not: excludeId } } : {}) }, select: { id: true } });
  if (existing) throw new AppError(409, "TERM_EXISTS", `An academic period called "${name}" already exists`);
}

/** Drops the enrolments that a class (or programme) created, when it is taken out of a running year. */
async function dropEnrolments(classes: { courseId: string; termId: string }[], programId: string) {
  let dropped = 0;
  for (const row of classes) {
    const result = await prisma.enrollment.updateMany({
      where: { courseId: row.courseId, academicPeriodId: row.termId, status: "ACTIVE", programEnrollment: { programId } },
      data: { status: "DROPPED" },
    });
    dropped += result.count;
  }
  return dropped;
}

// ------------------------------------------------------------------ years

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listSchema>;
  const stateWhere: Record<string, Prisma.AcademicYearWhereInput> = {
    PLANNING: { startedAt: null, closedAt: null },
    ACTIVE: { isActive: true },
    PAUSED: { isActive: false, startedAt: { not: null }, closedAt: null },
    CLOSED: { closedAt: { not: null } },
  };
  const years = await prisma.academicYear.findMany({
    where: {
      ...(query.state ? stateWhere[query.state] : {}),
      ...(query.search ? { name: { contains: query.search } } : {}),
    },
    include: yearInclude,
    orderBy: { startDate: "desc" },
  });
  sendSuccess(res, await present(years));
};

const programmeCatalogue: RequestHandler = async (_req, res) => {
  const programs = await prisma.program.findMany({
    select: { ...programSelect.select, _count: { select: { academicYears: true } } },
    orderBy: { code: "asc" },
  });
  sendSuccess(res, programs);
};

const courseCatalogue: RequestHandler = async (_req, res) => {
  const courses = await prisma.course.findMany({
    select: {
      id: true,
      code: true,
      title: true,
      credits: true,
      status: true,
      programId: true,
      program: { select: { id: true, code: true, name: true } },
      lecturers: { select: { isPrimary: true, lecturer: personSelect } },
    },
    orderBy: { code: "asc" },
  });
  sendSuccess(res, courses);
};

const getOne: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  sendSuccess(res, await presentOne(params.id));
};

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createSchema>;
  await assertNameFree(body.name);
  await assertDates(body.startDate, body.endDate);
  const programs = body.programs ?? [];
  if (programs.length) await assertProgramsAssignable(programs.map((row) => row.programId));
  const terms = planTerms(body.name, body.startDate, body.endDate, body.terms ?? 2);
  for (const term of terms) await assertTermNameFree(term.name);

  const year = await prisma.academicYear.create({
    data: {
      name: body.name,
      startDate: body.startDate,
      endDate: body.endDate,
      description: body.description,
      autoStart: body.autoStart ?? true,
      createdById: req.user!.id,
      terms: { create: terms },
      programs: {
        create: programs.map((row) => ({
          programId: row.programId,
          intakeCapacity: row.intakeCapacity ?? null,
          notes: row.notes,
          status: row.status ?? "OFFERED",
          assignedById: req.user!.id,
        })),
      },
    },
    select: { id: true },
  });
  sendSuccess(res, await presentOne(year.id), 201);
};

const update: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const renaming = body.name && body.name !== year.name;
  if (renaming) {
    if (year.startedAt) throw new AppError(409, "ACADEMIC_YEAR_STARTED", "A year cannot be renamed once it has started");
    await assertNameFree(body.name!, year.id);
  }
  if (body.startDate || body.endDate) {
    const startDate = body.startDate ?? year.startDate;
    const endDate = body.endDate ?? year.endDate;
    if (year.startedAt && body.startDate && body.startDate.getTime() !== year.startDate.getTime()) {
      throw new AppError(409, "ACADEMIC_YEAR_STARTED", "The start date cannot change once the year has started");
    }
    await assertDates(startDate, endDate, year.id);
    const outside = year.terms.find((term) => (term.startDate && term.startDate < startDate) || (term.endDate && term.endDate > endDate));
    if (outside) throw new AppError(409, "TERM_OUTSIDE_YEAR", `${outside.name} falls outside the new dates. Adjust the term first.`);
  }

  await prisma.$transaction(async (tx) => {
    await tx.academicYear.update({ where: { id: year.id }, data: body });
    if (renaming) {
      for (const term of year.terms) {
        await tx.academicPeriod.update({
          where: { id: term.id },
          data: { academicYear: body.name, name: term.name.startsWith(year.name) ? body.name + term.name.slice(year.name.length) : term.name },
        });
      }
    }
  });
  sendSuccess(res, await presentOne(year.id));
};

const activate: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const result = await startYear(params.id, actorOf(req));
  sendSuccess(res, { year: await presentOne(params.id), enrolment: result });
};

const deactivate: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  await pauseYear(params.id, actorOf(req));
  sendSuccess(res, await presentOne(params.id));
};

const close: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const result = await closeYear(params.id, actorOf(req));
  sendSuccess(res, { year: await presentOne(params.id), ...result });
};

const sync: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const year = await requireYear(params.id);
  if (!year.isActive) throw new AppError(409, "ACADEMIC_YEAR_NOT_ACTIVE", "Enrolments are only updated while the year is active");
  const result = await syncEnrolments(year.id);
  sendSuccess(res, { year: await presentOne(year.id), enrolment: result });
};

const remove: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const year = await requireYear(params.id);
  if (year.startedAt) {
    throw new AppError(409, "ACADEMIC_YEAR_STARTED", "A year that has started keeps its records and cannot be deleted");
  }
  const termIds = year.terms.map((term) => term.id);
  await prisma.academicYear.delete({ where: { id: year.id } });
  // Its terms go too, unless something else (fees, courses, enrolments) has been linked to them meanwhile.
  for (const id of termIds) {
    const term = await prisma.academicPeriod.findUnique({
      where: { id },
      select: { _count: { select: { courses: true, enrollments: true, programEnrollments: true, liveClasses: true, feeStructures: true, yearClasses: true } } },
    });
    if (term && Object.values(term._count).every((count) => count === 0)) await prisma.academicPeriod.delete({ where: { id } });
  }
  res.status(204).end();
};

// ------------------------------------------------------------------ programmes

const addPrograms: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof addProgramsSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const ids = body.programs.map((row) => row.programId);
  await assertProgramsAssignable(ids);
  const already = year.programs.filter((row) => ids.includes(row.programId));
  if (already.length) {
    throw new AppError(409, "PROGRAMME_ALREADY_ASSIGNED", `Already in ${year.name}: ${already.map((row) => row.program.code).join(", ")}`);
  }
  await prisma.academicYearProgram.createMany({
    data: body.programs.map((row) => ({
      academicYearId: year.id,
      programId: row.programId,
      intakeCapacity: row.intakeCapacity ?? null,
      notes: row.notes,
      status: row.status ?? "OFFERED",
      assignedById: req.user!.id,
    })),
  });
  sendSuccess(res, await presentOne(year.id), 201);
};

function findAssignment(year: YearRecord, assignmentId: string) {
  const assignment = year.programs.find((row) => row.id === assignmentId);
  if (!assignment) throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "This programme is not assigned to the academic year");
  return assignment;
}

const updateAssignment: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateAssignmentSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const assignment = findAssignment(year, params.assignmentId);
  // A running year must keep at least one offered programme.
  if (body.status === "SUSPENDED" && year.isActive) {
    const otherOffered = year.programs.filter((row) => row.id !== assignment.id && row.status === "OFFERED").length;
    if (!otherOffered) throw new AppError(409, "LAST_OFFERED_PROGRAMME", "An active academic year must offer at least one programme");
  }
  await prisma.academicYearProgram.update({ where: { id: assignment.id }, data: body });
  // Offering a programme again in a running year enrols its students straight away.
  if (year.isActive && body.status === "OFFERED" && assignment.status === "SUSPENDED") await syncEnrolments(year.id, assignment.id);
  sendSuccess(res, await presentOne(year.id));
};

const removeAssignment: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof assignmentSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const assignment = findAssignment(year, params.assignmentId);
  if (year.isActive && assignment.status === "OFFERED") {
    const otherOffered = year.programs.filter((row) => row.id !== assignment.id && row.status === "OFFERED").length;
    if (!otherOffered) throw new AppError(409, "LAST_OFFERED_PROGRAMME", "An active academic year must offer at least one programme");
  }
  const dropped = year.startedAt ? await dropEnrolments(assignment.classes, assignment.programId) : 0;
  await prisma.academicYearProgram.delete({ where: { id: assignment.id } });
  sendSuccess(res, await presentOne(year.id), 200, { droppedEnrolments: dropped });
};

/** Starts a year from an earlier one: copies its programmes and, by default, their classes term by term. */
const copyPrograms: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof copySchema>;
  if (params.id === body.fromYearId) throw new AppError(400, "SAME_YEAR", "Choose a different academic year to copy from");
  const [target, source] = await Promise.all([requireYear(params.id), requireYear(body.fromYearId)]);
  assertNotClosed(target);
  // Where each programme lives in the target year, and which courses it already teaches there.
  const destinations = new Map(target.programs.map((row) => [row.programId, { id: row.id, courses: new Set(row.classes.map((item) => item.courseId)) }]));
  const newProgrammes = source.programs.filter((row) => !destinations.has(row.programId) && row.program.isActive);

  let classesCopied = 0;
  await prisma.$transaction(async (tx) => {
    for (const row of newProgrammes) {
      const created = await tx.academicYearProgram.create({
        data: {
          academicYearId: target.id,
          programId: row.programId,
          intakeCapacity: row.intakeCapacity,
          notes: row.notes,
          status: row.status,
          assignedById: req.user!.id,
        },
        select: { id: true },
      });
      destinations.set(row.programId, { id: created.id, courses: new Set() });
    }
    if (body.includeClasses === false || !target.terms.length) return;
    // Term N of the old year maps to term N of the new one (or its last term).
    const sourceTerms = source.terms.map((term) => term.id);
    for (const row of source.programs) {
      const destination = destinations.get(row.programId);
      if (!destination) continue;
      for (const item of row.classes) {
        if (destination.courses.has(item.courseId) || item.course.status !== "ACTIVE") continue;
        const index = Math.max(0, sourceTerms.indexOf(item.termId));
        const termId = target.terms[Math.min(index, target.terms.length - 1)]!.id;
        await tx.academicYearClass.create({
          data: { academicYearId: target.id, yearProgramId: destination.id, courseId: item.courseId, termId, yearOfStudy: item.yearOfStudy, notes: item.notes },
        });
        destination.courses.add(item.courseId);
        classesCopied += 1;
      }
    }
  });
  if (target.isActive) await syncEnrolments(target.id);
  sendSuccess(res, { year: await presentOne(target.id), copied: newProgrammes.length, classesCopied });
};

// ------------------------------------------------------------------ terms

const addTerm: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof addTermSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  assertTermFits(year, body.startDate, body.endDate);
  const name = termName(year.name, body.label);
  await assertTermNameFree(name);
  await prisma.academicPeriod.create({
    data: { name, academicYear: year.name, semester: body.label, startDate: body.startDate, endDate: body.endDate, academicYearId: year.id },
  });
  sendSuccess(res, await presentOne(year.id), 201);
};

const updateTerm: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateTermSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const term = year.terms.find((row) => row.id === params.termId);
  if (!term) throw new AppError(404, "TERM_NOT_FOUND", "This term does not belong to the academic year");
  assertTermFits(year, body.startDate ?? term.startDate ?? year.startDate, body.endDate ?? term.endDate ?? year.endDate, term.id);
  const name = body.label ? termName(year.name, body.label) : undefined;
  if (name) await assertTermNameFree(name, term.id);
  await prisma.academicPeriod.update({
    where: { id: term.id },
    data: { ...(name ? { name, semester: body.label } : {}), startDate: body.startDate, endDate: body.endDate },
  });
  sendSuccess(res, await presentOne(year.id));
};

const removeTerm: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof termSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const term = await prisma.academicPeriod.findFirst({
    where: { id: params.termId, academicYearId: year.id },
    select: { id: true, name: true, _count: { select: { yearClasses: true, enrollments: true, programEnrollments: true, courses: true, feeStructures: true, liveClasses: true } } },
  });
  if (!term) throw new AppError(404, "TERM_NOT_FOUND", "This term does not belong to the academic year");
  if (term._count.yearClasses) throw new AppError(409, "TERM_HAS_CLASSES", `Move or remove the ${term._count.yearClasses} classes in ${term.name} first`);
  if (Object.values(term._count).some((count) => count > 0)) {
    throw new AppError(409, "TERM_IN_USE", `${term.name} already has enrolments, courses or fees linked to it`);
  }
  await prisma.academicPeriod.delete({ where: { id: term.id } });
  sendSuccess(res, await presentOne(year.id));
};

// ------------------------------------------------------------------ classes

const addClasses: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof addClassesSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const assignment = findAssignment(year, body.yearProgramId);
  if (!year.terms.some((term) => term.id === body.termId)) throw new AppError(404, "TERM_NOT_FOUND", "This term does not belong to the academic year");

  const ids = body.courses.map((row) => row.courseId);
  if (new Set(ids).size !== ids.length) throw new AppError(400, "DUPLICATE_COURSE", "Each course can be added once");
  const courses = await prisma.course.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, status: true, programId: true } });
  if (courses.length !== ids.length) throw new AppError(404, "COURSE_NOT_FOUND", "One or more courses were not found");
  const inactive = courses.filter((course) => course.status !== "ACTIVE");
  if (inactive.length) throw new AppError(400, "COURSE_NOT_ACTIVE", `Only active courses can be taught: ${inactive.map((course) => course.code).join(", ")}`);
  const foreign = courses.filter((course) => course.programId && course.programId !== assignment.programId);
  if (foreign.length) {
    throw new AppError(400, "COURSE_OTHER_PROGRAMME", `These courses belong to another programme: ${foreign.map((course) => course.code).join(", ")}`);
  }
  const already = assignment.classes.filter((row) => ids.includes(row.courseId));
  if (already.length) {
    throw new AppError(409, "CLASS_EXISTS", `Already taught to ${assignment.program.code} this year: ${already.map((row) => row.course.code).join(", ")}`);
  }

  await prisma.academicYearClass.createMany({
    data: body.courses.map((row) => ({
      academicYearId: year.id,
      yearProgramId: assignment.id,
      courseId: row.courseId,
      termId: body.termId,
      yearOfStudy: row.yearOfStudy ?? null,
      notes: body.notes,
    })),
  });
  // In a running year, the programme's students join the new classes immediately.
  const enrolment = year.isActive && assignment.status === "OFFERED" ? await syncEnrolments(year.id, assignment.id) : null;
  sendSuccess(res, { year: await presentOne(year.id), enrolment }, 201);
};

function findClass(year: YearRecord, classId: string) {
  for (const assignment of year.programs) {
    const found = assignment.classes.find((row) => row.id === classId);
    if (found) return { assignment, item: found };
  }
  throw new AppError(404, "CLASS_NOT_FOUND", "This class does not belong to the academic year");
}

const updateClass: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateClassSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const { assignment, item } = findClass(year, params.classId);
  if (body.termId && body.termId !== item.termId) {
    if (!year.terms.some((term) => term.id === body.termId)) throw new AppError(404, "TERM_NOT_FOUND", "This term does not belong to the academic year");
    const enrolled = await prisma.enrollment.count({ where: { courseId: item.courseId, academicPeriodId: item.termId, programEnrollment: { programId: assignment.programId } } });
    if (enrolled) throw new AppError(409, "CLASS_HAS_ENROLMENTS", "Students are already enrolled in this class, so its term cannot change");
  }
  await prisma.academicYearClass.update({ where: { id: item.id }, data: body });
  if (year.isActive && assignment.status === "OFFERED") await syncEnrolments(year.id, assignment.id);
  sendSuccess(res, await presentOne(year.id));
};

const removeClass: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof classSchema>;
  const year = await requireYear(params.id);
  assertNotClosed(year);
  const { assignment, item } = findClass(year, params.classId);
  const dropped = year.startedAt ? await dropEnrolments([item], assignment.programId) : 0;
  await prisma.academicYearClass.delete({ where: { id: item.id } });
  sendSuccess(res, await presentOne(year.id), 200, { droppedEnrolments: dropped });
};

export const academicYearRouter = Router();
academicYearRouter.use(authenticate, authorize(...VIEWERS));
academicYearRouter.get("/", validate(listSchema), list);
academicYearRouter.get("/programmes", programmeCatalogue);
academicYearRouter.get("/courses", courseCatalogue);
academicYearRouter.get("/:id", validate(idSchema), getOne);

const manage = authorize(...MANAGERS);
academicYearRouter.post("/", manage, validate(createSchema), create);
academicYearRouter.patch("/:id", manage, validate(updateSchema), update);
academicYearRouter.delete("/:id", manage, validate(idSchema), remove);
academicYearRouter.post("/:id/activate", manage, validate(idSchema), activate);
academicYearRouter.post("/:id/deactivate", manage, validate(idSchema), deactivate);
academicYearRouter.post("/:id/close", manage, validate(idSchema), close);
academicYearRouter.post("/:id/sync", manage, validate(idSchema), sync);
academicYearRouter.post("/:id/programmes", manage, validate(addProgramsSchema), addPrograms);
academicYearRouter.post("/:id/programmes/copy", manage, validate(copySchema), copyPrograms);
academicYearRouter.patch("/:id/programmes/:assignmentId", manage, validate(updateAssignmentSchema), updateAssignment);
academicYearRouter.delete("/:id/programmes/:assignmentId", manage, validate(assignmentSchema), removeAssignment);
academicYearRouter.post("/:id/terms", manage, validate(addTermSchema), addTerm);
academicYearRouter.patch("/:id/terms/:termId", manage, validate(updateTermSchema), updateTerm);
academicYearRouter.delete("/:id/terms/:termId", manage, validate(termSchema), removeTerm);
academicYearRouter.post("/:id/classes", manage, validate(addClassesSchema), addClasses);
academicYearRouter.patch("/:id/classes/:classId", manage, validate(updateClassSchema), updateClass);
academicYearRouter.delete("/:id/classes/:classId", manage, validate(classSchema), removeClass);
