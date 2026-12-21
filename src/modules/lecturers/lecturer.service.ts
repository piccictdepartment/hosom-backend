import { notifyCourseAssignment } from "../courses/course.service.js";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { Prisma, SubmissionStatus } from "../../generated/prisma/client.js";
import { coursePlacementSelect, withCoursePeriods } from "../../utils/coursePeriods.js";
import { livePhase } from "../live-classes/liveClass.service.js";
import type { z } from "zod";
import type { myStudentsSchema, mySubmissionsSchema, listLecturersSchema } from "./lecturer.validation.js";

const lecturerSelect = {
  id: true,
  firstName: true,
  middleName: true,
  surname: true,
  email: true,
  phone: true,
  isActive: true,
  loggedInAt: true,
  createdAt: true,
  taughtCourses: {
    orderBy: { assignedAt: "asc" },
    select: {
      id: true,
      isPrimary: true,
      assignedAt: true,
      course: {
        select: {
          id: true,
          code: true,
          title: true,
          credits: true,
          status: true,
          program: { select: { id: true, code: true, name: true } },
          academicPeriodId: true,
          academicPeriod: { select: { id: true, name: true, academicYear: true, semester: true, isCurrent: true } },
          yearClasses: { select: coursePlacementSelect },
          _count: { select: { enrollments: { where: { status: "ACTIVE" } }, materials: true, assignments: true } },
        },
      },
    },
  },
} satisfies Prisma.UserSelect;

const PENDING_MARKING: SubmissionStatus[] = ["SUBMITTED", "AWAITING_MARKING", "CHANGES_REQUESTED"];

async function taughtCourseIds(lecturerId: string) {
  const rows = await prisma.courseLecturer.findMany({ where: { lecturerId }, select: { courseId: true } });
  return rows.map((row) => row.courseId);
}

function presentLecturer<T extends { taughtCourses: { course: Parameters<typeof withCoursePeriods>[0] & { credits: number; _count: { enrollments: number } } }[] }>(lecturer: T) {
  const taughtCourses = lecturer.taughtCourses.map((row) => ({ ...row, course: withCoursePeriods(row.course) }));
  return {
    ...lecturer,
    taughtCourses,
    load: {
      courses: taughtCourses.length,
      credits: taughtCourses.reduce((sum, row) => sum + row.course.credits, 0),
      students: taughtCourses.reduce((sum, row) => sum + row.course._count.enrollments, 0),
    },
  };
}

