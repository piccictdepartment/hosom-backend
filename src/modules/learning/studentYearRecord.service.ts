import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { requireStudentForUser } from "../../utils/courseAccess.js";
import { resultsVisible } from "../assessments/assessment.service.js";
import { schemeFor, weightedFromPercents, type Scheme } from "../grading/grading.service.js";

/**
 * Everything a student did in one academic year, term by term and course by course:
 * results, assignments, quizzes and exams, learning materials and live classes.
 *
 * Courses are reused from year to year, so coursework is matched to a term by its date
 * (assignment deadline, paper closing date, class date). Work the student actually handed in
 * always counts; work dated before the student joined the course is left out.
 */

/** Fallback bands if a year has no saved scheme yet. Official bands come from the grading scheme. */
export const GRADE_BANDS = [
  { min: 80, grade: "A", label: "Distinction" },
  { min: 70, grade: "B", label: "Very good" },
  { min: 60, grade: "C", label: "Good" },
  { min: 50, grade: "D", label: "Pass" },
  { min: 0, grade: "F", label: "Fail" },
] as const;
export const PASS_MARK = 50;

const DAY = 86_400_000;
const round1 = (value: number) => Math.round(value * 10) / 10;
const pct = (score: number, max: number) => (max > 0 ? round1((score / max) * 100) : 0);

function band(percent: number | null, bands: readonly { min: number; grade: string; label: string }[] = GRADE_BANDS) {
  if (percent === null) return null;
  return [...bands].sort((a, b) => b.min - a.min).find((item) => percent >= item.min) ?? bands[bands.length - 1];
}

/** A piece of coursework; `counts` items add `earned` out of `max` to the course result. */
type Scored = { counts: boolean; earned: number; max: number; state: string; [key: string]: unknown };

type Window = { enrollmentId: string; start: Date | null; end: Date | null; enrolledAt: Date };

/** The enrolment (term) of a course that an item dated `date` belongs to. */
function owner(windows: Window[], date: Date) {
  // When terms overlap, the most recent enrolment owns the work.
  const inside = windows.filter(
    (item) => (!item.start || date >= item.start) && (!item.end || date.getTime() <= item.end.getTime() + DAY),
  );
  if (inside.length) return inside[inside.length - 1]!;
  // Between or after terms: the latest term that had started; before every term: the first one.
  const started = windows.filter((item) => item.start && item.start <= date);
  return (started[started.length - 1] ?? windows[0])!;
}

function yearKeyOf(period: { academicYear: string; year: { id: string } | null } | null) {
  return period?.year?.id ?? (period ? `legacy:${period.academicYear}` : "unscheduled");
}

