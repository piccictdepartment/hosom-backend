import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { SubmissionStatus } from "../../generated/prisma/client.js";
import { chooseCourseTerm } from "../../utils/coursePeriods.js";
import { resultsVisible } from "../assessments/assessment.service.js";

/**
 * Course marks. A course mark is out of 100 and made of three parts whose weights add up to 100:
 * assignments, quizzes and exams. Within a part every item counts equally (each scored as a percentage).
 *
 * The Head of Programs creates a scheme for an academic year. A semester may use its own split, and a course
 * may override either. Lecturers then add the assignments, quizzes and exams that fill those parts.
 * Letter grades come from the year's grade bands (or the school default).
 */

export type Component = "ASSIGNMENTS" | "QUIZZES" | "EXAMS";
export const COMPONENTS: Component[] = ["ASSIGNMENTS", "QUIZZES", "EXAMS"];
export type Band = { grade: string; min: number; label: string };
export type SchemeSource = "COURSE" | "TERM" | "YEAR" | "SCHOOL";

export const DEFAULT_SCHEME = { assignmentsWeight: 30, quizzesWeight: 10, examsWeight: 60, passMark: 50 };
export const DEFAULT_BANDS: Band[] = [
  { grade: "A", min: 80, label: "Distinction" },
  { grade: "B", min: 70, label: "Very good" },
  { grade: "C", min: 60, label: "Good" },
  { grade: "D", min: 50, label: "Pass" },
  { grade: "F", min: 0, label: "Fail" },
];

export const scopeKey = {
  school: () => "school",
  year: (yearId: string) => `year:${yearId}`,
  term: (termId: string) => `term:${termId}`,
  course: (courseId: string) => `course:${courseId}`,
  yearCourse: (yearId: string, courseId: string) => `year:${yearId}:course:${courseId}`,
};

const DAY = 86_400_000;
/** Marks lecturers may see. Students only count published assignment marks. */
const MARKED: SubmissionStatus[] = ["MARKED", "READY_FOR_REVIEW", "SUBMITTED_FOR_REVIEW", "APPROVED", "PUBLISHED"];
const round1 = (value: number) => Math.round(value * 10) / 10;
const pct = (score: number, max: number) => (max > 0 ? (score / max) * 100 : 0);

export type ItemState = "MARKED" | "MISSING" | "PENDING" | "UPCOMING";
export type ItemResult = { id: string; title: string; percent: number | null; score: number | null; max: number; state: ItemState; final: boolean };

export type Weights = { assignmentsWeight: number; quizzesWeight: number; examsWeight: number; passMark: number };
export type SchemeRow = Weights & {
  id: string;
  notes: string | null;
  bands: Band[] | null;
  updatedAt: Date;
  updatedById: string | null;
};

type Window = { start: Date | null; end: Date | null };

export type Placement = {
  courseId: string;
  academicYearId: string | null;
  academicYearName: string | null;
  termId: string | null;
  termName: string | null;
  semester: string | null;
  start: Date | null;
  end: Date | null;
};

function bandsOf(value: unknown): Band[] | null {
  return Array.isArray(value) && value.length ? (value as Band[]) : null;
}

function sortBands(bands: Band[]) {
  return [...bands].sort((a, b) => b.min - a.min);
}

function presentScheme(row: {
  id: string;
  assignmentsWeight: number;
  quizzesWeight: number;
  examsWeight: number;
  passMark: number;
  bands: unknown;
  notes: string | null;
  updatedAt: Date;
  updatedById: string | null;
}): SchemeRow {
  return {
    id: row.id,
    assignmentsWeight: row.assignmentsWeight,
    quizzesWeight: row.quizzesWeight,
    examsWeight: row.examsWeight,
    passMark: row.passMark,
    bands: bandsOf(row.bands),
    notes: row.notes,
    updatedAt: row.updatedAt,
    updatedById: row.updatedById,
  };
}

export async function findScheme(key: string) {
  const row = await prisma.gradingScheme.findUnique({ where: { scopeKey: key } });
  return row ? presentScheme(row) : null;
}

