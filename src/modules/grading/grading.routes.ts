import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { assertCourseTeachingAccess, requireStudentForUser } from "../../utils/courseAccess.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { notifyLater } from "../notifications/notification.service.js";
import { courseGrades, schemeFor, schoolScheme } from "./grading.service.js";

/**
 * Grading settings and course marks.
 * The Head of Programs sets how assignments, quizzes and exams make up 100% (school default, per-course overrides)
 * and the letter-grade bands. Lecturers see their courses' gradebooks; students see their own course marks.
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
const courseSchema = z.object({ params: z.object({ courseId: uuid }), body: weights });
const courseParams = z.object({ params: z.object({ courseId: uuid }) });

/** The school default, plus every active course with its own override (if any). */
const settings: RequestHandler = async (_req, res) => {
  const [school, courses, overrides] = await Promise.all([
    schoolScheme(),
    prisma.course.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, code: true, title: true, program: { select: { id: true, code: true, name: true } } },
      orderBy: { code: "asc" },
    }),
    prisma.gradingScheme.findMany({
      where: { courseId: { not: null } },
      include: { updatedBy: { select: { firstName: true, surname: true } } },
    }),
  ]);
  const byCourse = new Map(overrides.map((row) => [row.courseId!, row]));
  sendSuccess(res, {
    school,
    courses: courses.map((course) => {
      const own = byCourse.get(course.id);
      return {
        course,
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
      };
    }),
  });
};

const saveSchool: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof schoolSchema>;
  const sorted = [...body.bands].map((row) => ({ ...row, grade: row.grade.toUpperCase() })).sort((a, b) => b.min - a.min);
  const data = {
    assignmentsWeight: body.assignmentsWeight,
    quizzesWeight: body.quizzesWeight,
    examsWeight: body.examsWeight,
    passMark: body.passMark,
    notes: body.notes,
    bands: sorted,
    updatedById: req.user!.id,
  };
  const existing = await prisma.gradingScheme.findFirst({ where: { courseId: null }, select: { id: true } });
  if (existing) await prisma.gradingScheme.update({ where: { id: existing.id }, data });
  else await prisma.gradingScheme.create({ data: { ...data, courseId: null } });
  void recordAudit({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    action: "grading.school",
    resource: "grading",
    resourceId: existing?.id ?? "school",
    summary: `Set the school grading split to assignments ${body.assignmentsWeight}%, quizzes ${body.quizzesWeight}%, exams ${body.examsWeight}%`,
    outcome: "SUCCESS",
  });
  notifyLater(
    { roles: ["LECTURER", "HEAD_OF_HOSOM"], except: [req.user!.id] },
    {
      title: "Grading settings updated",
      message: `Course marks now count assignments ${body.assignmentsWeight}%, quizzes ${body.quizzesWeight}% and exams ${body.examsWeight}% (unless a course has its own split). Pass mark ${body.passMark}%.`,
      entityType: "grading",
      href: "/portal/lecturer/marks",
    },
  );
  sendSuccess(res, await schoolScheme());
};

const saveCourse: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof courseSchema>;
  const course = await prisma.course.findUnique({ where: { id: params.courseId }, select: { id: true, code: true, title: true } });
  if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
  const data = { ...body, updatedById: req.user!.id };
  await prisma.gradingScheme.upsert({ where: { courseId: course.id }, create: { ...data, courseId: course.id }, update: data });
  void recordAudit({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    action: "grading.course",
    resource: "grading",
    resourceId: course.id,
    summary: `Set ${course.code} grading split to assignments ${body.assignmentsWeight}%, quizzes ${body.quizzesWeight}%, exams ${body.examsWeight}%`,
    outcome: "SUCCESS",
  });
  const message = `${course.code} ${course.title} now counts assignments ${body.assignmentsWeight}%, quizzes ${body.quizzesWeight}% and exams ${body.examsWeight}%.`;
  notifyLater(
    { courseStudents: [course.id], except: [req.user!.id] },
    { title: `${course.code} grading updated`, message, entityType: "grading", entityId: course.id, href: "/portal/student/results" },
  );
  notifyLater(
    { courseLecturers: [course.id], except: [req.user!.id] },
    { title: `${course.code} grading updated`, message, entityType: "grading", entityId: course.id, href: "/portal/lecturer/marks" },
  );
  sendSuccess(res, await schemeFor(course.id));
};

const resetCourse: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof courseParams>;
  await prisma.gradingScheme.deleteMany({ where: { courseId: params.courseId } });
  sendSuccess(res, await schemeFor(params.courseId));
};

const gradebook: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof courseParams>;
  await assertCourseTeachingAccess(req.user!.id, req.user!.role, params.courseId, ["HEAD_OF_HOSOM", "DIRECTOR", "ADMINISTRATION", "SECRETARIAT"]);
  sendSuccess(res, await courseGrades(params.courseId));
};

/** The signed-in student's mark in each course they are (or were) enrolled in. */
const mine: RequestHandler = async (req, res) => {
  const student = await requireStudentForUser(req.user!.id);
  const enrolments = await prisma.enrollment.findMany({
    where: { studentId: student.id, status: { in: ["ACTIVE", "COMPLETED"] } },
    select: {
      courseId: true,
      status: true,
      academicPeriod: { select: { id: true, name: true, startDate: true } },
    },
    orderBy: { enrolledAt: "desc" },
  });
  const seen = new Set<string>();
  const courses = [];
  for (const row of enrolments) {
    if (seen.has(row.courseId)) continue;
    seen.add(row.courseId);
    const result = await courseGrades(row.courseId, { studentIds: [student.id], asStudent: true });
    const own = result.rows[0];
    if (!own) continue;
    courses.push({ course: result.course, period: row.academicPeriod, enrolment: row.status, scheme: result.scheme, columns: result.columns, ...own, student: undefined });
  }
  const school = await schoolScheme();
  sendSuccess(res, { courses, bands: school.bands });
};

export const gradingRouter = Router();
gradingRouter.use(authenticate);
gradingRouter.get("/mine", authorize("STUDENT"), mine);
gradingRouter.get("/settings", authorize(...VIEWERS), settings);
gradingRouter.put("/settings/school", authorize(...EDITORS), validate(schoolSchema), saveSchool);
gradingRouter.put("/courses/:courseId", authorize(...EDITORS), validate(courseSchema), saveCourse);
gradingRouter.delete("/courses/:courseId", authorize(...EDITORS), validate(courseParams), resetCourse);
gradingRouter.get("/courses/:courseId/gradebook", authorize(...VIEWERS), validate(courseParams), gradebook);
gradingRouter.get("/courses/:courseId/scheme", authorize(...VIEWERS), validate(courseParams), async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof courseParams>;
  sendSuccess(res, await schemeFor(params.courseId));
});
