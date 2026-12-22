import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { assertCourseTeachingAccess, requireStudentForUser } from "../../utils/courseAccess.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { notifyLater } from "../notifications/notification.service.js";
import { courseGrades, coverageFor, findScheme, inWindow, schemeFor, schoolScheme, scopeKey } from "./grading.service.js";

/**
 * Grading settings and course marks.
 * The Head of Programs creates a scheme for each academic year (and may vary it by semester or course).
 * Lecturers see what they still need to add; students see their course marks.
 */

const EDITORS = ["HEAD_OF_PROGRAMS", "SYSTEM_ADMIN"] as const;
const VIEWERS = [...EDITORS, "HEAD_OF_HOSOM", "DIRECTOR", "ADMINISTRATION", "SECRETARIAT", "LECTURER"] as const;
const uuid = z.uuid();
const weight = z.number().min(0).max(100);

const weights = z
  .object({
    assignmentsWeight: weight,
    quizzesWeight: weight,
    examsWeight: weight,
    passMark: z.number().min(0).max(100),
    notes: z.string().trim().max(2000).optional().nullable().transform((value) => value || null),
  })
  .refine((value) => Math.abs(value.assignmentsWeight + value.quizzesWeight + value.examsWeight - 100) < 0.01, {
    message: "Assignments, quizzes and exams must add up to 100%",
    path: ["examsWeight"],
  });

const bands = z
  .array(z.object({ grade: z.string().trim().min(1).max(4), min: z.number().min(0).max(100), label: z.string().trim().max(40).default("") }))
  .min(2, "Add at least two grades")
  .max(15)
  .refine((rows) => rows.some((row) => row.min === 0), { message: "The lowest grade must start at 0%" })
  .refine((rows) => new Set(rows.map((row) => row.min)).size === rows.length, { message: "Each grade needs a different starting mark" })
  .refine((rows) => new Set(rows.map((row) => row.grade.toUpperCase())).size === rows.length, { message: "Each grade letter must be different" });

const schoolSchema = z.object({ body: z.intersection(weights, z.object({ bands })) });
const yearBody = z.intersection(weights, z.object({ bands: bands.optional() }));
const yearSchema = z.object({ params: z.object({ yearId: uuid }), body: yearBody });
const termSchema = z.object({ params: z.object({ yearId: uuid, termId: uuid }), body: weights });
const termParams = z.object({ params: z.object({ yearId: uuid, termId: uuid }) });
const yearParams = z.object({ params: z.object({ yearId: uuid }) });
const courseSchema = z.object({ params: z.object({ courseId: uuid }), body: weights, query: z.object({ yearId: uuid.optional() }) });
const courseParams = z.object({
  params: z.object({ courseId: uuid }),
  query: z.object({ termId: uuid.optional(), yearId: uuid.optional() }),
});
const settingsQuery = z.object({ query: z.object({ yearId: uuid.optional() }) });

function splitText(body: { assignmentsWeight: number; quizzesWeight: number; examsWeight: number }) {
  return `assignments ${body.assignmentsWeight}%, quizzes ${body.quizzesWeight}%, exams ${body.examsWeight}%`;
}

async function requireYear(yearId: string) {
  const year = await prisma.academicYear.findUnique({
    where: { id: yearId },
    select: { id: true, name: true, isActive: true, terms: { select: { id: true, name: true, semester: true, startDate: true, endDate: true, isCurrent: true }, orderBy: { startDate: "asc" } } },
  });
  if (!year) throw new AppError(404, "YEAR_NOT_FOUND", "Academic year not found");
  return year;
}

async function requireTerm(yearId: string, termId: string) {
  const year = await requireYear(yearId);
  const term = year.terms.find((row) => row.id === termId);
  if (!term) throw new AppError(404, "TERM_NOT_FOUND", "This semester is not part of that academic year");
  return { year, term };
}

