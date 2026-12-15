import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { feeService } from "../payments/fee.service.js";
import { notifyEnrolment } from "../../integrations/email/notifications.js";
import { notifyLater } from "../notifications/notification.service.js";
import type { EnrollmentStatus, Prisma, Role } from "../../generated/prisma/client.js";
import type { z } from "zod";
import type { createEnrollmentSchema, enrollPeriodSchema, listEnrollmentsSchema, updateEnrollmentSchema } from "./enrollment.validation.js";

export const enrollmentService = {
  async listMine(userId: string) {
    const student = await prisma.student.findUnique({ where: { userId }, select: { id: true } });
    if (!student) throw new AppError(404, "STUDENT_NOT_FOUND", "Student profile not found");
    return prisma.enrollment.findMany({
      where: { studentId: student.id },
      include: {
        course: {
          include: {
            program: true,
            academicPeriod: true,
            lecturers: { include: { lecturer: { select: { id: true, firstName: true, surname: true, email: true } } } },
          },
        },
        academicPeriod: true,
      },
      orderBy: { enrolledAt: "desc" },
    });
  },
  async list(userId: string, role: Role, query: z.infer<typeof listEnrollmentsSchema>["query"]) {
    const where: Prisma.EnrollmentWhereInput = { ...(query.courseId ? { courseId: query.courseId } : {}), ...(query.academicPeriodId ? { academicPeriodId: query.academicPeriodId } : {}), ...(query.status ? { status: query.status } : {}) };
    if (role === "STUDENT") {
      const student = await prisma.student.findUnique({ where: { userId }, select: { id: true } });
      if (!student) throw new AppError(404, "STUDENT_NOT_FOUND", "Student profile not found");
      where.studentId = student.id;
    } else if (role === "LECTURER") {
      const teaching = await prisma.courseLecturer.findMany({ where: { lecturerId: userId }, select: { courseId: true } });
      const assignedIds = teaching.map((item) => item.courseId);
      if (query.courseId && !assignedIds.includes(query.courseId)) throw new AppError(403, "COURSE_ACCESS_DENIED", "You are not assigned to this course");
      where.courseId = query.courseId ? query.courseId : { in: assignedIds };
      if (query.studentId) where.studentId = query.studentId;
    } else if (["SYSTEM_ADMIN", "ADMINISTRATION", "SECRETARIAT", "HEAD_OF_PROGRAMS", "DIRECTOR"].includes(role)) {
      if (query.studentId) where.studentId = query.studentId;
    } else {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to view enrolments");
    }
    return prisma.enrollment.findMany({ where, include: { student: { include: { user: { select: { id: true, firstName: true, surname: true, email: true } } } }, course: true, academicPeriod: true }, orderBy: { enrolledAt: "desc" } });
  },
  async create(input: z.infer<typeof createEnrollmentSchema>["body"]) {
    const [student, course, period] = await Promise.all([
      prisma.student.findUnique({ where: { id: input.studentId }, select: { id: true, status: true } }),
      prisma.course.findUnique({ where: { id: input.courseId }, select: { id: true, status: true } }),
      prisma.academicPeriod.findUnique({ where: { id: input.academicPeriodId }, select: { id: true } }),
    ]);
    if (!student || student.status !== "ACTIVE") throw new AppError(400, "STUDENT_NOT_ACTIVE", "Only an active student can be enrolled");
    if (!course || course.status !== "ACTIVE") throw new AppError(400, "COURSE_NOT_ACTIVE", "Only an active course can accept enrolments");
    if (!period) throw new AppError(404, "ACADEMIC_PERIOD_NOT_FOUND", "Academic period not found");
    const existing = await prisma.enrollment.findFirst({ where: { studentId: input.studentId, courseId: input.courseId, academicPeriodId: input.academicPeriodId } });
    if (existing) throw new AppError(409, "ALREADY_ENROLLED", "This student already has an enrolment record for the course in this academic period");
    const enrollment = await prisma.enrollment.create({ data: input, include: { student: { include: { user: { select: { firstName: true, surname: true, email: true } } } }, course: true, academicPeriod: true } });
    notifyEnrolment({ studentId: input.studentId, academicPeriodId: input.academicPeriodId });
    notifyLater(
      { users: [enrollment.student.userId] },
      { title: "Enrolled in a course", message: `You are now enrolled in ${enrollment.course.code} ${enrollment.course.title}${enrollment.academicPeriod ? ` for ${enrollment.academicPeriod.name}` : ""}.`, entityType: "enrollment", entityId: enrollment.id, href: "/portal/student/my-courses" },
    );
    notifyLater(
      { courseLecturers: [enrollment.courseId] },
      { title: "New student in your course", message: `${enrollment.student.user.firstName} ${enrollment.student.user.surname} enrolled in ${enrollment.course.code} ${enrollment.course.title}.`, entityType: "enrollment", entityId: enrollment.id, href: "/portal/lecturer/enrolled-students" },
    );
    return enrollment;
  },
  async enrollInPeriod(input: z.infer<typeof enrollPeriodSchema>["body"]) {
    const uniqueCourseIds = [...new Set(input.courseIds)];
    const [student, program, period, courses] = await Promise.all([
      prisma.student.findUnique({ where: { id: input.studentId }, select: { id: true, status: true } }),
      prisma.program.findUnique({ where: { id: input.programId }, select: { id: true, isActive: true } }),
      prisma.academicPeriod.findUnique({ where: { id: input.academicPeriodId }, select: { id: true } }),
      prisma.course.findMany({ where: { id: { in: uniqueCourseIds }, status: "ACTIVE" }, select: { id: true } }),
    ]);
    if (!student || student.status !== "ACTIVE") throw new AppError(400, "STUDENT_NOT_ACTIVE", "Only an active student can be enrolled");
    if (!program || !program.isActive) throw new AppError(400, "PROGRAM_NOT_ACTIVE", "Only an active program can accept enrolments");
    if (!period) throw new AppError(404, "ACADEMIC_PERIOD_NOT_FOUND", "Academic period not found");
    if (courses.length !== uniqueCourseIds.length) throw new AppError(400, "COURSE_NOT_ACTIVE", "One or more courses were not found or are not active");

    const result = await prisma.$transaction(async (tx) => {
      const programEnrollment = await tx.programEnrollment.upsert({
        where: {
          studentId_programId_academicPeriodId: {
            studentId: input.studentId,
            programId: input.programId,
            academicPeriodId: input.academicPeriodId,
          },
        },
        update: { ...(input.status ? { status: input.status } : {}) },
        create: {
          studentId: input.studentId,
          programId: input.programId,
          academicPeriodId: input.academicPeriodId,
          status: input.status ?? "ACTIVE",
        },
      });

      await feeService.assignFeesForProgramEnrollment(tx, {
        studentId: input.studentId,
        programId: input.programId,
        academicPeriodId: input.academicPeriodId,
      });

      const existing = await tx.enrollment.findMany({
        where: { studentId: input.studentId, academicPeriodId: input.academicPeriodId, courseId: { in: uniqueCourseIds } },
        select: { courseId: true },
      });
      const existingCourseIds = new Set(existing.map((e) => e.courseId));
      const toCreate = uniqueCourseIds.filter((id) => !existingCourseIds.has(id));

      if (toCreate.length > 0) {
        await tx.enrollment.createMany({
          data: toCreate.map((courseId) => ({
            studentId: input.studentId,
            courseId,
            academicPeriodId: input.academicPeriodId,
            programEnrollmentId: programEnrollment.id,
          })),
        });
      }

      return tx.programEnrollment.findUniqueOrThrow({
        where: { id: programEnrollment.id },
        include: {
          student: { include: { user: { select: { firstName: true, surname: true, email: true } } } },
          program: true,
          academicPeriod: true,
          courseEnrollments: { include: { course: true } },
        },
      });
    });

    // Only confirm active enrolments; status changes such as withdrawal are not announced here.
    if (result.status === "ACTIVE") {
      const added = result.courseEnrollments.filter((row) => uniqueCourseIds.includes(row.courseId));
      notifyLater(
        { users: [result.student.userId] },
        {
          title: "Enrolment confirmed",
          message: `You are enrolled in ${result.program.name} for ${result.academicPeriod.name}${added.length ? ` with ${added.length} course${added.length === 1 ? "" : "s"}: ${added.map((row) => row.course.code).join(", ")}` : ""}.`,
          entityType: "program-enrollment",
          entityId: result.id,
          href: "/portal/student/my-courses",
        },
      );
      notifyLater(
        { courseLecturers: uniqueCourseIds },
        { title: "New student in your course", message: `${result.student.user.firstName} ${result.student.user.surname} was enrolled for ${result.academicPeriod.name}.`, entityType: "program-enrollment", entityId: result.id, href: "/portal/lecturer/enrolled-students" },
      );
      notifyEnrolment({
        studentId: input.studentId,
        academicPeriodId: input.academicPeriodId,
        programId: input.programId,
      });
    }

    return result;
  },
  async update(id: string, status: EnrollmentStatus) {
    if (!(await prisma.enrollment.findUnique({ where: { id }, select: { id: true } }))) throw new AppError(404, "ENROLLMENT_NOT_FOUND", "Enrolment not found");
    const updated = await prisma.enrollment.update({ where: { id }, data: { status, completedAt: status === "COMPLETED" ? new Date() : null }, include: { student: true, course: true } });
    const label: Partial<Record<EnrollmentStatus, string>> = { COMPLETED: "marked as completed", DROPPED: "dropped", INACTIVE: "suspended", ACTIVE: "reactivated" };
    if (label[status]) {
      notifyLater(
        { users: [updated.student.userId] },
        { title: "Course enrolment updated", message: `Your enrolment in ${updated.course.code} ${updated.course.title} was ${label[status]}.`, entityType: "enrollment", entityId: id, href: "/portal/student/my-courses" },
      );
    }
    return updated;
  },
};
