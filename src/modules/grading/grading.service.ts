import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { SubmissionStatus } from "../../generated/prisma/client.js";
import { resultsVisible } from "../assessments/assessment.service.js";

/**
 * Course marks. A course mark is out of 100 and made of three parts whose weights add up to 100:
 * assignments, quizzes and exams. Within a part every item counts equally (each scored as a percentage).
 * The school sets a default split; a course may override it. Letter grades come from the school's grade bands.
 */

export type Component = "ASSIGNMENTS" | "QUIZZES" | "EXAMS";
export const COMPONENTS: Component[] = ["ASSIGNMENTS", "QUIZZES", "EXAMS"];
export type Band = { grade: string; min: number; label: string };

export const DEFAULT_SCHEME = { assignmentsWeight: 30, quizzesWeight: 10, examsWeight: 60, passMark: 50 };
export const DEFAULT_BANDS: Band[] = [
  { grade: "A", min: 80, label: "Distinction" },
  { grade: "B", min: 70, label: "Very good" },
  { grade: "C", min: 60, label: "Good" },
  { grade: "D", min: 50, label: "Pass" },
  { grade: "F", min: 0, label: "Fail" },
];

/** Marks students may see (and that count towards the course mark). */
const MARKED: SubmissionStatus[] = ["MARKED", "READY_FOR_REVIEW", "SUBMITTED_FOR_REVIEW", "APPROVED", "PUBLISHED"];
const round1 = (value: number) => Math.round(value * 10) / 10;
const pct = (score: number, max: number) => (max > 0 ? (score / max) * 100 : 0);

export type ItemState = "MARKED" | "MISSING" | "PENDING" | "UPCOMING";
export type ItemResult = { id: string; title: string; percent: number | null; score: number | null; max: number; state: ItemState; final: boolean };

export async function schoolScheme() {
  const row = await prisma.gradingScheme.findFirst({ where: { courseId: null } });
  const bands = Array.isArray(row?.bands) && (row!.bands as unknown[]).length ? (row!.bands as Band[]) : DEFAULT_BANDS;
  return {
    id: row?.id ?? null,
    assignmentsWeight: row?.assignmentsWeight ?? DEFAULT_SCHEME.assignmentsWeight,
    quizzesWeight: row?.quizzesWeight ?? DEFAULT_SCHEME.quizzesWeight,
    examsWeight: row?.examsWeight ?? DEFAULT_SCHEME.examsWeight,
    passMark: row?.passMark ?? DEFAULT_SCHEME.passMark,
    bands: [...bands].sort((a, b) => b.min - a.min),
    notes: row?.notes ?? null,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedById ?? null,
  };
}

/** The split that applies to a course: its own override, or the school default. */
export async function schemeFor(courseId: string) {
  const [school, own] = await Promise.all([schoolScheme(), prisma.gradingScheme.findUnique({ where: { courseId } })]);
  return {
    source: own ? ("COURSE" as const) : ("SCHOOL" as const),
    assignmentsWeight: own?.assignmentsWeight ?? school.assignmentsWeight,
    quizzesWeight: own?.quizzesWeight ?? school.quizzesWeight,
    examsWeight: own?.examsWeight ?? school.examsWeight,
    passMark: own?.passMark ?? school.passMark,
    notes: own?.notes ?? null,
    bands: school.bands,
    updatedAt: own?.updatedAt ?? school.updatedAt,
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

/**
 * Every enrolled student's course mark (or only `studentIds`).
 * `asStudent` applies what students may see: unreleased quiz/exam results count as pending.
 */
export async function courseGrades(courseId: string, options: { studentIds?: string[]; asStudent?: boolean } = {}) {
  const now = new Date();
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true, code: true, title: true, credits: true } });
  if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
  const scheme = await schemeFor(courseId);

  const enrolments = await prisma.enrollment.findMany({
    where: { courseId, status: { in: ["ACTIVE", "COMPLETED"] }, ...(options.studentIds ? { studentId: { in: options.studentIds } } : {}) },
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

  const columns = {
    ASSIGNMENTS: assignments.map((row) => ({ id: row.id, title: row.title, max: row.totalMarks, due: row.deadline })),
    QUIZZES: papers.filter((row) => row.kind === "QUIZ").map((row) => ({ id: row.id, title: row.title, max: row.totalMarks, due: row.closesAt })),
    EXAMS: papers.filter((row) => row.kind === "EXAM").map((row) => ({ id: row.id, title: row.title, max: row.totalMarks, due: row.closesAt })),
  };

  const rows = students.map((student) => {
    const items: Record<Component, ItemResult[]> = { ASSIGNMENTS: [], QUIZZES: [], EXAMS: [] };

    for (const assignment of assignments) {
      const submission = assignment.submissions.find((row) => row.studentId === student.id);
      let state: ItemState;
      let score: number | null = null;
      if (submission && submission.mark !== null && MARKED.includes(submission.status)) {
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

    for (const paper of papers) {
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