async function upsertScheme(
  key: string,
  data: {
    academicYearId?: string | null;
    termId?: string | null;
    courseId?: string | null;
    assignmentsWeight: number;
    quizzesWeight: number;
    examsWeight: number;
    passMark: number;
    notes: string | null;
    bands?: Prisma.InputJsonValue;
    updatedById: string;
  },
) {
  const payload = {
    academicYearId: data.academicYearId ?? null,
    termId: data.termId ?? null,
    courseId: data.courseId ?? null,
    assignmentsWeight: data.assignmentsWeight,
    quizzesWeight: data.quizzesWeight,
    examsWeight: data.examsWeight,
    passMark: data.passMark,
    notes: data.notes,
    ...(data.bands !== undefined ? { bands: data.bands } : {}),
    updatedById: data.updatedById,
  };
  await prisma.gradingScheme.upsert({
    where: { scopeKey: key },
    create: { scopeKey: key, ...payload },
    update: payload,
  });
}

async function yearSettings(yearId: string) {
  const year = await requireYear(yearId);
  const school = await schoolScheme();
  const yearScheme = await findScheme(scopeKey.year(yearId));
  const termSchemes = await prisma.gradingScheme.findMany({ where: { scopeKey: { in: year.terms.map((term) => scopeKey.term(term.id)) } } });
  const termById = new Map(termSchemes.map((row) => [row.termId, row]));
  const classes = await prisma.academicYearClass.findMany({
    where: { academicYearId: yearId },
    select: {
      courseId: true,
      termId: true,
      course: { select: { id: true, code: true, title: true, program: { select: { id: true, code: true, name: true } } } },
      term: { select: { id: true, name: true, semester: true, startDate: true, endDate: true } },
    },
    orderBy: { course: { code: "asc" } },
  });
  const uniqueCourses = [...new Map(classes.map((row) => [row.courseId, row])).values()];
  const overrides = await prisma.gradingScheme.findMany({
    where: {
      OR: [{ scopeKey: { in: uniqueCourses.map((row) => scopeKey.yearCourse(yearId, row.courseId)) } }, { scopeKey: { in: uniqueCourses.map((row) => scopeKey.course(row.courseId)) } }],
    },
    include: { updatedBy: { select: { firstName: true, surname: true } } },
  });
  const overrideByCourse = new Map<string, (typeof overrides)[number]>();
  for (const row of overrides) {
    if (!row.courseId) continue;
    if (row.academicYearId === yearId || !overrideByCourse.has(row.courseId)) overrideByCourse.set(row.courseId, row);
  }

  const courseIds = uniqueCourses.map((row) => row.courseId);
  const [assignments, papers] = courseIds.length
    ? await Promise.all([
        prisma.assignment.findMany({ where: { courseId: { in: courseIds } }, select: { courseId: true, status: true, deadline: true } }),
        prisma.assessment.findMany({
          where: { courseId: { in: courseIds }, status: { not: "ARCHIVED" } },
          select: { courseId: true, kind: true, status: true, publishedAt: true, closesAt: true },
        }),
      ])
    : [[], []];

  const courses = uniqueCourses.map((row) => {
    const own = overrideByCourse.get(row.courseId) ?? null;
    const termOwn = row.term ? termById.get(row.term.id) ?? null : null;
    const chosen = own ?? termOwn ?? yearScheme ?? school;
    const source = own ? "COURSE" : termOwn ? "TERM" : yearScheme ? "YEAR" : "SCHOOL";
    const window = row.term?.startDate || row.term?.endDate ? { start: row.term.startDate, end: row.term.endDate } : null;
    const termAssignments = assignments.filter((item) => item.courseId === row.courseId && inWindow(item.deadline, window));
    const termPapers = papers.filter((item) => item.courseId === row.courseId && inWindow(item.closesAt, window));
    const publishedAssignments = termAssignments.filter((item) => item.status === "PUBLISHED" || item.status === "CLOSED").length;
    const draftAssignments = termAssignments.filter((item) => item.status === "DRAFT").length;
    const quizzes = termPapers.filter((item) => item.kind === "QUIZ");
    const exams = termPapers.filter((item) => item.kind === "EXAM");
    const parts = [
      { component: "ASSIGNMENTS" as const, weight: chosen.assignmentsWeight, published: publishedAssignments, drafts: draftAssignments },
      {
        component: "QUIZZES" as const,
        weight: chosen.quizzesWeight,
        published: quizzes.filter((item) => item.publishedAt && item.status === "APPROVED").length,
        drafts: quizzes.filter((item) => item.status !== "APPROVED").length,
      },
      {
        component: "EXAMS" as const,
        weight: chosen.examsWeight,
        published: exams.filter((item) => item.publishedAt && item.status === "APPROVED").length,
        drafts: exams.filter((item) => item.status !== "APPROVED").length,
      },
    ].map((part) => ({ ...part, satisfied: part.weight === 0 || part.published > 0 }));
    return {
      course: row.course,
      term: row.term ? { id: row.term.id, name: row.term.name, semester: row.term.semester } : null,
      applied: {
        source,
        assignmentsWeight: chosen.assignmentsWeight,
        quizzesWeight: chosen.quizzesWeight,
        examsWeight: chosen.examsWeight,
        passMark: chosen.passMark,
      },
      override: own
        ? {
            assignmentsWeight: own.assignmentsWeight,
            quizzesWeight: own.quizzesWeight,
            examsWeight: own.examsWeight,
            passMark: own.passMark,
            notes: own.notes,
            updatedAt: own.updatedAt,
            updatedBy: own.updatedBy ? `${own.updatedBy.firstName} ${own.updatedBy.surname}` : null,
          }
        : null,
      coverage: {
        satisfied: parts.every((part) => part.satisfied),
        missing: parts.filter((part) => !part.satisfied).map((part) => part.component),
        parts,
      },
    };
  });

  return {
    school,
    year: {
      id: year.id,
      name: year.name,
      isActive: year.isActive,
      schemeSaved: Boolean(yearScheme),
      scheme: yearScheme
        ? {
            assignmentsWeight: yearScheme.assignmentsWeight,
            quizzesWeight: yearScheme.quizzesWeight,
            examsWeight: yearScheme.examsWeight,
            passMark: yearScheme.passMark,
            notes: yearScheme.notes,
            bands: yearScheme.bands ?? school.bands,
            updatedAt: yearScheme.updatedAt,
          }
        : {
            assignmentsWeight: school.assignmentsWeight,
            quizzesWeight: school.quizzesWeight,
            examsWeight: school.examsWeight,
            passMark: school.passMark,
            notes: school.notes,
            bands: school.bands,
            updatedAt: null,
          },
      terms: year.terms.map((term) => {
        const own = termById.get(term.id);
        return {
          ...term,
          schemeSaved: Boolean(own),
          scheme: own
            ? {
                assignmentsWeight: own.assignmentsWeight,
                quizzesWeight: own.quizzesWeight,
                examsWeight: own.examsWeight,
                passMark: own.passMark,
                notes: own.notes,
                updatedAt: own.updatedAt,
              }
            : null,
        };
      }),
    },
    courses,
  };
}