export async function schoolScheme() {
  const row = await findScheme(scopeKey.school());
  const bands = row?.bands ?? DEFAULT_BANDS;
  return {
    id: row?.id ?? null,
    assignmentsWeight: row?.assignmentsWeight ?? DEFAULT_SCHEME.assignmentsWeight,
    quizzesWeight: row?.quizzesWeight ?? DEFAULT_SCHEME.quizzesWeight,
    examsWeight: row?.examsWeight ?? DEFAULT_SCHEME.examsWeight,
    passMark: row?.passMark ?? DEFAULT_SCHEME.passMark,
    bands: sortBands(bands),
    notes: row?.notes ?? null,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedById ?? null,
    saved: Boolean(row),
  };
}

export function inWindow(date: Date, window: Window | null) {
  if (!window) return true;
  if (window.start && date < window.start) return false;
  if (window.end && date.getTime() > window.end.getTime() + DAY) return false;
  return true;
}

/** Where a course sits this year: its current (or requested) semester, if it has been placed. */
export async function placementFor(courseId: string, termId?: string | null): Promise<Placement> {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: {
      id: true,
      academicPeriod: { select: { id: true, name: true, semester: true, startDate: true, endDate: true, academicYearId: true, academicYear: true, year: { select: { id: true, name: true } } } },
      yearClasses: {
        select: {
          termId: true,
          academicYearId: true,
          academicYear: { select: { id: true, name: true, isActive: true, closedAt: true } },
          term: { select: { id: true, name: true, semester: true, startDate: true, endDate: true, isCurrent: true } },
        },
      },
    },
  });
  if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");

  const classes = termId ? course.yearClasses.filter((row) => row.termId === termId) : course.yearClasses;
  const chosenId =
    termId ??
    chooseCourseTerm(
      classes.map((row) => ({
        termId: row.termId,
        isCurrent: row.term.isCurrent,
        startDate: row.term.startDate,
        closed: Boolean(row.academicYear.closedAt),
      })),
    );
  const chosen = classes.find((row) => row.termId === chosenId) ?? classes[0] ?? null;
  if (chosen) {
    return {
      courseId,
      academicYearId: chosen.academicYear.id,
      academicYearName: chosen.academicYear.name,
      termId: chosen.term.id,
      termName: chosen.term.name,
      semester: chosen.term.semester,
      start: chosen.term.startDate,
      end: chosen.term.endDate,
    };
  }

  if (termId) {
    const term = await prisma.academicPeriod.findUnique({
      where: { id: termId },
      select: { id: true, name: true, semester: true, startDate: true, endDate: true, academicYearId: true, academicYear: true, year: { select: { id: true, name: true } } },
    });
    if (!term) throw new AppError(404, "TERM_NOT_FOUND", "Semester not found");
    return {
      courseId,
      academicYearId: term.year?.id ?? term.academicYearId,
      academicYearName: term.year?.name ?? term.academicYear,
      termId: term.id,
      termName: term.name,
      semester: term.semester,
      start: term.startDate,
      end: term.endDate,
    };
  }

  const period = course.academicPeriod;
  return {
    courseId,
    academicYearId: period?.year?.id ?? period?.academicYearId ?? null,
    academicYearName: period?.year?.name ?? period?.academicYear ?? null,
    termId: period?.id ?? null,
    termName: period?.name ?? null,
    semester: period?.semester ?? null,
    start: period?.startDate ?? null,
    end: period?.endDate ?? null,
  };
}

export type SchemeContext = { courseId?: string | null; academicYearId?: string | null; termId?: string | null };

/**
 * The split that applies: course override for the year, then the semester, then the year,
 * then a legacy course override, then the school default.
 */