export async function studentYearRecord(userId: string, key: string) {
  const student = await requireStudentForUser(userId);
  const now = new Date();

  const all = await prisma.enrollment.findMany({
    where: { studentId: student.id },
    select: {
      id: true,
      courseId: true,
      status: true,
      enrolledAt: true,
      completedAt: true,
      academicPeriod: {
        select: {
          id: true,
          name: true,
          academicYear: true,
          semester: true,
          startDate: true,
          endDate: true,
          isCurrent: true,
          year: { select: { id: true, name: true, startDate: true, endDate: true } },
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
          lecturers: { select: { isPrimary: true, lecturer: { select: { firstName: true, surname: true } } } },
        },
      },
    },
  });

  const selected = all.filter((row) => yearKeyOf(row.academicPeriod) === key);
  if (!selected.length) throw new AppError(404, "YEAR_NOT_FOUND", "You have no courses in this academic year");

  const courseIds = [...new Set(selected.map((row) => row.courseId))];
  // Every term in which the student took each course, oldest first, to share coursework between them.
  const windows = new Map<string, Window[]>();
  for (const row of all.filter((item) => courseIds.includes(item.courseId))) {
    const list = windows.get(row.courseId) ?? [];
    list.push({
      enrollmentId: row.id,
      start: row.academicPeriod?.startDate ?? null,
      end: row.academicPeriod?.endDate ?? null,
      enrolledAt: row.enrolledAt,
    });
    windows.set(row.courseId, list);
  }
  for (const list of windows.values()) {
    list.sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0) || a.enrolledAt.getTime() - b.enrolledAt.getTime());
  }
  const joinedAt = new Map(all.map((row) => [row.id, row.academicPeriod?.startDate ?? row.enrolledAt]));
  const schemes = new Map<string, Scheme>();
  await Promise.all(
    selected.map(async (row) => {
      schemes.set(
        row.id,
        await schemeFor(row.courseId, { termId: row.academicPeriod?.id, academicYearId: row.academicPeriod?.year?.id ?? null }),
      );
    }),
  );
  const yearScheme = selected[0] ? schemes.get(selected[0].id) : null;
  const yearBands = yearScheme?.bands ?? [...GRADE_BANDS];
  const yearPassMark = yearScheme?.passMark ?? PASS_MARK;

  const [materials, assignments, assessments, liveClasses] = await Promise.all([
    prisma.learningMaterial.findMany({
      where: { courseId: { in: courseIds }, status: { in: ["PUBLISHED", "ARCHIVED"] } },
      select: {
        id: true,
        courseId: true,
        title: true,
        type: true,
        status: true,
        order: true,
        publishedAt: true,
        expiresAt: true,
        createdAt: true,
        fileName: true,
        thumbnailKey: true,
        durationSeconds: true,
        pageCount: true,
        unit: { select: { title: true, order: true } },
        progress: { where: { studentId: student.id }, select: { completedAt: true } },
      },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
    prisma.assignment.findMany({
      where: { courseId: { in: courseIds }, status: { in: ["PUBLISHED", "CLOSED", "ARCHIVED"] } },
      select: {
        id: true,
        courseId: true,
        title: true,
        totalMarks: true,
        deadline: true,
        allowLate: true,
        status: true,
        submissions: {
          where: { studentId: student.id },
          select: { id: true, status: true, mark: true, feedback: true, submittedAt: true, isLate: true, gradedAt: true },
        },
      },
      orderBy: { deadline: "asc" },
    }),
    prisma.assessment.findMany({
      where: { courseId: { in: courseIds }, status: { in: ["APPROVED", "ARCHIVED"] } },
      select: {
        id: true,
        courseId: true,
        kind: true,
        title: true,
        opensAt: true,
        closesAt: true,
        totalMarks: true,
        passMark: true,
        maxAttempts: true,
        status: true,
        resultsRelease: true,
        resultsReleasedAt: true,
        attempts: {
          where: { studentId: student.id, status: "SUBMITTED" },
          select: { id: true, score: true, maxScore: true, submittedAt: true },
        },
      },
      orderBy: { closesAt: "asc" },
    }),
    prisma.liveClass.findMany({
      where: { courseId: { in: courseIds }, status: { in: ["SCHEDULED", "COMPLETED", "CANCELLED"] } },
      select: {
        id: true,
        courseId: true,
        academicPeriodId: true,
        title: true,
        startsAt: true,
        durationMinutes: true,
        status: true,
        recordingUrl: true,
        attendance: { where: { studentId: student.id }, select: { status: true, joinedAt: true } },
      },
      orderBy: { startsAt: "asc" },
    }),
  ]);

  // ---- share each course's coursework out to the enrolment (term) it belongs to
  const byEnrollment = new Map<
    string,
    {
      materials: unknown[];
      assignments: Scored[];
      assessments: Scored[];
      liveClasses: { status: string; attendance: string | null; [key: string]: unknown }[];
    }
  >();
  const bucket = (enrollmentId: string) => {
    if (!byEnrollment.has(enrollmentId)) byEnrollment.set(enrollmentId, { materials: [], assignments: [], assessments: [], liveClasses: [] });
    return byEnrollment.get(enrollmentId)!;
  };
  const place = (courseId: string, date: Date) => owner(windows.get(courseId)!, date);
  const beforeJoining = (enrollmentId: string, date: Date) => {
    const start = joinedAt.get(enrollmentId);
    return Boolean(start && date.getTime() < start.getTime() - 14 * DAY);
  };

  for (const item of materials) {
    const home = place(item.courseId, item.publishedAt ?? item.createdAt);
    const completedAt = item.progress[0]?.completedAt ?? null;
    bucket(home.enrollmentId).materials.push({
      id: item.id,
      title: item.title,
      type: item.type,
      unit: item.unit,
      fileName: item.fileName,
      publishedAt: item.publishedAt,
      thumbnailKey: item.thumbnailKey,
      durationSeconds: item.durationSeconds,
      pageCount: item.pageCount,
      completedAt,
      available: item.status === "PUBLISHED" && (!item.expiresAt || item.expiresAt > now),
      expiresAt: item.expiresAt,
    });
  }

  for (const item of assignments) {
    const home = place(item.courseId, item.deadline);
    const submission = item.submissions[0] ?? null;
    if (!submission && beforeJoining(home.enrollmentId, item.deadline)) continue;
    const handedIn = submission && submission.status !== "DRAFT";
    const published = submission?.status === "PUBLISHED" && submission.mark !== null;
    const closed = item.deadline < now && (!item.allowLate || item.status !== "PUBLISHED");
    const state = published
      ? "GRADED"
      : handedIn
        ? "AWAITING_RESULT"
        : closed
          ? "MISSED"
          : item.deadline < now
            ? "LATE_OPEN"
            : "OPEN";
    bucket(home.enrollmentId).assignments.push({
      id: item.id,
      title: item.title,
      deadline: item.deadline,
      totalMarks: item.totalMarks,
      state,
      submittedAt: handedIn ? submission!.submittedAt : null,
      isLate: Boolean(handedIn && submission!.isLate),
      mark: published ? submission!.mark : null,
      percent: published ? pct(submission!.mark ?? 0, item.totalMarks) : null,
      feedback: published ? submission!.feedback : null,
      // Graded work counts with its mark; missed work counts as zero once the deadline has passed.
      counts: state === "GRADED" || state === "MISSED",
      earned: state === "GRADED" ? (submission!.mark ?? 0) : 0,
      max: item.totalMarks,
    });
  }

  for (const item of assessments) {
    const home = place(item.courseId, item.closesAt);
    if (!item.attempts.length && beforeJoining(home.enrollmentId, item.closesAt)) continue;
    const visible = resultsVisible(item, now);
    const best = item.attempts.reduce<(typeof item.attempts)[number] | null>(
      (top, attempt) => (!top || (attempt.score ?? 0) / Math.max(attempt.maxScore, 1) > (top.score ?? 0) / Math.max(top.maxScore, 1) ? attempt : top),
      null,
    );
    const phase = now < item.opensAt ? "UPCOMING" : now > item.closesAt ? "CLOSED" : "OPEN";
    const state = best ? (visible ? "GRADED" : "AWAITING_RESULT") : phase === "CLOSED" ? "MISSED" : phase;
    const bestPercent = best && visible ? pct(best.score ?? 0, best.maxScore) : null;
    bucket(home.enrollmentId).assessments.push({
      id: item.id,
      kind: item.kind,
      title: item.title,
      opensAt: item.opensAt,
      closesAt: item.closesAt,
      totalMarks: item.totalMarks,
      passMark: item.passMark,
      attempts: item.attempts.length,
      maxAttempts: item.maxAttempts,
      state,
      bestAttemptId: best && visible ? best.id : null,
      score: best && visible ? best.score : null,
      percent: bestPercent,
      passed: bestPercent !== null && item.passMark !== null ? bestPercent >= item.passMark : null,
      counts: state === "GRADED" || state === "MISSED",
      earned: state === "GRADED" ? (best!.score ?? 0) : 0,
      max: best?.maxScore || item.totalMarks,
    });
  }

  for (const item of liveClasses) {
    const home = item.academicPeriodId
      ? (windows.get(item.courseId)!.find((w) => all.find((row) => row.id === w.enrollmentId)?.academicPeriod?.id === item.academicPeriodId) ??
        place(item.courseId, item.startsAt))
      : place(item.courseId, item.startsAt);
    const attendance = item.attendance[0] ?? null;
    if (!attendance && beforeJoining(home.enrollmentId, item.startsAt)) continue;
    bucket(home.enrollmentId).liveClasses.push({
      id: item.id,
      title: item.title,
      startsAt: item.startsAt,
      durationMinutes: item.durationMinutes,
      status: item.status,
      hasRecording: Boolean(item.recordingUrl),
      attendance: attendance?.status ?? (item.status === "COMPLETED" ? "ABSENT" : null),
      recorded: Boolean(attendance),
    });
  }

  // ---- build terms and courses
  type Term = {
    id: string | null;
    name: string;
    label: string;
    startDate: Date | null;
    endDate: Date | null;
    isCurrent: boolean;
    courses: ReturnType<typeof courseRecord>[];
  };
  const terms = new Map<string, Term>();

  function courseRecord(row: (typeof selected)[number]) {
    const work = bucket(row.id);
    const scheme = schemes.get(row.id)!;
    const percents = (items: Scored[]) =>
      items.filter((item) => item.counts).map((item) => (item.state === "MISSED" ? 0 : pct(item.earned, item.max)));
    const coursework = [...work.assignments, ...work.assessments];
    const graded = coursework.filter((item) => item.counts);
    const weighted = weightedFromPercents(scheme, {
      assignments: percents(work.assignments),
      quizzes: percents(work.assessments.filter((item) => (item as { kind?: string }).kind === "QUIZ")),
      exams: percents(work.assessments.filter((item) => (item as { kind?: string }).kind === "EXAM")),
    });
    const percent = weighted.percent;
    const held = work.liveClasses.filter((item) => item.status === "COMPLETED" && item.attendance !== "EXCUSED");
    const attended = held.filter((item) => item.attendance === "PRESENT" || item.attendance === "LATE").length;
    const pending =
      work.assignments.filter((item) => item.state === "AWAITING_RESULT").length +
      work.assessments.filter((item) => item.state === "AWAITING_RESULT").length;
    const outstanding =
      work.assignments.filter((item) => item.state === "OPEN" || item.state === "LATE_OPEN").length +
      work.assessments.filter((item) => item.state === "OPEN" || item.state === "UPCOMING").length;
    const finished = row.status === "COMPLETED" || (row.academicPeriod?.endDate ? row.academicPeriod.endDate < now : false);
    const lecturer = [...row.course.lecturers].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))[0]?.lecturer ?? null;
    const strip = ({ counts: _counts, earned: _earned, max: _max, ...rest }: Scored) => rest;

    return {
      enrollmentId: row.id,
      status: row.status,
      enrolledAt: row.enrolledAt,
      completedAt: row.completedAt,
      course: { id: row.course.id, code: row.course.code, title: row.course.title, credits: row.course.credits },
      program: row.programEnrollment?.program ?? row.course.program,
      lecturer,
      result: {
        percent,
        grade: weighted.grade,
        gradeLabel: weighted.gradeLabel,
        outcome:
          percent === null
            ? finished
              ? "NO_MARKS"
              : "IN_PROGRESS"
            : !finished || pending || outstanding || !weighted.complete
              ? "PROVISIONAL"
              : percent >= scheme.passMark
                ? "PASS"
                : "FAIL",
        gradedItems: graded.length,
        pendingItems: pending,
        outstandingItems: outstanding,
        complete: weighted.complete,
        scheme: {
          source: scheme.source,
          assignmentsWeight: scheme.assignmentsWeight,
          quizzesWeight: scheme.quizzesWeight,
          examsWeight: scheme.examsWeight,
          passMark: scheme.passMark,
        },
        assignments: weighted.assignments,
        quizzes: weighted.quizzes,
        exams: weighted.exams,
        assessments:
          weighted.quizzes || weighted.exams
            ? {
                percent:
                  weighted.quizzes && weighted.exams
                    ? round1(((weighted.quizzes.percent * weighted.quizzes.weight + weighted.exams.percent * weighted.exams.weight) / Math.max(weighted.quizzes.weight + weighted.exams.weight, 1)))
                    : (weighted.quizzes ?? weighted.exams)!.percent,
                count: (weighted.quizzes?.count ?? 0) + (weighted.exams?.count ?? 0),
              }
            : null,
        attendance: held.length ? { attended, held: held.length, rate: Math.round((attended / held.length) * 100) } : null,
        materials: {
          completed: work.materials.filter((item) => (item as { completedAt: Date | null }).completedAt).length,
          total: work.materials.length,
        },
      },
      assignments: work.assignments.map(strip),
      assessments: work.assessments.map(strip),
      materials: work.materials,
      liveClasses: work.liveClasses,
    };
  }

  for (const row of selected) {
    const period = row.academicPeriod;
    const termKey = period?.id ?? "none";
    if (!terms.has(termKey)) {
      terms.set(termKey, {
        id: period?.id ?? null,
        name: period?.name ?? "No term",
        label: period?.semester ?? "No term",
        startDate: period?.startDate ?? null,
        endDate: period?.endDate ?? null,
        isCurrent: period?.isCurrent ?? false,
        courses: [],
      });
    }
    terms.get(termKey)!.courses.push(courseRecord(row));
  }

  const summarise = (courses: ReturnType<typeof courseRecord>[]) => {
    const marked = courses.filter((item) => item.result.percent !== null && item.status !== "DROPPED");
    const credits = marked.reduce((sum, item) => sum + item.course.credits, 0);
    const weighted = credits
      ? round1(marked.reduce((sum, item) => sum + (item.result.percent ?? 0) * item.course.credits, 0) / credits)
      : null;
    const flat = <K extends "assignments" | "assessments" | "materials" | "liveClasses">(field: K) => courses.flatMap((item) => item[field]) as Record<string, unknown>[];
    const assignmentsAll = flat("assignments");
    const assessmentsAll = flat("assessments");
    const classes = flat("liveClasses").filter((item) => item.status === "COMPLETED" && item.attendance !== "EXCUSED");
    const grade = band(weighted, yearBands);
    return {
      courses: courses.length,
      credits: courses.filter((item) => item.status !== "DROPPED").reduce((sum, item) => sum + item.course.credits, 0),
      creditsEarned: courses
        .filter((item) => item.result.outcome === "PASS" || (item.status === "COMPLETED" && item.result.outcome !== "FAIL"))
        .reduce((sum, item) => sum + item.course.credits, 0),
      average: weighted,
      grade: grade?.grade ?? null,
      gradeLabel: grade?.label ?? null,
      passed: courses.filter((item) => item.result.outcome === "PASS").length,
      failed: courses.filter((item) => item.result.outcome === "FAIL").length,
      assignments: {
        total: assignmentsAll.length,
        submitted: assignmentsAll.filter((item) => item.state === "GRADED" || item.state === "AWAITING_RESULT").length,
        missed: assignmentsAll.filter((item) => item.state === "MISSED").length,
      },
      assessments: {
        total: assessmentsAll.length,
        taken: assessmentsAll.filter((item) => item.state === "GRADED" || item.state === "AWAITING_RESULT").length,
        missed: assessmentsAll.filter((item) => item.state === "MISSED").length,
      },
      materials: {
        total: courses.reduce((sum, item) => sum + item.result.materials.total, 0),
        completed: courses.reduce((sum, item) => sum + item.result.materials.completed, 0),
      },
      attendance: {
        held: classes.length,
        attended: classes.filter((item) => item.attendance === "PRESENT" || item.attendance === "LATE").length,
      },
    };
  };

  const termList = [...terms.values()]
    .sort((a, b) => (a.startDate?.getTime() ?? 0) - (b.startDate?.getTime() ?? 0))
    .map((term) => ({
      ...term,
      courses: term.courses.sort((a, b) => a.course.code.localeCompare(b.course.code)),
      summary: summarise(term.courses),
    }));

  const first = selected[0]!.academicPeriod;
  return {
    key,
    name: first?.year?.name ?? first?.academicYear ?? "Not linked to a year",
    student: { studentNumber: student.studentNumber },
    generatedAt: now,
    gradeBands: yearBands,
    passMark: yearPassMark,
    summary: summarise(termList.flatMap((term) => term.courses)),
    terms: termList,
  };
}