/** Years, the selected year's scheme, and every course placed in that year. */
const settings: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof settingsQuery>;
  const years = await prisma.academicYear.findMany({
    select: { id: true, name: true, isActive: true, startDate: true, endDate: true },
    orderBy: { startDate: "desc" },
  });
  const savedYears = await prisma.gradingScheme.findMany({
    where: { scopeKey: { in: years.map((year) => scopeKey.year(year.id)) } },
    select: { academicYearId: true },
  });
  const saved = new Set(savedYears.map((row) => row.academicYearId));
  const selectedId = query.yearId ?? years.find((year) => year.isActive)?.id ?? years[0]?.id ?? null;
  const school = await schoolScheme();

  if (!selectedId) {
    const courses = await prisma.course.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, code: true, title: true, program: { select: { id: true, code: true, name: true } } },
      orderBy: { code: "asc" },
    });
    sendSuccess(res, {
      school,
      years: [],
      year: null,
      courses: courses.map((course) => ({ course, term: null, override: null, coverage: null })),
    });
    return;
  }

  const detail = await yearSettings(selectedId);
  sendSuccess(res, {
    ...detail,
    years: years.map((year) => ({ ...year, schemeSaved: saved.has(year.id) })),
  });
};

const saveSchool: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof schoolSchema>;
  const sorted = [...body.bands].map((row) => ({ ...row, grade: row.grade.toUpperCase() })).sort((a, b) => b.min - a.min);
  await upsertScheme(scopeKey.school(), { ...body, bands: sorted, updatedById: req.user!.id });
  void recordAudit({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    action: "grading.school",
    resource: "grading",
    resourceId: "school",
    summary: `Set the fallback grading split to ${splitText(body)}`,
    outcome: "SUCCESS",
  });
  sendSuccess(res, await schoolScheme());
};