export async function schemeFor(courseId: string, context: { academicYearId?: string | null; termId?: string | null } = {}) {
  const placement = context.termId || context.academicYearId ? await placementFor(courseId, context.termId) : await placementFor(courseId);
  const academicYearId = context.academicYearId ?? placement.academicYearId;
  const termId = context.termId ?? placement.termId;
  const school = await schoolScheme();

  const keys = [
    academicYearId ? scopeKey.yearCourse(academicYearId, courseId) : null,
    termId ? scopeKey.term(termId) : null,
    academicYearId ? scopeKey.year(academicYearId) : null,
    scopeKey.course(courseId),
  ].filter((key): key is string => Boolean(key));

  const rows = await prisma.gradingScheme.findMany({ where: { scopeKey: { in: keys } } });
  const byKey = new Map(rows.map((row) => [row.scopeKey, presentScheme(row)]));
  const yearRow = academicYearId ? byKey.get(scopeKey.year(academicYearId)) ?? null : null;
  const courseRow = (academicYearId ? byKey.get(scopeKey.yearCourse(academicYearId, courseId)) : null) ?? byKey.get(scopeKey.course(courseId)) ?? null;
  const termRow = termId ? byKey.get(scopeKey.term(termId)) ?? null : null;
  const chosen = courseRow ?? termRow ?? yearRow;
  const source: SchemeSource = courseRow ? "COURSE" : termRow ? "TERM" : yearRow ? "YEAR" : "SCHOOL";
  const bands = sortBands(yearRow?.bands ?? school.bands);

  return {
    source,
    official: Boolean(yearRow || termRow || courseRow),
    academicYearId,
    academicYearName: placement.academicYearName,
    termId,
    termName: placement.termName,
    semester: placement.semester,
    assignmentsWeight: chosen?.assignmentsWeight ?? school.assignmentsWeight,
    quizzesWeight: chosen?.quizzesWeight ?? school.quizzesWeight,
    examsWeight: chosen?.examsWeight ?? school.examsWeight,
    passMark: chosen?.passMark ?? yearRow?.passMark ?? school.passMark,
    notes: chosen?.notes ?? yearRow?.notes ?? null,
    bands,
    updatedAt: chosen?.updatedAt ?? yearRow?.updatedAt ?? school.updatedAt,
    yearSchemeSaved: Boolean(yearRow),
  };
}
export type Scheme = Awaited<ReturnType<typeof schemeFor>>;

export function weightOf(scheme: Pick<Scheme, "assignmentsWeight" | "quizzesWeight" | "examsWeight">, component: Component) {
  return component === "ASSIGNMENTS" ? scheme.assignmentsWeight : component === "QUIZZES" ? scheme.quizzesWeight : scheme.examsWeight;
}

export function gradeOf(bands: Band[], value: number | null) {
  if (value === null) return null;
  return [...bands].sort((a, b) => b.min - a.min).find((band) => value >= band.min) ?? null;
}

export type CoveragePart = {
  component: Component;
  weight: number;
  required: boolean;
  set: number;
  published: number;
  drafts: number;
  satisfied: boolean;
  message: string;
};

