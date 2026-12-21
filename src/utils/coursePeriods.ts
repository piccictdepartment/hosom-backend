import { prisma } from "../config/database.js";
import type { Prisma } from "../generated/prisma/client.js";

export const periodSummarySelect = {
  id: true,
  name: true,
  academicYear: true,
  semester: true,
  isCurrent: true,
} as const;

export type PeriodSummary = {
  id: string;
  name: string;
  academicYear: string;
  semester: string;
  isCurrent: boolean;
};

export const coursePlacementSelect = {
  id: true,
  termId: true,
  term: { select: periodSummarySelect },
} as const;

type PlacedCourse = {
  academicPeriodId?: string | null;
  academicPeriod?: PeriodSummary | null;
  yearClasses?: { termId: string; term: PeriodSummary }[];
};

/** A course belongs to a semester when it is placed there, or when a legacy course is stamped with that period. */
export function courseInPeriodWhere(periodId: string): Prisma.CourseWhereInput {
  return {
    OR: [
      { yearClasses: { some: { termId: periodId } } },
      {
        AND: [
          { yearClasses: { none: {} } },
          {
            OR: [{ academicPeriodId: periodId }, { enrollments: { some: { academicPeriodId: periodId } } }],
          },
        ],
      },
    ],
  };
}

export function periodsForCourse(course: PlacedCourse): PeriodSummary[] {
  const placed = course.yearClasses ?? [];
  if (placed.length) {
    return [...new Map(placed.map((row) => [row.term.id, row.term])).values()];
  }
  return course.academicPeriod ? [course.academicPeriod] : [];
}

export function withCoursePeriods<T extends PlacedCourse>(course: T) {
  const periods = periodsForCourse(course);
  return {
    ...course,
    periods,
    academicPeriod: course.academicPeriod ?? periods[0] ?? null,
  };
}

/** Picks the period a course record should keep: current open term, otherwise the latest open term. */
export function chooseCourseTerm(
  classes: { termId: string; isCurrent: boolean; startDate: Date | null; closed: boolean }[],
): string | null {
  if (!classes.length) return null;
  const open = classes.filter((row) => !row.closed);
  const pool = open.length ? open : classes;
  const current = pool.find((row) => row.isCurrent);
  if (current) return current.termId;
  return [...pool].sort((a, b) => (b.startDate?.getTime() ?? 0) - (a.startDate?.getTime() ?? 0))[0]!.termId;
}

/**
 * Writes each placed course onto a semester. Empty course periods are included;
 * a SQL inequality against the term id would skip those rows.
 */
export async function stampCourseAcademicPeriods(courseIds: string[]) {
  const unique = [...new Set(courseIds)];
  if (!unique.length) return;

  const classes = await prisma.academicYearClass.findMany({
    where: { courseId: { in: unique } },
    select: {
      courseId: true,
      termId: true,
      term: { select: { isCurrent: true, startDate: true } },
      academicYear: { select: { closedAt: true } },
    },
  });
  const byCourse = new Map<string, typeof classes>();
  for (const row of classes) byCourse.set(row.courseId, [...(byCourse.get(row.courseId) ?? []), row]);

  for (const courseId of unique) {
    const chosen = chooseCourseTerm(
      (byCourse.get(courseId) ?? []).map((row) => ({
        termId: row.termId,
        isCurrent: row.term.isCurrent,
        startDate: row.term.startDate,
        closed: Boolean(row.academicYear.closedAt),
      })),
    );
    if (!chosen) {
      await prisma.course.updateMany({
        where: { id: courseId, academicPeriodId: { not: null } },
        data: { academicPeriodId: null },
      });
      continue;
    }
    await prisma.course.updateMany({
      where: { id: courseId, OR: [{ academicPeriodId: null }, { academicPeriodId: { not: chosen } }] },
      data: { academicPeriodId: chosen },
    });
  }
}

function sameIntake(a: string | null | undefined, b: string | null | undefined) {
  const clean = (value: string | null | undefined) => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return Boolean(clean(a)) && clean(a) === clean(b);
}