const saveYear: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof yearSchema>;
  const year = await requireYear(params.yearId);
  const school = await schoolScheme();
  const sorted = body.bands ? [...body.bands].map((row) => ({ ...row, grade: row.grade.toUpperCase() })).sort((a, b) => b.min - a.min) : school.bands;
  await upsertScheme(scopeKey.year(year.id), { ...body, academicYearId: year.id, bands: sorted, updatedById: req.user!.id });
  void recordAudit({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    action: "grading.year",
    resource: "grading",
    resourceId: year.id,
    summary: `Set the ${year.name} grading scheme to ${splitText(body)}`,
    outcome: "SUCCESS",
  });
  notifyLater(
    { roles: ["LECTURER", "HEAD_OF_HOSOM"], except: [req.user!.id] },
    {
      title: `${year.name} grading scheme saved`,
      message: `Course marks in ${year.name} now count ${splitText(body)} (unless a semester or course has its own split). Pass mark ${body.passMark}%.`,
      entityType: "grading",
      href: "/portal/lecturer/marks",
    },
  );
  sendSuccess(res, await yearSettings(year.id));
};

const saveTerm: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof termSchema>;
  const { year, term } = await requireTerm(params.yearId, params.termId);
  await upsertScheme(scopeKey.term(term.id), { ...body, academicYearId: year.id, termId: term.id, updatedById: req.user!.id });
  void recordAudit({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    action: "grading.term",
    resource: "grading",
    resourceId: term.id,
    summary: `Set the ${term.name} grading split to ${splitText(body)}`,
    outcome: "SUCCESS",
  });
  notifyLater(
    { roles: ["LECTURER"], except: [req.user!.id] },
    {
      title: `${term.semester} grading updated`,
      message: `${term.name} now counts ${splitText(body)}.`,
      entityType: "grading",
      entityId: term.id,
      href: "/portal/lecturer/marks",
    },
  );
  sendSuccess(res, await yearSettings(year.id));
};

const resetTerm: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof termParams>;
  await requireTerm(params.yearId, params.termId);
  await prisma.gradingScheme.deleteMany({ where: { scopeKey: scopeKey.term(params.termId) } });
  sendSuccess(res, await yearSettings(params.yearId));
};

const saveCourse: RequestHandler = async (req, res) => {
  const { params, body, query } = res.locals.validated as z.infer<typeof courseSchema>;
  const course = await prisma.course.findUnique({ where: { id: params.courseId }, select: { id: true, code: true, title: true } });
  if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
  const placement = await schemeFor(course.id, { academicYearId: query.yearId });
  const yearId = query.yearId ?? placement.academicYearId;
  const key = yearId ? scopeKey.yearCourse(yearId, course.id) : scopeKey.course(course.id);
  await upsertScheme(key, { ...body, academicYearId: yearId, courseId: course.id, updatedById: req.user!.id });
  void recordAudit({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    action: "grading.course",
    resource: "grading",
    resourceId: course.id,
    summary: `Set ${course.code} grading split to ${splitText(body)}`,
    outcome: "SUCCESS",
  });
  const message = `${course.code} ${course.title} now counts ${splitText(body)}.`;
  notifyLater(
    { courseStudents: [course.id], except: [req.user!.id] },
    { title: `${course.code} grading updated`, message, entityType: "grading", entityId: course.id, href: "/portal/student/results" },
  );
  notifyLater(
    { courseLecturers: [course.id], except: [req.user!.id] },
    { title: `${course.code} grading updated`, message, entityType: "grading", entityId: course.id, href: "/portal/lecturer/marks" },
  );
  sendSuccess(res, await schemeFor(course.id, { academicYearId: yearId }));
};

const resetCourse: RequestHandler = async (req, res) => {
  const { params, query } = res.locals.validated as z.infer<typeof courseParams>;
  const placement = await schemeFor(params.courseId, { academicYearId: query.yearId, termId: query.termId });
  const yearId = query.yearId ?? placement.academicYearId;
  await prisma.gradingScheme.deleteMany({
    where: { scopeKey: { in: [yearId ? scopeKey.yearCourse(yearId, params.courseId) : scopeKey.course(params.courseId), scopeKey.course(params.courseId)] } },
  });
  sendSuccess(res, await schemeFor(params.courseId, { academicYearId: yearId, termId: query.termId }));
};