/** What a lecturer still needs to add so the course can meet the scheme. */
export async function coverageFor(courseId: string, context: { academicYearId?: string | null; termId?: string | null } = {}) {
  const placement = await placementFor(courseId, context.termId);
  const scheme = await schemeFor(courseId, { academicYearId: context.academicYearId ?? placement.academicYearId, termId: context.termId ?? placement.termId });
  const window = { start: placement.start, end: placement.end };
  const [assignments, papers] = await Promise.all([
    prisma.assignment.findMany({
      where: { courseId },
      select: { id: true, title: true, status: true, deadline: true },
    }),
    prisma.assessment.findMany({
      where: { courseId },
      select: { id: true, title: true, kind: true, status: true, publishedAt: true, closesAt: true },
    }),
  ]);
  const inTermAssignments = assignments.filter((row) => inWindow(row.deadline, window.start || window.end ? window : null));
  const inTermPapers = papers.filter((row) => inWindow(row.closesAt, window.start || window.end ? window : null));

  const parts = COMPONENTS.map((component): CoveragePart => {
    const weight = weightOf(scheme, component);
    const required = weight > 0;
    let set = 0;
    let published = 0;
    let drafts = 0;
    if (component === "ASSIGNMENTS") {
      set = inTermAssignments.filter((row) => row.status !== "DRAFT").length;
      published = inTermAssignments.filter((row) => row.status === "PUBLISHED" || row.status === "CLOSED").length;
      drafts = inTermAssignments.filter((row) => row.status === "DRAFT").length;
    } else {
      const kind = component === "QUIZZES" ? "QUIZ" : "EXAM";
      const list = inTermPapers.filter((row) => row.kind === kind && row.status !== "ARCHIVED");
      set = list.length;
      published = list.filter((row) => row.publishedAt && (row.status === "APPROVED" || row.status === "ARCHIVED")).length;
      drafts = list.filter((row) => row.status === "DRAFT" || row.status === "CHANGES_REQUESTED" || row.status === "PENDING_APPROVAL").length;
    }
    const satisfied = !required || published > 0;
    const noun = component === "ASSIGNMENTS" ? "assignment" : component === "QUIZZES" ? "quiz" : "exam";
    const nouns = component === "ASSIGNMENTS" ? "assignments" : component === "QUIZZES" ? "quizzes" : "exams";
    let message: string;
    if (!required) message = `${nouns[0]!.toUpperCase()}${nouns.slice(1)} are not counted in this scheme.`;
    else if (published) message = `${published} ${published === 1 ? noun : nouns} published. Together they make up ${weight}% of the mark.`;
    else if (drafts) message = `${drafts} ${drafts === 1 ? noun : nouns} still in progress. Publish ${drafts === 1 ? "it" : "them"} so ${nouns} can count for ${weight}%.`;
    else message = `Add at least one ${noun}. All ${nouns} together count for ${weight}% of the final mark.`;
    return { component, weight, required, set, published, drafts, satisfied, message };
  });

  return {
    courseId,
    placement,
    scheme,
    parts,
    missing: parts.filter((part) => part.required && !part.satisfied).map((part) => part.component),
    satisfied: parts.every((part) => part.satisfied),
  };
}

/**
 * Every enrolled student's course mark (or only `studentIds`).
 * `asStudent` applies what students may see: unpublished assignment marks and unreleased quiz/exam results count as pending.
 */
