import { notifyLater } from "../notifications/notification.service.js";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { Prisma, Role } from "../../generated/prisma/client.js";
import { courseInPeriodWhere, coursePlacementSelect, withCoursePeriods } from "../../utils/coursePeriods.js";
import type { z } from "zod";
import type { assignLecturerSchema, createCourseSchema, listCoursesSchema, updateCourseSchema } from "./course.validation.js";

const courseInclude = {
  program: true,
  academicPeriod: true,
  yearClasses: { select: coursePlacementSelect },
  lecturers: { include: { lecturer: { select: { id: true, firstName: true, surname: true, email: true } } } },
  _count: { select: { enrollments: true, materials: true, assignments: true } },
} as const;

/** Tells lecturers when they are given, or taken off, a course. */
export async function notifyCourseAssignment(lecturerIds: string[], courseIds: string[], assigned: boolean) {
  if (!courseIds.length || !lecturerIds.length) return;
  const courses = await prisma.course.findMany({ where: { id: { in: courseIds } }, select: { code: true, title: true } });
  const list = courses.map((course) => `${course.code} ${course.title}`).join(", ");
  notifyLater(
    { users: lecturerIds },
    assigned
      ? { title: courses.length === 1 ? "New course assigned" : "New courses assigned", message: `You have been assigned to teach ${list}.`, entityType: "course", href: "/portal/lecturer/my-courses" }
      : { title: "Course assignment removed", message: `You are no longer assigned to ${list}.`, entityType: "course", href: "/portal/lecturer/my-courses" },
  );
}

export const courseService = {
  async list(userId: string, role: Role, query: z.infer<typeof listCoursesSchema>["query"]) {
    const filters: Prisma.CourseWhereInput[] = [];
    if (query.programId) filters.push({ programId: query.programId });
    if (query.academicPeriodId) filters.push(courseInPeriodWhere(query.academicPeriodId));
    if (query.status) filters.push({ status: query.status });
    if (query.search) filters.push({ OR: [{ code: { contains: query.search } }, { title: { contains: query.search } }] });
    if (query.mine === "true" || role === "LECTURER") filters.push({ lecturers: { some: { lecturerId: userId } } });
    if (role === "STUDENT") {
      const student = await prisma.student.findUnique({ where: { userId }, select: { id: true } });
      if (!student) throw new AppError(404, "STUDENT_NOT_FOUND", "Student profile not found");
      filters.push({ enrollments: { some: { studentId: student.id, status: "ACTIVE" } } });
    }
    const where: Prisma.CourseWhereInput = filters.length ? { AND: filters } : {};
    const courses = await prisma.course.findMany({ where, include: courseInclude, orderBy: { code: "asc" } });
    return courses.map((course) => withCoursePeriods(course));
  },
  async getById(userId: string, role: Role, id: string) {
    const course = await prisma.course.findUnique({ where: { id }, include: courseInclude });
    if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
    if (role === "STUDENT") {
      const student = await prisma.student.findUnique({ where: { userId }, select: { id: true } });
      const enrollment = student ? await prisma.enrollment.findFirst({ where: { studentId: student.id, courseId: course.id }, orderBy: { enrolledAt: "desc" }, select: { status: true } }) : null;
      if (enrollment?.status !== "ACTIVE") throw new AppError(403, "NOT_ENROLLED", "You are not enrolled in this course");
    }
    if (role === "LECTURER" && !course.lecturers.some((assignment) => assignment.lecturerId === userId)) throw new AppError(403, "COURSE_ACCESS_DENIED", "You are not assigned to this course");
    return withCoursePeriods(course);
  },
  create(input: z.infer<typeof createCourseSchema>["body"]) { return prisma.course.create({ data: input }); },
  async update(id: string, input: z.infer<typeof updateCourseSchema>["body"]) {
    if (!(await prisma.course.findUnique({ where: { id }, select: { id: true } }))) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
    return prisma.course.update({ where: { id }, data: input });
  },
  async remove(id: string) {
    const course = await prisma.course.findUnique({
      where: { id },
      select: { id: true, _count: { select: { enrollments: true } } },
    });
    if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
    if (course._count.enrollments > 0) {
      throw new AppError(409, "COURSE_HAS_ENROLLMENTS", "Cannot delete a course that has student enrollments");
    }
    await prisma.course.delete({ where: { id } });
  },
  async assignLecturer(courseId: string, input: z.infer<typeof assignLecturerSchema>["body"]) {
    const [course, lecturer] = await Promise.all([
      prisma.course.findUnique({ where: { id: courseId }, select: { id: true } }),
      prisma.user.findUnique({ where: { id: input.lecturerId }, select: { id: true, role: true, isActive: true } }),
    ]);
    if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
    if (!lecturer || lecturer.role !== "LECTURER" || !lecturer.isActive) throw new AppError(400, "INVALID_LECTURER", "Select an active lecturer account");
    const existing = await prisma.courseLecturer.findUnique({ where: { courseId_lecturerId: { courseId, lecturerId: lecturer.id } }, select: { id: true } });
    const row = await prisma.courseLecturer.upsert({ where: { courseId_lecturerId: { courseId, lecturerId: lecturer.id } }, create: { courseId, lecturerId: lecturer.id, isPrimary: input.isPrimary ?? true }, update: { isPrimary: input.isPrimary ?? true } });
    if (!existing) void notifyCourseAssignment([lecturer.id], [courseId], true);
    return row;
  },
  async removeLecturer(courseId: string, lecturerId: string) {
    const result = await prisma.courseLecturer.deleteMany({ where: { courseId, lecturerId } });
    if (!result.count) throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "Lecturer assignment not found");
    void notifyCourseAssignment([lecturerId], [courseId], false);
  },
  async listEnrollments(userId: string, role: Role, courseId: string) {
    const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
    if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
    if (role === "LECTURER") {
      const assigned = await prisma.courseLecturer.findUnique({ where: { courseId_lecturerId: { courseId, lecturerId: userId } }, select: { id: true } });
      if (!assigned) throw new AppError(403, "COURSE_ACCESS_DENIED", "You are not assigned to this course");
    }
    return prisma.enrollment.findMany({ where: { courseId }, include: { student: { include: { user: { select: { id: true, firstName: true, surname: true, email: true, phone: true } } } } }, orderBy: { enrolledAt: "desc" } });
  },
};
