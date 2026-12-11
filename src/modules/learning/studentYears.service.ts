import { prisma } from "../../config/database.js";
import { requireStudentForUser } from "../../utils/courseAccess.js";

/**
 * A student's academic record, year by year: the current year and every previous one,
 * with the courses taken in each term and how the student did in them.
 */

type Range = { startDate: Date | null; endDate: Date | null };

function within(value: Date, range: Range) {
  return (!range.startDate || value >= range.startDate) && (!range.endDate || value <= new Date(range.endDate.getTime() + 86_400_000));
}

function average(values: number[]) {
  return values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null;
}

export async function studentAcademicYears(userId: string) {
  const student = await requireStudentForUser(userId);
  const enrollments = await prisma.enrollment.findMany({
    where: { studentId: student.id },
    include: {
      academicPeriod: {
        select: {
          id: true,
          name: true,
          academicYear: true,
          semester: true,
          startDate: true,
          endDate: true,
          isCurrent: true,
          year: { select: { id: true, name: true, startDate: true, endDate: true, isActive: true, startedAt: true, closedAt: true } },
        },
      },
      programEnrollment: { select: { program: { select: { id: true, code: true, name: true } } } },
      course: {
        select: {
          id: true,
          code: true,
          title: true,
          credits: true,
          program: { select: { id: true, code: true, name: true } },
          lecturers: { select: { isPrimary: true, lecturer: { select: { id: true, firstName: true, surname: true } } } },
        },
      },
    },
    orderBy: { enrolledAt: "asc" },
  });

  const courseIds = [...new Set(enrollments.map((row) => row.courseId))];
  const [marks, attendance] = await Promise.all([
    prisma.assignmentSubmission.findMany({
      where: { studentId: student.id, status: "PUBLISHED", mark: { not: null }, assignment: { courseId: { in: courseIds } } },
      select: { mark: true, assignment: { select: { courseId: true, totalMarks: true, deadline: true } } },
    }),
    prisma.liveClassAttendance.findMany({
      where: { studentId: student.id, liveClass: { courseId: { in: courseIds } } },
      select: { status: true, liveClass: { select: { courseId: true, academicPeriodId: true, startsAt: true } } },
    }),
  ]);

  const now = new Date();
  type YearGroup = {
    key: string;
    id: string | null;
    name: string;
    startDate: Date | null;
    endDate: Date | null;
    status: "CURRENT" | "COMPLETED" | "UPCOMING";
    terms: Map<string, { id: string | null; name: string; label: string; startDate: Date | null; endDate: Date | null; isCurrent: boolean; courses: unknown[] }>;
    stats: { courses: number; completed: number; dropped: number; credits: number; creditsCompleted: number; marks: number[]; attended: number; sessions: number };
  };
  const years = new Map<string, YearGroup>();

  for (const row of enrollments) {
    const period = row.academicPeriod;
    const year = period?.year ?? null;
    const key = year?.id ?? (period ? `legacy:${period.academicYear}` : "unscheduled");
    if (!years.has(key)) {
      years.set(key, {
        key,
        id: year?.id ?? null,
        name: year?.name ?? period?.academicYear ?? "Not linked to a year",
        startDate: year?.startDate ?? null,
        endDate: year?.endDate ?? null,
        status: "COMPLETED",
        terms: new Map(),
        stats: { courses: 0, completed: 0, dropped: 0, credits: 0, creditsCompleted: 0, marks: [], attended: 0, sessions: 0 },
      });
    }
    const group = years.get(key)!;
    if (!year && period) {
      // Older periods carry no year record: take the year's span from its periods.
      if (period.startDate && (!group.startDate || period.startDate < group.startDate)) group.startDate = period.startDate;
      if (period.endDate && (!group.endDate || period.endDate > group.endDate)) group.endDate = period.endDate;
    }

    const termKey = period?.id ?? "none";
    if (!group.terms.has(termKey)) {
      group.terms.set(termKey, {
        id: period?.id ?? null,
        name: period?.name ?? "No term",
        label: period?.semester ?? "No term",
        startDate: period?.startDate ?? null,
        endDate: period?.endDate ?? null,
        isCurrent: period?.isCurrent ?? false,
        courses: [],
      });
    }

    const range: Range = { startDate: period?.startDate ?? null, endDate: period?.endDate ?? null };
    const courseMarks = marks
      .filter((item) => item.assignment.courseId === row.courseId && within(item.assignment.deadline, range))
      .map((item) => ((item.mark ?? 0) / Math.max(1, item.assignment.totalMarks)) * 100);
    const sessions = attendance.filter(
      (item) =>
        item.liveClass.courseId === row.courseId &&
        item.status !== "EXCUSED" &&
        (item.liveClass.academicPeriodId ? item.liveClass.academicPeriodId === period?.id : within(item.liveClass.startsAt, range)),
    );
    const attended = sessions.filter((item) => item.status === "PRESENT" || item.status === "LATE").length;
    const averageMark = average(courseMarks);

    group.terms.get(termKey)!.courses.push({
      enrollmentId: row.id,
      status: row.status,
      enrolledAt: row.enrolledAt,
      completedAt: row.completedAt,
      course: row.course,
      program: row.programEnrollment?.program ?? row.course.program,
      averageMark,
      publishedMarks: courseMarks.length,
      attendance: sessions.length ? { attended, sessions: sessions.length, rate: Math.round((attended / sessions.length) * 100) } : null,
    });

    group.stats.courses += 1;
    group.stats.credits += row.course.credits;
    if (row.status === "COMPLETED") {
      group.stats.completed += 1;
      group.stats.creditsCompleted += row.course.credits;
    }
    if (row.status === "DROPPED") group.stats.dropped += 1;
    if (averageMark !== null) group.stats.marks.push(averageMark);
    group.stats.attended += attended;
    group.stats.sessions += sessions.length;
    if (row.status === "ACTIVE" && (year?.isActive || period?.isCurrent)) group.status = "CURRENT";
  }

  const result = [...years.values()].map((group) => {
    if (group.status !== "CURRENT" && group.startDate && group.startDate > now) group.status = "UPCOMING";
    else if (group.status !== "CURRENT") {
      const stillActive = [...group.terms.values()].some((term) => (term.courses as { status: string }[]).some((course) => course.status === "ACTIVE"));
      const yearOver = group.endDate ? group.endDate < now : false;
      if (stillActive && !yearOver) group.status = "CURRENT";
    }
    const { marks: markList, ...stats } = group.stats;
    return {
      id: group.id,
      key: group.key,
      name: group.name,
      startDate: group.startDate,
      endDate: group.endDate,
      status: group.status,
      terms: [...group.terms.values()].sort((a, b) => (a.startDate?.getTime() ?? 0) - (b.startDate?.getTime() ?? 0)),
      summary: {
        ...stats,
        averageMark: average(markList),
        attendanceRate: stats.sessions ? Math.round((stats.attended / stats.sessions) * 100) : null,
      },
    };
  });

  // Newest first; on the same start date, a real academic year comes before an older period-only record.
  result.sort(
    (a, b) =>
      (b.startDate?.getTime() ?? 0) - (a.startDate?.getTime() ?? 0) ||
      Number(b.status === "CURRENT") - Number(a.status === "CURRENT") ||
      Number(Boolean(b.id)) - Number(Boolean(a.id)),
  );
  return result;
}