export async function courseGrades(
  courseId: string,
  options: { studentIds?: string[]; asStudent?: boolean; termId?: string | null; academicYearId?: string | null } = {},
) {
  const now = new Date();
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true, code: true, title: true, credits: true } });
  if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
  const placement = await placementFor(courseId, options.termId);
  const scheme = await schemeFor(courseId, { academicYearId: options.academicYearId ?? placement.academicYearId, termId: options.termId ?? placement.termId });
  const window = placement.start || placement.end ? { start: placement.start, end: placement.end } : null;
  const coverage = await coverageFor(courseId, { academicYearId: placement.academicYearId, termId: placement.termId });

  const enrolments = await prisma.enrollment.findMany({
    where: {
      courseId,
      status: { in: ["ACTIVE", "COMPLETED"] },
      ...(placement.termId ? { academicPeriodId: placement.termId } : {}),
      ...(options.studentIds ? { studentId: { in: options.studentIds } } : {}),
    },
    select: { student: { select: { id: true, studentNumber: true, user: { select: { firstName: true, surname: true, email: true } } } } },
    distinct: ["studentId"],
  });
  const students = enrolments.map((row) => row.student);
  const ids = students.map((student) => student.id);

  const [assignments, papers] = await Promise.all([
    prisma.assignment.findMany({
      where: { courseId, status: { in: ["PUBLISHED", "CLOSED"] } },
      select: {
        id: true,
        title: true,
        totalMarks: true,
        deadline: true,
        submissions: { where: { studentId: { in: ids } }, select: { studentId: true, status: true, mark: true } },
      },
      orderBy: { deadline: "asc" },
    }),
    prisma.assessment.findMany({
      where: { courseId, publishedAt: { not: null }, status: { in: ["APPROVED", "ARCHIVED"] } },
      select: {
        id: true,
        title: true,
        kind: true,
        opensAt: true,
        closesAt: true,
        totalMarks: true,
        resultsRelease: true,
        resultsReleasedAt: true,
        attempts: { where: { studentId: { in: ids }, status: "SUBMITTED" }, select: { studentId: true, score: true, maxScore: true, needsMarking: true } },
      },
      orderBy: { opensAt: "asc" },
    }),
  ]);

  const termAssignments = assignments.filter((row) => inWindow(row.deadline, window));
  const termPapers = papers.filter((row) => inWindow(row.closesAt, window));

  const columns = {
    ASSIGNMENTS: termAssignments.map((row) => ({ id: row.id, title: row.title, max: row.totalMarks, due: row.deadline })),
    QUIZZES: termPapers.filter((row) => row.kind === "QUIZ").map((row) => ({ id: row.id, title: row.title, max: row.totalMarks, due: row.closesAt })),
    EXAMS: termPapers.filter((row) => row.kind === "EXAM").map((row) => ({ id: row.id, title: row.title, max: row.totalMarks, due: row.closesAt })),
  };

  const rows = students.map((student) => {
    const items: Record<Component, ItemResult[]> = { ASSIGNMENTS: [], QUIZZES: [], EXAMS: [] };

    for (const assignment of termAssignments) {
      const submission = assignment.submissions.find((row) => row.studentId === student.id);
      const visibleMark = options.asStudent ? submission?.status === "PUBLISHED" : Boolean(submission && MARKED.includes(submission.status));
      let state: ItemState;
      let score: number | null = null;
      if (submission && submission.mark !== null && visibleMark) {
        state = "MARKED";
        score = submission.mark;
      } else if (submission && submission.status !== "DRAFT") state = "PENDING";
      else state = assignment.deadline < now ? "MISSING" : "UPCOMING";
      items.ASSIGNMENTS.push({
        id: assignment.id,
        title: assignment.title,
        score,
        max: assignment.totalMarks,
        percent: state === "MARKED" ? round1(pct(score!, assignment.totalMarks)) : state === "MISSING" ? 0 : null,
        state,
        final: submission?.status === "PUBLISHED",
      });
    }

    for (const paper of termPapers) {
      const mine = paper.attempts.filter((row) => row.studentId === student.id);
      const scored = mine.filter((row) => !row.needsMarking);
      const best = scored.reduce<(typeof scored)[number] | null>((top, row) => (!top || pct(row.score ?? 0, row.maxScore) > pct(top.score ?? 0, top.maxScore) ? row : top), null);
      const released = !options.asStudent || resultsVisible(paper, now);
      let state: ItemState;
      if (best && released) state = "MARKED";
      else if (mine.length) state = "PENDING";
      else state = paper.closesAt < now ? "MISSING" : "UPCOMING";
      (paper.kind === "EXAM" ? items.EXAMS : items.QUIZZES).push({
        id: paper.id,
        title: paper.title,
        score: state === "MARKED" ? best!.score : null,
        max: best?.maxScore ?? paper.totalMarks,
        percent: state === "MARKED" ? round1(pct(best!.score ?? 0, best!.maxScore)) : state === "MISSING" ? 0 : null,
        state,
        final: Boolean(paper.resultsReleasedAt),
      });
    }

    const components = Object.fromEntries(
      COMPONENTS.map((component) => {
        const list = items[component];
        const counted = list.filter((item) => item.percent !== null);
        const average = counted.length ? round1(counted.reduce((sum, item) => sum + item.percent!, 0) / counted.length) : null;
        const weight = weightOf(scheme, component);
        return [
          component,
          {
            weight,
            average,
            contribution: average === null ? null : round1((average * weight) / 100),
            counted: counted.length,
            pending: list.filter((item) => item.state === "PENDING").length,
            upcoming: list.filter((item) => item.state === "UPCOMING").length,
            items: list,
          },
        ];
      }),
    ) as Record<Component, { weight: number; average: number | null; contribution: number | null; counted: number; pending: number; upcoming: number; items: ItemResult[] }>;

    const parts = COMPONENTS.map((component) => components[component]);
    const covered = parts.filter((part) => part.average !== null).reduce((sum, part) => sum + part.weight, 0);
    const earned = round1(parts.reduce((sum, part) => sum + (part.contribution ?? 0), 0));
    const complete = parts.every((part) => part.weight === 0 || (part.counted > 0 && part.pending === 0 && part.upcoming === 0));
    const running = covered > 0 ? round1((earned / covered) * 100) : null;
    const mark = complete ? earned : running;
    const band = gradeOf(scheme.bands, mark);
    return {
      student,
      components,
      /** Marks earned so far out of 100 (parts not yet assessed add nothing). */
      earned,
      /** Average across the parts assessed so far, scaled to 100. */
      running,
      complete,
      mark,
      grade: band?.grade ?? null,
      gradeLabel: band?.label ?? null,
      passed: mark === null ? null : mark >= scheme.passMark,
    };
  });
  rows.sort((a, b) => `${a.student.user.surname} ${a.student.user.firstName}`.localeCompare(`${b.student.user.surname} ${b.student.user.firstName}`));

  const marks = rows.flatMap((row) => (row.mark === null ? [] : [row.mark]));
  return {
    course,
    scheme,
    placement,
    coverage,
    columns,
    rows,
    summary: {
      students: rows.length,
      complete: rows.filter((row) => row.complete).length,
      average: marks.length ? round1(marks.reduce((a, b) => a + b, 0) / marks.length) : null,
      passRate: marks.length ? Math.round((rows.filter((row) => row.passed).length / marks.length) * 100) : null,
      distribution: scheme.bands.map((band) => ({ grade: band.grade, label: band.label, count: rows.filter((row) => row.grade === band.grade).length })),
    },
  };
}