type PlacementForEnrolment = {
  courseId: string;
  yearOfStudy: number | null;
  term: PeriodSummary & { startDate: Date | null };
  yearIntake: { name: string } | null;
  academicYear: { closedAt: Date | null };
};

/** A class placed in an intake is for that intake; older classes fall back to year of study. */
export function classTakesStudent(
  row: { yearIntake: { name: string } | null; yearOfStudy: number | null },
  student: { intake: string | null; yearOfStudy: number | null },
) {
  if (row.yearIntake) return sameIntake(row.yearIntake.name, student.intake);
  if (row.yearOfStudy === null) return true;
  return (student.yearOfStudy ?? 1) === row.yearOfStudy;
}

/**
 * Picks the semester for an enrolment that has no period yet.
 * Matching classes win; an already enrolled student still gets the course placement
 * when their intake is missing or does not line up.
 */
export function periodForEnrollment(
  classes: PlacementForEnrolment[],
  student: { intake: string | null; yearOfStudy: number | null },
  stamped: PeriodSummary | null,
): PeriodSummary | null {
  const matching = classes.filter((item) => classTakesStudent(item, student));
  const pool = matching.length ? matching : classes;
  const chosenId = chooseCourseTerm(
    pool.map((item) => ({
      termId: item.term.id,
      isCurrent: item.term.isCurrent,
      startDate: item.term.startDate,
      closed: Boolean(item.academicYear.closedAt),
    })),
  );
  const chosen = pool.find((item) => item.term.id === chosenId)?.term ?? null;
  if (chosen) {
    return {
      id: chosen.id,
      name: chosen.name,
      academicYear: chosen.academicYear,
      semester: chosen.semester,
      isCurrent: chosen.isCurrent,
    };
  }
  return stamped;
}

/** Fills a missing enrolment semester from the class the student takes that course in. */
export async function resolveEnrollmentPeriods<
  T extends { courseId: string; academicPeriod: PeriodSummary | null },
>(enrollments: T[], student: { intake: string | null; yearOfStudy?: number | null }) {
  const missing = enrollments.filter((row) => !row.academicPeriod);
  if (!missing.length) return enrollments;

  const courseIds = [...new Set(missing.map((row) => row.courseId))];
  const [classes, courses] = await Promise.all([
    prisma.academicYearClass.findMany({
      where: { courseId: { in: courseIds } },
      select: {
        courseId: true,
        yearOfStudy: true,
        term: { select: { ...periodSummarySelect, startDate: true } },
        yearIntake: { select: { name: true } },
        academicYear: { select: { closedAt: true } },
      },
    }),
    prisma.course.findMany({
      where: { id: { in: courseIds } },
      select: { id: true, academicPeriod: { select: periodSummarySelect } },
    }),
  ]);
  const stamped = new Map(courses.map((row) => [row.id, row.academicPeriod]));
  const profile = { intake: student.intake, yearOfStudy: student.yearOfStudy ?? null };

  return enrollments.map((row) => {
    if (row.academicPeriod) return row;
    const period = periodForEnrollment(
      classes.filter((item) => item.courseId === row.courseId),
      profile,
      stamped.get(row.courseId) ?? null,
    );
    return period ? { ...row, academicPeriod: period } : row;
  });
}

export async function defaultPeriodForCourse(courseId: string) {
  const classes = await prisma.academicYearClass.findMany({
    where: { courseId },
    select: {
      termId: true,
      term: { select: { isCurrent: true, startDate: true } },
      academicYear: { select: { closedAt: true } },
    },
  });
  const placed = chooseCourseTerm(
    classes.map((row) => ({
      termId: row.termId,
      isCurrent: row.term.isCurrent,
      startDate: row.term.startDate,
      closed: Boolean(row.academicYear.closedAt),
    })),
  );
  if (placed) return placed;
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { academicPeriodId: true } });
  if (course?.academicPeriodId) return course.academicPeriodId;
  const current = await prisma.academicPeriod.findFirst({ where: { isCurrent: true }, select: { id: true } });
  return current?.id ?? null;
}