export const lecturerService = {
  async list(query: z.infer<typeof listLecturersSchema>["query"]) {
    const lecturers = await prisma.user.findMany({
      where: {
        role: "LECTURER",
        ...(query.active ? { isActive: query.active === "true" } : {}),
        ...(query.search
          ? {
              OR: [
                { firstName: { contains: query.search } },
                { surname: { contains: query.search } },
                { email: { contains: query.search } },
              ],
            }
          : {}),
      },
      select: lecturerSelect,
      orderBy: [{ surname: "asc" }, { firstName: "asc" }],
    });
    return lecturers.map((lecturer) => presentLecturer(lecturer));
  },

  async getById(id: string) {
    const lecturer = await prisma.user.findFirst({ where: { id, role: "LECTURER" }, select: lecturerSelect });
    if (!lecturer) throw new AppError(404, "LECTURER_NOT_FOUND", "Lecturer not found");
    return presentLecturer(lecturer);
  },

  /** Replaces the full set of course offerings assigned to a lecturer. */
  async setCourses(id: string, courseIds: string[], primaryCourseIds?: string[]) {
    const lecturer = await prisma.user.findFirst({ where: { id, role: "LECTURER" }, select: { id: true, isActive: true } });
    if (!lecturer) throw new AppError(404, "LECTURER_NOT_FOUND", "Lecturer not found");
    const unique = [...new Set(courseIds)];
    if (unique.length && !lecturer.isActive) {
      throw new AppError(400, "INVALID_LECTURER", "Courses can only be assigned to an active lecturer");
    }
    const found = await prisma.course.findMany({ where: { id: { in: unique } }, select: { id: true } });
    if (found.length !== unique.length) throw new AppError(400, "COURSE_NOT_FOUND", "One or more courses were not found");

    const primary = new Set(primaryCourseIds ?? unique);
    const before = new Set((await prisma.courseLecturer.findMany({ where: { lecturerId: id }, select: { courseId: true } })).map((row) => row.courseId));
    await prisma.$transaction([
      prisma.courseLecturer.deleteMany({ where: { lecturerId: id, courseId: { notIn: unique } } }),
      ...unique.map((courseId) =>
        prisma.courseLecturer.upsert({
          where: { courseId_lecturerId: { courseId, lecturerId: id } },
          create: { courseId, lecturerId: id, isPrimary: primary.has(courseId) },
          update: { isPrimary: primary.has(courseId) },
        }),
      ),
    ]);
    const added = unique.filter((courseId) => !before.has(courseId));
    const removed = [...before].filter((courseId) => !unique.includes(courseId));
    void notifyCourseAssignment([id], added, true);
    void notifyCourseAssignment([id], removed, false);
    return this.getById(id);
  },

  async dashboard(userId: string) {
    const courseIds = await taughtCourseIds(userId);
    const now = new Date();
    const inCourses = { courseId: { in: courseIds } };

    const [courses, students, materials, assignments, pendingMarking, classes, recentSubmissions] = await Promise.all([
      prisma.course.findMany({
        where: { id: { in: courseIds } },
        select: {
          id: true,
          code: true,
          title: true,
          academicPeriod: { select: { name: true, isCurrent: true } },
          _count: { select: { enrollments: { where: { status: "ACTIVE" } } } },
        },
        orderBy: { code: "asc" },
      }),
      prisma.enrollment.findMany({ where: { ...inCourses, status: "ACTIVE" }, distinct: ["studentId"], select: { studentId: true } }),
      prisma.learningMaterial.groupBy({ by: ["status"], where: inCourses, _count: { _all: true } }),
      prisma.assignment.groupBy({ by: ["status"], where: inCourses, _count: { _all: true } }),
      prisma.assignmentSubmission.count({ where: { assignment: inCourses, status: { in: PENDING_MARKING } } }),
      prisma.liveClass.findMany({
        where: { ...inCourses, status: "SCHEDULED", startsAt: { gte: new Date(now.getTime() - 6 * 60 * 60 * 1000) } },
        include: { course: { select: { code: true, title: true } } },
        orderBy: { startsAt: "asc" },
        take: 10,
      }),
      prisma.assignmentSubmission.findMany({
        where: { assignment: inCourses, status: { not: "DRAFT" } },
        orderBy: { submittedAt: "desc" },
        take: 6,
        select: {
          id: true,
          status: true,
          submittedAt: true,
          isLate: true,
          assignment: { select: { id: true, title: true, course: { select: { code: true } } } },
          student: { select: { studentNumber: true, user: { select: { firstName: true, surname: true } } } },
        },
      }),
    ]);

    const countBy = (rows: { status: string; _count: { _all: number } }[], status: string) =>
      rows.find((row) => row.status === status)?._count._all ?? 0;
    const upcoming = classes
      .map((row) => ({ ...row, phase: livePhase(row, now) }))
      .filter((row) => row.phase === "LIVE" || row.phase === "UPCOMING")
      .slice(0, 5);

    return {
      totals: {
        courses: courses.length,
        students: students.length,
        publishedMaterials: countBy(materials, "PUBLISHED"),
        draftMaterials: countBy(materials, "DRAFT"),
        openAssignments: countBy(assignments, "PUBLISHED"),
        draftAssignments: countBy(assignments, "DRAFT"),
        pendingMarking,
        upcomingClasses: upcoming.length,
      },
      courses,
      upcomingClasses: upcoming,
      recentSubmissions,
    };
  },

  /** Combined roster of students across the lecturer's courses, with engagement indicators. */
  async myStudents(userId: string, query: z.infer<typeof myStudentsSchema>["query"]) {
    const courseIds = await taughtCourseIds(userId);
    if (query.courseId && !courseIds.includes(query.courseId)) {
      throw new AppError(403, "COURSE_ACCESS_DENIED", "You are not assigned to this course");
    }
    const scope = query.courseId ? [query.courseId] : courseIds;

    const enrollments = await prisma.enrollment.findMany({
      where: {
        courseId: { in: scope },
        ...(query.search
          ? {
              student: {
                OR: [
                  { studentNumber: { contains: query.search } },
                  { user: { firstName: { contains: query.search } } },
                  { user: { surname: { contains: query.search } } },
                  { user: { email: { contains: query.search } } },
                ],
              },
            }
          : {}),
      },
      include: {
        course: { select: { id: true, code: true, title: true } },
        academicPeriod: { select: { id: true, name: true, academicYear: true } },
        student: {
          select: {
            id: true,
            studentNumber: true,
            program: true,
            intake: true,
            status: true,
            modeOfLearning: true,
            user: { select: { firstName: true, middleName: true, surname: true, email: true, phone: true } },
          },
        },
      },
      orderBy: { enrolledAt: "desc" },
    });

    const studentIds = [...new Set(enrollments.map((row) => row.studentId))];
    const [attendance, classesHeld, submissions] = await Promise.all([
      prisma.liveClassAttendance.groupBy({
        by: ["studentId", "status"],
        where: { studentId: { in: studentIds }, liveClass: { courseId: { in: scope } } },
        _count: { _all: true },
      }),
      prisma.liveClass.groupBy({
        by: ["courseId"],
        where: { courseId: { in: scope }, status: { in: ["SCHEDULED", "COMPLETED"] }, startsAt: { lte: new Date() } },
        _count: { _all: true },
      }),
      prisma.assignmentSubmission.findMany({
        where: { studentId: { in: studentIds }, assignment: { courseId: { in: scope } }, status: { not: "DRAFT" } },
        select: { studentId: true, mark: true, assignment: { select: { totalMarks: true } } },
      }),
    ]);

    const roster = new Map<
      string,
      {
        student: (typeof enrollments)[number]["student"];
        courses: { id: string; code: string; title: string; status: string; academicPeriod: string | null; enrolledAt: Date }[];
      }
    >();
    enrollments.forEach((row) => {
      const entry = roster.get(row.studentId) ?? { student: row.student, courses: [] };
      entry.courses.push({
        id: row.course.id,
        code: row.course.code,
        title: row.course.title,
        status: row.status,
        academicPeriod: row.academicPeriod?.name ?? null,
        enrolledAt: row.enrolledAt,
      });
      roster.set(row.studentId, entry);
    });

    return [...roster.values()]
      .map(({ student, courses }) => {
        const attended = attendance
          .filter((row) => row.studentId === student.id && (row.status === "PRESENT" || row.status === "LATE"))
          .reduce((sum, row) => sum + row._count._all, 0);
        const held = courses.reduce(
          (sum, course) => sum + (classesHeld.find((row) => row.courseId === course.id)?._count._all ?? 0),
          0,
        );
        const mine = submissions.filter((row) => row.studentId === student.id);
        const marked = mine.filter((row) => row.mark !== null);
        const average = marked.length
          ? Math.round((marked.reduce((sum, row) => sum + (row.mark! / row.assignment.totalMarks) * 100, 0) / marked.length) * 10) / 10
          : null;
        return {
          student,
          courses,
          activeCourses: courses.filter((course) => course.status === "ACTIVE").length,
          attendanceRate: held ? Math.min(100, Math.round((attended / held) * 100)) : null,
          classesHeld: held,
          classesAttended: attended,
          submissions: mine.length,
          averageMark: average,
        };
      })
      .sort((a, b) => a.student.user.surname.localeCompare(b.student.user.surname));
  },

  /** Marking inbox: every non-draft submission across the lecturer's courses. */
  async mySubmissions(userId: string, query: z.infer<typeof mySubmissionsSchema>["query"]) {
    const courseIds = await taughtCourseIds(userId);
    if (query.courseId && !courseIds.includes(query.courseId)) {
      throw new AppError(403, "COURSE_ACCESS_DENIED", "You are not assigned to this course");
    }
    return prisma.assignmentSubmission.findMany({
      where: {
        status: query.status ?? { not: "DRAFT" },
        ...(query.assignmentId ? { assignmentId: query.assignmentId } : {}),
        assignment: { courseId: query.courseId ?? { in: courseIds } },
      },
      orderBy: { submittedAt: "desc" },
      take: 1000,
      include: {
        assignment: {
          select: {
            id: true,
            title: true,
            totalMarks: true,
            deadline: true,
            submissionFormat: true,
            course: { select: { id: true, code: true, title: true } },
          },
        },
        student: {
          select: { id: true, studentNumber: true, program: true, user: { select: { firstName: true, surname: true, email: true } } },
        },
        gradedBy: { select: { id: true, firstName: true, surname: true } },
      },
    });
  },
};