/** Weighted course mark from already-scored items (used by the student year record). */
export function weightedFromPercents(
  scheme: Pick<Scheme, "assignmentsWeight" | "quizzesWeight" | "examsWeight" | "passMark" | "bands">,
  parts: { assignments: number[]; quizzes: number[]; exams: number[] },
) {
  const average = (values: number[]) => (values.length ? round1(values.reduce((sum, value) => sum + value, 0) / values.length) : null);
  const assignments = average(parts.assignments);
  const quizzes = average(parts.quizzes);
  const exams = average(parts.exams);
  const components = {
    ASSIGNMENTS: { average: assignments, weight: scheme.assignmentsWeight, count: parts.assignments.length },
    QUIZZES: { average: quizzes, weight: scheme.quizzesWeight, count: parts.quizzes.length },
    EXAMS: { average: exams, weight: scheme.examsWeight, count: parts.exams.length },
  };
  const list = COMPONENTS.map((component) => components[component]);
  const covered = list.filter((part) => part.average !== null).reduce((sum, part) => sum + part.weight, 0);
  const earned = round1(list.reduce((sum, part) => sum + (part.average === null ? 0 : (part.average * part.weight) / 100), 0));
  const complete = list.every((part) => part.weight === 0 || part.count > 0);
  const running = covered > 0 ? round1((earned / covered) * 100) : null;
  const percent = complete ? earned : running;
  const band = gradeOf(scheme.bands, percent);
  return {
    percent,
    earned,
    running,
    complete,
    grade: band?.grade ?? null,
    gradeLabel: band?.label ?? null,
    passed: percent === null ? null : percent >= scheme.passMark,
    assignments: assignments === null ? null : { percent: assignments, count: parts.assignments.length, weight: scheme.assignmentsWeight },
    quizzes: quizzes === null ? null : { percent: quizzes, count: parts.quizzes.length, weight: scheme.quizzesWeight },
    exams: exams === null ? null : { percent: exams, count: parts.exams.length, weight: scheme.examsWeight },
  };
}