const gradebook: RequestHandler = async (req, res) => {
  const { params, query } = res.locals.validated as z.infer<typeof courseParams>;
  await assertCourseTeachingAccess(req.user!.id, req.user!.role, params.courseId, ["HEAD_OF_HOSOM", "DIRECTOR", "ADMINISTRATION", "SECRETARIAT"]);
  sendSuccess(res, await courseGrades(params.courseId, { termId: query.termId, academicYearId: query.yearId }));
};

const coverage: RequestHandler = async (req, res) => {
  const { params, query } = res.locals.validated as z.infer<typeof courseParams>;
  await assertCourseTeachingAccess(req.user!.id, req.user!.role, params.courseId, ["HEAD_OF_HOSOM", "DIRECTOR", "ADMINISTRATION", "SECRETARIAT", "HEAD_OF_PROGRAMS", "SYSTEM_ADMIN"]);
  sendSuccess(res, await coverageFor(params.courseId, { termId: query.termId, academicYearId: query.yearId }));
};

/** The signed-in student's mark in each course they are (or were) enrolled in. */
const mine: RequestHandler = async (req, res) => {
  const student = await requireStudentForUser(req.user!.id);
  const enrolments = await prisma.enrollment.findMany({
    where: { studentId: student.id, status: { in: ["ACTIVE", "COMPLETED"] } },
    select: {
      courseId: true,
      status: true,
      academicPeriodId: true,
      academicPeriod: { select: { id: true, name: true, startDate: true, academicYearId: true } },
    },
    orderBy: { enrolledAt: "desc" },
  });
  const seen = new Set<string>();
  const courses = [];
  for (const row of enrolments) {
    const key = `${row.courseId}:${row.academicPeriodId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const result = await courseGrades(row.courseId, {
      studentIds: [student.id],
      asStudent: true,
      termId: row.academicPeriodId,
      academicYearId: row.academicPeriod?.academicYearId,
    });
    const own = result.rows[0];
    if (!own) continue;
    courses.push({
      course: result.course,
      period: row.academicPeriod,
      enrolment: row.status,
      scheme: result.scheme,
      coverage: result.coverage,
      columns: result.columns,
      ...own,
      student: undefined,
    });
  }
  const school = await schoolScheme();
  sendSuccess(res, { courses, bands: courses[0]?.scheme.bands ?? school.bands });
};

const scheme: RequestHandler = async (_req, res) => {
  const { params, query } = res.locals.validated as z.infer<typeof courseParams>;
  sendSuccess(res, await schemeFor(params.courseId, { termId: query.termId, academicYearId: query.yearId }));
};

export const gradingRouter = Router();
gradingRouter.use(authenticate);
gradingRouter.get("/mine", authorize("STUDENT"), mine);
gradingRouter.get("/settings", authorize(...VIEWERS), validate(settingsQuery), settings);
gradingRouter.put("/settings/school", authorize(...EDITORS), validate(schoolSchema), saveSchool);
gradingRouter.put("/years/:yearId", authorize(...EDITORS), validate(yearSchema), saveYear);
gradingRouter.put("/years/:yearId/terms/:termId", authorize(...EDITORS), validate(termSchema), saveTerm);
gradingRouter.delete("/years/:yearId/terms/:termId", authorize(...EDITORS), validate(termParams), resetTerm);
gradingRouter.get("/years/:yearId", authorize(...VIEWERS), validate(yearParams), async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof yearParams>;
  sendSuccess(res, await yearSettings(params.yearId));
});
gradingRouter.put("/courses/:courseId", authorize(...EDITORS), validate(courseSchema), saveCourse);
gradingRouter.delete("/courses/:courseId", authorize(...EDITORS), validate(courseParams), resetCourse);
gradingRouter.get("/courses/:courseId/gradebook", authorize(...VIEWERS), validate(courseParams), gradebook);
gradingRouter.get("/courses/:courseId/coverage", authorize(...VIEWERS), validate(courseParams), coverage);
gradingRouter.get("/courses/:courseId/scheme", authorize(...VIEWERS), validate(courseParams), scheme);
