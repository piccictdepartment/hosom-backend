import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { AssessmentStatus, Prisma, Role } from "../../generated/prisma/client.js";
import {
  assertCourseTeachingAccess,
  isAcademicOversightRole,
  requireStudentForUser,
} from "../../utils/courseAccess.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { notifyLater } from "../notifications/notification.service.js";
import { resolveAnswerLines } from "./answerLines.js";
import { sittingService, finalizeExpiredAttempts, unlockSitting, voidAttempt } from "./assessment.sitting.js";
import type { SittingContext } from "./sittingContext.js";

type PaperRef = { id: string; kind: string; title: string; courseId: string; createdById: string; closesAt: Date; course: { code: string; title: string } | null };

function paperName(paper: PaperRef) {
  return `${paper.kind === "EXAM" ? "exam" : "quiz"} "${paper.title}"${paper.course ? ` (${paper.course.code})` : ""}`;
}

function when(date: Date) {
  return date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

/** Lecturer who wrote the paper plus the course's lecturers. */
function authors(paper: PaperRef) {
  return { users: [paper.createdById], courseLecturers: [paper.courseId] };
}
import type { AnswerInput, AssessmentInput, ListQuery } from "./assessment.validation.js";

/**
 * Online assessments: multiple-choice quizzes and exams.
 *
 * Lifecycle: DRAFT → (submit) PENDING_APPROVAL → (approve) APPROVED → students sit it between opensAt and closesAt.
 * The Head of Programs can instead request changes (CHANGES_REQUESTED), which the lecturer edits and resubmits.
 * Attempts are marked automatically on submit, or when their timer runs out.
 */

export type Actor = { id: string; role: Role };
export type AssessmentPhase = "UPCOMING" | "OPEN" | "CLOSED";

/** A few seconds of grace for answers that were in flight when the timer hit zero. */
const GRACE_MS = 20_000;
const EDITABLE: AssessmentStatus[] = ["DRAFT", "CHANGES_REQUESTED"];
const APPROVER_ROLES: Role[] = ["HEAD_OF_PROGRAMS", "SYSTEM_ADMIN"];

// ------------------------------------------------------
// Helpers
// ------------------------------------------------------

export function phaseOf(item: { opensAt: Date; closesAt: Date }, now = new Date()): AssessmentPhase {
  if (now < item.opensAt) return "UPCOMING";
  if (now > item.closesAt) return "CLOSED";
  return "OPEN";
}

/** Whether students may see their marks yet. */
export function resultsVisible(
  item: { resultsRelease: string; closesAt: Date; resultsReleasedAt: Date | null },
  now = new Date(),
) {
  if (item.resultsReleasedAt) return true;
  if (item.resultsRelease === "IMMEDIATE") return true;
  if (item.resultsRelease === "AFTER_CLOSE") return now > item.closesAt;
  return false;
}

function releaseMessage(item: { resultsRelease: string; closesAt: Date }) {
  if (item.resultsRelease === "AFTER_CLOSE") return `Marks are released when the paper closes on ${item.closesAt.toISOString()}.`;
  return "Your lecturer will release marks once all scripts are in.";
}

const percent = (score: number, max: number) => (max > 0 ? Math.round((score / max) * 1000) / 10 : 0);
const round = (value: number) => Math.round(value * 100) / 100;

/** Deterministic shuffle so a student sees the same order every time they reload their attempt. */
function seededShuffle<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const random = () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function audit(actor: Actor, action: string, id: string, summary: string) {
  void recordAudit({ actorId: actor.id, actorRole: actor.role, action, resource: "assessments", resourceId: id, summary, outcome: "SUCCESS" });
}

const listInclude = {
  course: { select: { id: true, code: true, title: true } },
  createdBy: { select: { id: true, firstName: true, surname: true } },
  reviewedBy: { select: { id: true, firstName: true, surname: true } },
  _count: { select: { questions: true, attempts: true } },
} satisfies Prisma.AssessmentInclude;

const fullInclude = {
  ...listInclude,
  sections: { orderBy: { order: "asc" } },
  questions: { orderBy: { order: "asc" }, include: { choices: { orderBy: { order: "asc" } } } },
} satisfies Prisma.AssessmentInclude;

async function requireAssessment(id: string) {
  const item = await prisma.assessment.findUnique({ where: { id }, include: fullInclude });
  if (!item) throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Quiz or exam not found");
  return item;
}

async function assertCanAuthor(actor: Actor, courseId: string) {
  if (actor.role === "LECTURER" || APPROVER_ROLES.includes(actor.role)) {
    await assertCourseTeachingAccess(actor.id, actor.role, courseId);
    return;
  }
  throw new AppError(403, "FORBIDDEN", "Only lecturers and the Head of Programs can manage quizzes and exams");
}

function assertApprover(actor: Actor) {
  if (!APPROVER_ROLES.includes(actor.role)) {
    throw new AppError(403, "FORBIDDEN", "Only the Head of Programs can approve quizzes and exams");
  }
}

/** Lecturers see their own courses; academic leadership sees everything. */
async function staffCourseFilter(actor: Actor): Promise<Prisma.AssessmentWhereInput> {
  if (actor.role === "LECTURER") {
    const rows = await prisma.courseLecturer.findMany({ where: { lecturerId: actor.id }, select: { courseId: true } });
    return { courseId: { in: rows.map((row) => row.courseId) } };
  }
  if (isAcademicOversightRole(actor.role) || actor.role === "HEAD_OF_HOSOM") return {};
  throw new AppError(403, "FORBIDDEN", "You do not have access to quizzes and exams");
}

type PaperContent = {
  sections: { title: string; instructions: string | null }[];
  questions: {
    type: "MCQ" | "STRUCTURED";
    section?: number | null;
    text: string;
    marks: number;
    explanation: string | null;
    answerGuide?: string | null;
    answerLines?: number | null;
    choices: { text: string; isCorrect: boolean }[];
  }[];
};

/** Replaces a paper's sections and questions. Questions are numbered straight through the paper, section by section. */
async function writePaper(tx: Prisma.TransactionClient, assessmentId: string, content: PaperContent) {
  await tx.assessmentQuestion.deleteMany({ where: { assessmentId } });
  await tx.assessmentSection.deleteMany({ where: { assessmentId } });
  const sectionIds: string[] = [];
  for (const [index, section] of content.sections.entries()) {
    const row = await tx.assessmentSection.create({
      data: { assessmentId, order: index + 1, title: section.title, instructions: section.instructions ?? null },
      select: { id: true },
    });
    sectionIds.push(row.id);
  }
  // Keep questions grouped by section so numbering follows the printed paper.
  const ordered = content.sections.length
    ? [...content.questions].map((question, index) => ({ question, index })).sort((a, b) => (a.question.section ?? 0) - (b.question.section ?? 0) || a.index - b.index).map((row) => row.question)
    : content.questions;
  for (const [index, question] of ordered.entries()) {
    const mcq = question.type === "MCQ";
    await tx.assessmentQuestion.create({
      data: {
        assessmentId,
        sectionId: content.sections.length ? (sectionIds[question.section ?? 0] ?? null) : null,
        order: index + 1,
        type: question.type,
        text: question.text,
        marks: question.marks,
        explanation: question.explanation ?? null,
        answerGuide: mcq ? null : (question.answerGuide ?? null),
        answerLines: resolveAnswerLines(question.type, question.marks, question.answerLines),
        choices: mcq
          ? { create: question.choices.map((choice, choiceIndex) => ({ order: choiceIndex + 1, text: choice.text, isCorrect: choice.isCorrect })) }
          : undefined,
      },
    });
  }
}

const hasWritten = (questions: { type: string }[]) => questions.some((question) => question.type === "STRUCTURED");

/** A stored paper's sections and questions, in the shape writePaper takes. */
function contentOf(paper: Prisma.AssessmentGetPayload<{ include: typeof fullInclude }>): PaperContent {
  const sectionIndex = new Map(paper.sections.map((section, index) => [section.id, index]));
  return {
    sections: paper.sections.map((section) => ({ title: section.title, instructions: section.instructions })),
    questions: paper.questions.map((question) => ({
      type: question.type,
      section: question.sectionId ? (sectionIndex.get(question.sectionId) ?? null) : null,
      text: question.text,
      marks: question.marks,
      explanation: question.explanation,
      answerGuide: question.answerGuide,
      answerLines: resolveAnswerLines(question.type, question.marks, question.answerLines),
      choices: question.choices.map((choice) => ({ text: choice.text, isCorrect: choice.isCorrect })),
    })),
  };
}

/** Recomputes an attempt's score from its answers and whether written answers are still waiting for marks. */
async function rescore(tx: Prisma.TransactionClient, attemptId: string) {
  const attempt = await tx.assessmentAttempt.findUniqueOrThrow({
    where: { id: attemptId },
    include: { answers: true, assessment: { select: { questions: { select: { id: true, type: true } } } } },
  });
  const written = attempt.assessment.questions.filter((question) => question.type === "STRUCTURED");
  const marked = new Set(attempt.answers.filter((answer) => answer.markedAt).map((answer) => answer.questionId));
  const score = round(attempt.answers.reduce((sum, answer) => sum + answer.marksAwarded, 0));
  return tx.assessmentAttempt.update({
    where: { id: attemptId },
    data: { score, needsMarking: written.some((question) => !marked.has(question.id)) },
  });
}

const totalOf = (questions: { marks: number }[]) => round(questions.reduce((sum, row) => sum + row.marks, 0));

/** Exams are always one sitting with a timer and lecturer-released marks. */
function normalise(input: AssessmentInput) {
  const exam = input.kind === "EXAM";
  return {
    kind: input.kind,
    title: input.title,
    instructions: input.instructions ?? null,
    durationMinutes: input.durationMinutes ?? null,
    opensAt: input.opensAt,
    closesAt: input.closesAt,
    maxAttempts: exam ? 1 : input.maxAttempts,
    passMark: input.passMark ?? null,
    shuffleQuestions: input.shuffleQuestions,
    shuffleChoices: input.shuffleChoices,
    resultsRelease: input.resultsRelease ?? (exam ? "MANUAL" : "IMMEDIATE"),
    showAnswers: exam ? false : input.showAnswers,
    securityMode: exam ? "EXTREME" : (input.securityMode ?? "STANDARD"),
    requireCamera: true,
    requireFullscreen: true,
    bindSession: exam || input.securityMode === "EXTREME" ? true : Boolean(input.bindSession),
    bindIp: exam || input.securityMode === "EXTREME" ? true : Boolean(input.bindIp),
    poolSize: input.poolSize ?? null,
    sequentialQuestions: exam || input.securityMode === "EXTREME" ? true : Boolean(input.sequentialQuestions),
  } as const;
}

function canSeeLiveKeys(actor: Actor) {
  return actor.role === "LECTURER" || actor.role === "HEAD_OF_PROGRAMS" || actor.role === "SYSTEM_ADMIN" || actor.role === "HEAD_OF_HOSOM";
}

function stripLiveKeys<T extends { status: string; closesAt: Date; questions: { choices: { isCorrect: boolean }[]; answerGuide?: string | null; explanation?: string | null }[] }>(
  actor: Actor,
  paper: T,
): T {
  if (canSeeLiveKeys(actor) || paper.status !== "APPROVED" || paper.closesAt <= new Date()) return paper;
  return {
    ...paper,
    questions: paper.questions.map((question) => ({
      ...question,
      answerGuide: null,
      explanation: null,
      choices: question.choices.map((choice) => ({ ...choice, isCorrect: false })),
    })),
  };
}

// ------------------------------------------------------
// Marking
// ------------------------------------------------------

/** Marks an attempt from its saved answers. Safe to call twice. */
async function finalizeAttempt(attemptId: string, auto: boolean) {
  return prisma.$transaction(async (tx) => {
    const attempt = await tx.assessmentAttempt.findUnique({
      where: { id: attemptId },
      include: {
        answers: { include: { choice: true, question: { select: { marks: true, type: true } } } },
        assessment: { select: { totalMarks: true, questions: { select: { type: true } } } },
      },
    });
    if (!attempt || attempt.status === "SUBMITTED") return attempt;
    // Multiple choice is marked now; written answers wait for the lecturer.
    let score = 0;
    for (const answer of attempt.answers) {
      if (answer.question.type !== "MCQ") continue;
      const correct = Boolean(answer.choice?.isCorrect);
      const marks = correct ? answer.question.marks : 0;
      score += marks;
      await tx.assessmentAnswer.update({ where: { id: answer.id }, data: { isCorrect: correct, marksAwarded: marks } });
    }
    const now = new Date();
    return tx.assessmentAttempt.update({
      where: { id: attemptId },
      data: {
        status: "SUBMITTED",
        submittedAt: auto && attempt.dueAt < now ? attempt.dueAt : now,
        autoSubmitted: auto,
        score: round(score),
        maxScore: attempt.assessment.totalMarks,
        needsMarking: hasWritten(attempt.assessment.questions),
      },
    });
  });
}

/** Submits any attempt whose timer has run out. Called lazily whenever attempts are read. */
async function finalizeExpired(where: Prisma.AssessmentAttemptWhereInput) {
  return finalizeExpiredAttempts(where);
}

// ------------------------------------------------------
// Staff: authoring and approval
// ------------------------------------------------------

type ListRow = Prisma.AssessmentGetPayload<{ include: typeof listInclude }>;

async function withStats(rows: ListRow[]) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  await finalizeExpired({ assessmentId: { in: ids } });
  const submitted = await prisma.assessmentAttempt.findMany({
    where: { assessmentId: { in: ids }, status: "SUBMITTED" },
    select: { assessmentId: true, studentId: true, score: true, maxScore: true, needsMarking: true },
  });
  // Distinct students per course (a student can hold more than one enrolment row for a course).
  const enrolledRows = await prisma.enrollment.findMany({
    where: { courseId: { in: [...new Set(rows.map((row) => row.courseId))] }, status: { in: ["ACTIVE", "COMPLETED"] } },
    select: { courseId: true, studentId: true },
    distinct: ["courseId", "studentId"],
  });
  return rows.map((row) => {
    const mine = submitted.filter((item) => item.assessmentId === row.id);
    const best = new Map<string, number>();
    for (const item of mine) {
      const value = percent(item.score ?? 0, item.maxScore);
      best.set(item.studentId, Math.max(best.get(item.studentId) ?? 0, value));
    }
    const scores = [...best.values()];
    return {
      ...row,
      phase: phaseOf(row),
      resultsVisible: resultsVisible(row),
      stats: {
        eligibleStudents: enrolledRows.filter((item) => item.courseId === row.courseId).length,
        studentsSubmitted: best.size,
        submittedAttempts: mine.length,
        toMark: mine.filter((item) => item.needsMarking).length,
        averagePercent: scores.length ? round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
        passRate:
          scores.length && row.passMark !== null
            ? Math.round((scores.filter((value) => value >= row.passMark!).length / scores.length) * 100)
            : null,
      },
    };
  });
}

export const assessmentService = {
  async listForStaff(actor: Actor, query: ListQuery) {
    const where: Prisma.AssessmentWhereInput = {
      ...(await staffCourseFilter(actor)),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search ? { OR: [{ title: { contains: query.search } }, { course: { code: { contains: query.search } } }] } : {}),
    };
    if (query.courseId) where.AND = [{ courseId: query.courseId }];
    const rows = await prisma.assessment.findMany({
      where,
      include: listInclude,
      orderBy: [{ updatedAt: "desc" }],
      take: 500,
    });
    return withStats(rows);
  },

  async getForStaff(actor: Actor, id: string) {
    const item = await requireAssessment(id);
    if (actor.role === "LECTURER") await assertCourseTeachingAccess(actor.id, actor.role, item.courseId);
    else await staffCourseFilter(actor);
    const [withStat] = await withStats([item]);
    return stripLiveKeys(actor, {
      ...withStat!,
      questions: item.questions.map((question) => ({ ...question, answerLines: resolveAnswerLines(question.type, question.marks, question.answerLines) })),
      sections: item.sections,
    });
  },

  async create(actor: Actor, input: AssessmentInput) {
    await assertCanAuthor(actor, input.courseId);
    const course = await prisma.course.findUnique({ where: { id: input.courseId }, select: { status: true } });
    if (!course) throw new AppError(404, "COURSE_NOT_FOUND", "Course not found");
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.assessment.create({
        data: { ...normalise(input), courseId: input.courseId, createdById: actor.id, totalMarks: totalOf(input.questions) },
        select: { id: true, kind: true, title: true },
      });
      await writePaper(tx, row.id, input);
      return row;
    });
    audit(actor, "assessment.create", created.id, `Created ${created.kind.toLowerCase()} "${created.title}"`);
    return this.getForStaff(actor, created.id);
  },

  async update(actor: Actor, id: string, input: AssessmentInput) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    if (input.courseId !== current.courseId) await assertCanAuthor(actor, input.courseId);
    if (!EDITABLE.includes(current.status)) {
      throw new AppError(
        409,
        "ASSESSMENT_LOCKED",
        current.status === "PENDING_APPROVAL"
          ? "This paper is waiting for approval. Withdraw it first to make changes."
          : "Approved papers can't be edited. Use Extend to change the closing time, or duplicate it.",
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.assessment.update({ where: { id }, data: { ...normalise(input), courseId: input.courseId, totalMarks: totalOf(input.questions) } });
      await writePaper(tx, id, input);
    });
    audit(actor, "assessment.update", id, `Updated "${input.title}"`);
    return this.getForStaff(actor, id);
  },

  async remove(actor: Actor, id: string) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    if (current._count.attempts > 0) {
      throw new AppError(409, "ASSESSMENT_HAS_ATTEMPTS", "Students have already sat this paper. Archive it instead.");
    }
    await prisma.assessment.delete({ where: { id } });
    audit(actor, "assessment.delete", id, `Deleted "${current.title}"`);
  },

  async duplicate(actor: Actor, id: string) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    const copy = await prisma.assessment.create({
      data: {
        courseId: current.courseId,
        createdById: actor.id,
        kind: current.kind,
        title: `${current.title} (copy)`.slice(0, 200),
        instructions: current.instructions,
        durationMinutes: current.durationMinutes,
        opensAt: current.opensAt,
        closesAt: current.closesAt,
        maxAttempts: current.maxAttempts,
        passMark: current.passMark,
        shuffleQuestions: current.shuffleQuestions,
        shuffleChoices: current.shuffleChoices,
        resultsRelease: current.resultsRelease,
        showAnswers: current.showAnswers,
        securityMode: current.securityMode,
        requireCamera: true,
        requireFullscreen: true,
        bindSession: current.bindSession,
        bindIp: current.bindIp,
        poolSize: current.poolSize,
        sequentialQuestions: current.sequentialQuestions,
        totalMarks: current.totalMarks,
      },
      select: { id: true },
    });
    await prisma.$transaction(async (tx) => writePaper(tx, copy.id, contentOf(current)));
    audit(actor, "assessment.duplicate", copy.id, `Duplicated "${current.title}"`);
    return this.getForStaff(actor, copy.id);
  },

  async submitForApproval(actor: Actor, id: string) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    if (!EDITABLE.includes(current.status)) {
      throw new AppError(409, "INVALID_STATUS", "Only drafts and papers with requested changes can be submitted");
    }
    const problems: string[] = [];
    if (!current.questions.length) problems.push("add at least one question");
    if (current.closesAt <= new Date()) problems.push("set a closing time in the future");
    if (current.kind === "EXAM" && !current.durationMinutes) problems.push("set a time limit for the exam");
    current.questions.forEach((question) => {
      if (question.type === "MCQ" && question.choices.filter((choice) => choice.isCorrect).length !== 1) {
        problems.push(`mark exactly one correct answer for question ${question.order}`);
      }
    });
    if (problems.length) throw new AppError(400, "ASSESSMENT_INCOMPLETE", `Before submitting, ${problems.join("; ")}.`);
    await prisma.assessment.update({ where: { id }, data: { status: "PENDING_APPROVAL", submittedAt: new Date() } });
    audit(actor, "assessment.submit", id, `Submitted "${current.title}" for approval`);
    notifyLater(
      { roles: ["HEAD_OF_PROGRAMS"], except: [actor.id] },
      { title: `${current.kind === "EXAM" ? "Exam" : "Quiz"} awaiting approval`, message: `The ${paperName(current)} was submitted for approval.`, entityType: "assessment", entityId: id, href: "/portal/head-of-programs/exam-approval" },
    );
    return this.getForStaff(actor, id);
  },

  async withdraw(actor: Actor, id: string) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    if (current.status !== "PENDING_APPROVAL") throw new AppError(409, "INVALID_STATUS", "Only papers awaiting approval can be withdrawn");
    await prisma.assessment.update({ where: { id }, data: { status: "DRAFT", submittedAt: null } });
    audit(actor, "assessment.withdraw", id, `Withdrew "${current.title}" from approval`);
    return this.getForStaff(actor, id);
  },

  async approve(actor: Actor, id: string, note: string | null) {
    assertApprover(actor);
    const current = await requireAssessment(id);
    if (current.status !== "PENDING_APPROVAL") throw new AppError(409, "INVALID_STATUS", "Only papers awaiting approval can be approved");
    if (current.closesAt <= new Date()) {
      throw new AppError(409, "ASSESSMENT_CLOSED", "The closing time has already passed. Ask the lecturer to change the dates.");
    }
    const now = new Date();
    await prisma.assessment.update({
      where: { id },
      data: { status: "APPROVED", reviewedById: actor.id, reviewedAt: now, reviewNote: note, publishedAt: now },
    });
    audit(actor, "assessment.approve", id, `Approved "${current.title}"; students can now see it`);
    notifyLater(
      { ...authors(current), except: [actor.id] },
      { title: `${current.kind === "EXAM" ? "Exam" : "Quiz"} approved`, message: `Your ${paperName(current)} was approved and is now visible to students.${note ? ` Note: ${note}` : ""}`, entityType: "assessment", entityId: id, href: "/portal/lecturer/quizzes-and-exams" },
    );
    notifyLater(
      { courseStudents: [current.courseId] },
      {
        title: current.kind === "EXAM" ? "New exam scheduled" : "New quiz available",
        message: `The ${paperName(current)} opens ${when(current.opensAt)} and closes ${when(current.closesAt)}.`,
        entityType: "assessment",
        entityId: id,
        href: "/portal/student/quizzes-and-exams",
      },
    );
    return this.getForStaff(actor, id);
  },

  async requestChanges(actor: Actor, id: string, note: string) {
    assertApprover(actor);
    const current = await requireAssessment(id);
    if (current.status !== "PENDING_APPROVAL") throw new AppError(409, "INVALID_STATUS", "Only papers awaiting approval can be returned");
    await prisma.assessment.update({
      where: { id },
      data: { status: "CHANGES_REQUESTED", reviewedById: actor.id, reviewedAt: new Date(), reviewNote: note },
    });
    audit(actor, "assessment.request-changes", id, `Requested changes to "${current.title}"`);
    notifyLater(
      { ...authors(current), except: [actor.id] },
      { title: "Changes requested", message: `Head of Programs asked for changes to your ${paperName(current)}: ${note}`, entityType: "assessment", entityId: id, href: "/portal/lecturer/quizzes-and-exams" },
    );
    return this.getForStaff(actor, id);
  },

  async extend(actor: Actor, id: string, closesAt: Date) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    if (current.status !== "APPROVED") throw new AppError(409, "INVALID_STATUS", "Only approved papers can be extended");
    if (closesAt <= current.opensAt || closesAt <= new Date()) {
      throw new AppError(400, "INVALID_DATES", "The new closing time must be in the future and after the opening time");
    }
    await prisma.assessment.update({ where: { id }, data: { closesAt } });
    const running = await prisma.assessmentAttempt.findMany({
      where: { assessmentId: id, status: "IN_PROGRESS" },
      select: { id: true, startedAt: true, dueAt: true },
    });
    for (const attempt of running) {
      const timerEnd = current.durationMinutes ? attempt.startedAt.getTime() + current.durationMinutes * 60_000 : closesAt.getTime();
      const nextDue = new Date(Math.min(timerEnd, closesAt.getTime()));
      if (nextDue.getTime() !== attempt.dueAt.getTime()) {
        await prisma.assessmentAttempt.update({ where: { id: attempt.id }, data: { dueAt: nextDue } });
      }
    }
    audit(actor, "assessment.extend", id, `Moved the closing time of "${current.title}" to ${closesAt.toISOString()}`);
    notifyLater(
      { courseStudents: [current.courseId], except: [actor.id] },
      { title: "Deadline extended", message: `The ${paperName(current)} now closes ${when(closesAt)}.`, entityType: "assessment", entityId: id, href: "/portal/student/quizzes-and-exams" },
    );
    return this.getForStaff(actor, id);
  },

  /**
   * Corrects the answer key of a paper that can no longer be edited (awaiting approval, live or archived)
   * and re-marks every attempt already handed in, so students get the marks the corrected key gives.
   */
  async updateAnswerKey(actor: Actor, id: string, answers: { questionId: string; choiceId: string }[]) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    if (EDITABLE.includes(current.status)) {
      throw new AppError(409, "INVALID_STATUS", "This paper is still a draft. Use Edit to change its answers.");
    }
    const questions = new Map(current.questions.map((question) => [question.id, question]));
    const changes: { questionId: string; choiceId: string }[] = [];
    for (const answer of answers) {
      const question = questions.get(answer.questionId);
      if (!question) throw new AppError(400, "INVALID_QUESTION", "A question does not belong to this paper");
      if (question.type !== "MCQ") throw new AppError(400, "NOT_MULTIPLE_CHOICE", "Only multiple-choice questions have an answer key");
      if (!question.choices.some((choice) => choice.id === answer.choiceId)) {
        throw new AppError(400, "INVALID_CHOICE", "A chosen answer does not belong to its question");
      }
      if (question.choices.find((choice) => choice.isCorrect)?.id !== answer.choiceId) changes.push(answer);
    }
    if (!changes.length) return { assessment: await this.getForStaff(actor, id), changedQuestions: 0, remarkedAttempts: 0 };

    const remarked = await prisma.$transaction(async (tx) => {
      for (const change of changes) {
        await tx.assessmentChoice.updateMany({ where: { questionId: change.questionId }, data: { isCorrect: false } });
        await tx.assessmentChoice.update({ where: { id: change.choiceId }, data: { isCorrect: true } });
      }
      const attempts = await tx.assessmentAttempt.findMany({
        where: { assessmentId: id, status: "SUBMITTED" },
        include: { answers: { include: { choice: true, question: { select: { marks: true, type: true } } } } },
      });
      for (const attempt of attempts) {
        let score = 0;
        for (const answer of attempt.answers) {
          if (answer.question.type !== "MCQ") {
            score += answer.marksAwarded;
            continue;
          }
          const correct = Boolean(answer.choice?.isCorrect);
          const marks = correct ? answer.question.marks : 0;
          score += marks;
          if (answer.isCorrect !== correct || answer.marksAwarded !== marks) {
            await tx.assessmentAnswer.update({ where: { id: answer.id }, data: { isCorrect: correct, marksAwarded: marks } });
          }
        }
        await tx.assessmentAttempt.update({ where: { id: attempt.id }, data: { score: round(score) } });
      }
      return attempts.length;
    });
    audit(
      actor,
      "assessment.answer-key",
      id,
      `Corrected the answer to ${changes.length} question(s) of "${current.title}" and re-marked ${remarked} attempt(s)`,
    );
    if (remarked && current.resultsReleasedAt) {
      notifyLater(
        { courseStudents: [current.courseId] },
        { title: "Marks updated", message: `The answer key for the ${paperName(current)} was corrected and attempts were re-marked. Check your updated score.`, entityType: "assessment", entityId: id, href: "/portal/student/quizzes-and-exams" },
      );
    }
    return { assessment: await this.getForStaff(actor, id), changedQuestions: changes.length, remarkedAttempts: remarked };
  },

  async releaseResults(actor: Actor, id: string) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    if (current.status !== "APPROVED" && current.status !== "ARCHIVED") {
      throw new AppError(409, "INVALID_STATUS", "Only approved papers have results to release");
    }
    await prisma.assessment.update({ where: { id }, data: { resultsReleasedAt: new Date() } });
    audit(actor, "assessment.release-results", id, `Released marks for "${current.title}"`);
    notifyLater(
      { courseStudents: [current.courseId], except: [actor.id] },
      { title: "Results released", message: `Marks for the ${paperName(current)} are now available.`, entityType: "assessment", entityId: id, href: "/portal/student/quizzes-and-exams" },
    );
    return this.getForStaff(actor, id);
  },

  async archive(actor: Actor, id: string, archived: boolean) {
    const current = await requireAssessment(id);
    await assertCanAuthor(actor, current.courseId);
    if (archived && current.status === "PENDING_APPROVAL") throw new AppError(409, "INVALID_STATUS", "Withdraw the paper before archiving it");
    if (!archived && current.status !== "ARCHIVED") throw new AppError(409, "INVALID_STATUS", "This paper is not archived");
    const status: AssessmentStatus = archived ? "ARCHIVED" : current.publishedAt ? "APPROVED" : "DRAFT";
    await prisma.assessment.update({ where: { id }, data: { status } });
    audit(actor, archived ? "assessment.archive" : "assessment.restore", id, `${archived ? "Archived" : "Restored"} "${current.title}"`);
    return this.getForStaff(actor, id);
  },

  /** Every enrolled student's best attempt, plus how each question performed. */
  async results(actor: Actor, id: string) {
    const item = await this.getForStaff(actor, id);
    const attempts = await prisma.assessmentAttempt.findMany({
      where: { assessmentId: id },
      include: {
        student: { select: { id: true, studentNumber: true, user: { select: { firstName: true, surname: true, email: true } } } },
        answers: { select: { questionId: true, choiceId: true, isCorrect: true, marksAwarded: true, markedAt: true } },
      },
      orderBy: [{ studentId: "asc" }, { number: "asc" }],
    });
    const enrolments = await prisma.enrollment.findMany({
      where: { courseId: item.courseId, status: { in: ["ACTIVE", "COMPLETED"] } },
      select: { student: { select: { id: true, studentNumber: true, user: { select: { firstName: true, surname: true, email: true } } } } },
    });

    const students = new Map<string, (typeof enrolments)[number]["student"]>();
    enrolments.forEach((row) => students.set(row.student.id, row.student));
    attempts.forEach((row) => students.set(row.student.id, row.student));

    const roster = [...students.values()].map((student) => {
      const mine = attempts.filter((row) => row.studentId === student.id);
      const submitted = mine.filter((row) => row.status === "SUBMITTED");
      const voided = mine.filter((row) => row.status === "VOIDED");
      const best = submitted.reduce<(typeof submitted)[number] | null>(
        (top, row) => (!top || (row.score ?? 0) > (top.score ?? 0) ? row : top),
        null,
      );
      const disqualified = !best && voided.length > 0 ? voided[voided.length - 1]! : null;
      const scored = best ?? disqualified;
      const bestPercent = scored ? percent(scored.score ?? 0, scored.maxScore) : null;
      return {
        student,
        attempts: mine.length,
        inProgress: mine.some((row) => row.status === "IN_PROGRESS"),
        disqualified: Boolean(disqualified),
        best: scored
          ? {
              attemptId: scored.id,
              score: scored.score,
              maxScore: scored.maxScore,
              percent: bestPercent,
              passed: disqualified ? false : item.passMark === null ? null : bestPercent! >= item.passMark,
              submittedAt: scored.submittedAt,
              autoSubmitted: scored.autoSubmitted,
              needsMarking: scored.needsMarking,
              durationSeconds: scored.submittedAt ? Math.round((scored.submittedAt.getTime() - scored.startedAt.getTime()) / 1000) : null,
              voided: Boolean(disqualified),
            }
          : null,
      };
    });
    roster.sort((a, b) => (b.best?.percent ?? -1) - (a.best?.percent ?? -1));

    const submittedAttempts = attempts.filter((row) => row.status === "SUBMITTED");
    const questions = item.questions.map((question) => {
      const answers = submittedAttempts.flatMap((row) => row.answers.filter((answer) => answer.questionId === question.id));
      const correct = answers.filter((answer) => answer.isCorrect).length;
      const markedWritten = answers.filter((answer) => answer.markedAt);
      return {
        id: question.id,
        order: question.order,
        type: question.type,
        text: question.text,
        marks: question.marks,
        averageMarks:
          question.type === "STRUCTURED" && markedWritten.length
            ? round(markedWritten.reduce((sum, answer) => sum + answer.marksAwarded, 0) / markedWritten.length)
            : null,
        answered: answers.length,
        skipped: submittedAttempts.length - answers.length,
        correctRate: question.type === "MCQ" && submittedAttempts.length ? Math.round((correct / submittedAttempts.length) * 100) : null,
        choices: question.choices.map((choice) => ({
          id: choice.id,
          text: choice.text,
          isCorrect: canSeeLiveKeys(actor) || item.closesAt <= new Date() ? choice.isCorrect : false,
          picked: answers.filter((answer) => answer.choiceId === choice.id).length,
        })),
      };
    });

    const percents = roster.flatMap((row) => (row.best ? [row.best.percent!] : []));
    const bands = [
      { label: "0–39%", min: 0, max: 40 },
      { label: "40–49%", min: 40, max: 50 },
      { label: "50–59%", min: 50, max: 60 },
      { label: "60–69%", min: 60, max: 70 },
      { label: "70–79%", min: 70, max: 80 },
      { label: "80–100%", min: 80, max: 101 },
    ].map((band) => ({ label: band.label, count: percents.filter((value) => value >= band.min && value < band.max).length }));

    const toMark = submittedAttempts
      .filter((row) => row.needsMarking)
      .map((row) => ({ attemptId: row.id, number: row.number, submittedAt: row.submittedAt, student: row.student }));
    return {
      assessment: item,
      roster,
      questions,
      toMark,
      distribution: bands,
      summary: {
        highest: percents.length ? Math.max(...percents) : null,
        lowest: percents.length ? Math.min(...percents) : null,
        median: percents.length ? [...percents].sort((a, b) => a - b)[Math.floor(percents.length / 2)]! : null,
      },
    };
  },

  /** One student's script, for marking written answers. */
  async getScript(actor: Actor, id: string, attemptId: string) {
    const paper = await this.getForStaff(actor, id);
    const attempt = await prisma.assessmentAttempt.findFirst({
      where: { id: attemptId, assessmentId: id },
      include: {
        answers: true,
        student: { select: { id: true, studentNumber: true, user: { select: { firstName: true, surname: true, email: true } } } },
      },
    });
    if (!attempt) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Script not found");
    if (attempt.status !== "SUBMITTED") throw new AppError(409, "ATTEMPT_RUNNING", "This student is still writing");
    const answers = new Map(attempt.answers.map((answer) => [answer.questionId, answer]));
    return {
      attempt: {
        id: attempt.id,
        number: attempt.number,
        submittedAt: attempt.submittedAt,
        autoSubmitted: attempt.autoSubmitted,
        score: attempt.score,
        maxScore: attempt.maxScore,
        needsMarking: attempt.needsMarking,
        markedAt: attempt.markedAt,
      },
      student: attempt.student,
      sections: paper.sections,
      questions: paper.questions.map((question) => {
        const answer = answers.get(question.id);
        return {
          id: question.id,
          order: question.order,
          sectionId: question.sectionId,
          type: question.type,
          text: question.text,
          marks: question.marks,
          answerGuide: question.answerGuide,
          answerLines: resolveAnswerLines(question.type, question.marks, question.answerLines),
          choices: question.choices.map((choice) => ({ id: choice.id, text: choice.text, isCorrect: choice.isCorrect })),
          answer: answer
            ? {
                choiceId: answer.choiceId,
                text: answer.textAnswer,
                isCorrect: answer.isCorrect,
                marksAwarded: answer.marksAwarded,
                feedback: answer.feedback,
                markedAt: answer.markedAt,
              }
            : null,
        };
      }),
    };
  },

  /** Saves the lecturer's marks for written answers, then re-totals the script. */
  async markScript(actor: Actor, id: string, attemptId: string, marks: { questionId: string; marksAwarded: number; feedback: string | null }[]) {
    const paper = await requireAssessment(id);
    await assertCanAuthor(actor, paper.courseId);
    const attempt = await prisma.assessmentAttempt.findFirst({ where: { id: attemptId, assessmentId: id }, select: { id: true, status: true, needsMarking: true, studentId: true } });
    if (!attempt) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Script not found");
    if (attempt.status !== "SUBMITTED") throw new AppError(409, "ATTEMPT_RUNNING", "This student is still writing");
    const questions = new Map(paper.questions.map((question) => [question.id, question]));
    for (const row of marks) {
      const question = questions.get(row.questionId);
      if (!question) throw new AppError(400, "INVALID_QUESTION", "A question does not belong to this paper");
      if (question.type !== "STRUCTURED") throw new AppError(400, "AUTO_MARKED", `Question ${question.order} is multiple choice and is marked automatically`);
      if (row.marksAwarded > question.marks) {
        throw new AppError(400, "TOO_MANY_MARKS", `Question ${question.order} is worth at most ${question.marks} mark${question.marks === 1 ? "" : "s"}`);
      }
    }
    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      for (const row of marks) {
        await tx.assessmentAnswer.upsert({
          where: { attemptId_questionId: { attemptId, questionId: row.questionId } },
          create: { attemptId, questionId: row.questionId, marksAwarded: row.marksAwarded, feedback: row.feedback, markedAt: now },
          update: { marksAwarded: row.marksAwarded, feedback: row.feedback, markedAt: now },
        });
      }
      const scored = await rescore(tx, attemptId);
      return tx.assessmentAttempt.update({
        where: { id: attemptId },
        data: { markedAt: scored.needsMarking ? null : now, markedById: actor.id },
      });
    });
    audit(actor, "assessment.mark-script", id, `Marked ${marks.length} written answer(s) on "${paper.title}"`);
    if (attempt.needsMarking && !updated.needsMarking && resultsVisible(paper)) {
      const student = await prisma.student.findUnique({ where: { id: attempt.studentId }, select: { userId: true } });
      notifyLater(
        { users: [student?.userId] },
        { title: `${paper.kind === "EXAM" ? "Exam" : "Quiz"} marked`, message: `Your ${paperName(paper)} has been marked. See your score and the lecturer's comments.`, entityType: "assessment", entityId: id, href: "/portal/student/quizzes-and-exams" },
      );
    }
    return this.getScript(actor, id, attemptId);
  },

  // ------------------------------------------------------
  // Students
  // ------------------------------------------------------

  async listForStudent(userId: string, query: Pick<ListQuery, "kind" | "courseId">) {
    const student = await requireStudentForUser(userId);
    if (student.status !== "ACTIVE") throw new AppError(403, "STUDENT_INACTIVE", "Your student record is not active");
    const enrolments = await prisma.enrollment.findMany({
      where: { studentId: student.id, status: "ACTIVE" },
      select: { courseId: true },
    });
    const courseIds = enrolments.map((row) => row.courseId);
    await finalizeExpired({ studentId: student.id });
    const rows = await prisma.assessment.findMany({
      where: {
        status: "APPROVED",
        courseId: query.courseId ? { in: courseIds.filter((value) => value === query.courseId) } : { in: courseIds },
        ...(query.kind ? { kind: query.kind } : {}),
      },
      include: {
        course: { select: { id: true, code: true, title: true } },
        _count: { select: { questions: true } },
        attempts: { where: { studentId: student.id }, orderBy: { number: "asc" } },
      },
      orderBy: { opensAt: "asc" },
    });
    return rows.map(({ attempts, ...row }) => studentSummary(row, attempts));
  },

  async getForStudent(userId: string, id: string) {
    const student = await requireStudentForUser(userId);
    if (student.status !== "ACTIVE") throw new AppError(403, "STUDENT_INACTIVE", "Your student record is not active");
    const row = await requireStudentAssessment(student.id, id);
    await finalizeExpired({ studentId: student.id, assessmentId: id });
    const attempts = await prisma.assessmentAttempt.findMany({ where: { studentId: student.id, assessmentId: id }, orderBy: { number: "asc" } });
    return studentSummary(row, attempts);
  },

  startAttempt(userId: string, id: string, ctx: SittingContext) {
    return sittingService.startAttempt(userId, id, ctx);
  },

  getAttempt(userId: string, attemptId: string, ctx: SittingContext, index?: number) {
    return sittingService.getAttempt(userId, attemptId, ctx, index);
  },

  saveAnswers(userId: string, attemptId: string, answers: AnswerInput[], ctx: SittingContext) {
    return sittingService.saveAnswers(userId, attemptId, answers, ctx);
  },

  async submitAttempt(userId: string, attemptId: string, answers: AnswerInput[], ctx: SittingContext) {
    const view = await sittingService.submitAttempt(userId, attemptId, answers, ctx);
    const paper = await prisma.assessment.findUnique({ where: { id: view.assessment.id }, include: listInclude });
    if (paper && view.attempt.status === "SUBMITTED") {
      notifyLater(
        { users: [userId] },
        { title: "Attempt submitted", message: `Your attempt at the ${paperName(paper)} was submitted${view.attempt.autoSubmitted ? " automatically when time ran out" : ""}.`, entityType: "assessment-attempt", entityId: view.attempt.id, href: "/portal/student/quizzes-and-exams" },
      );
    }
    return view;
  },

  exitAttempt(userId: string, attemptId: string, ctx: SittingContext) {
    return sittingService.exitAttempt(userId, attemptId, ctx);
  },

  heartbeat(userId: string, attemptId: string, ctx: SittingContext) {
    return sittingService.heartbeat(userId, attemptId, ctx);
  },

  navigate(userId: string, attemptId: string, index: number, ctx: SittingContext) {
    return sittingService.navigate(userId, attemptId, index, ctx);
  },

  recordEvent(userId: string, attemptId: string, type: string, meta: never, ctx: SittingContext) {
    return sittingService.recordEvent(userId, attemptId, type, meta, ctx);
  },

  snapshot(userId: string, attemptId: string, file: Express.Multer.File, kind: string, ctx: SittingContext) {
    return sittingService.saveSnapshot(userId, attemptId, file, kind, ctx);
  },

  async invigilate(actor: Actor, id: string) {
    const paper = await requireAssessment(id);
    await assertCanAuthor(actor, paper.courseId);
    await finalizeExpired({ assessmentId: id });
    const attempts = await prisma.assessmentAttempt.findMany({
      where: { assessmentId: id, status: "IN_PROGRESS" },
      include: {
        student: { select: { id: true, studentNumber: true, user: { select: { firstName: true, surname: true, profileImageStorageKey: true } } } },
        integrityEvents: { orderBy: { createdAt: "desc" }, take: 20 },
        snapshots: { orderBy: { createdAt: "desc" }, take: 8 },
      },
    });
    return {
      assessment: { id: paper.id, title: paper.title, kind: paper.kind, course: paper.course },
      sitters: attempts.map((attempt) => ({
        attemptId: attempt.id,
        student: attempt.student,
        startedAt: attempt.startedAt,
        dueAt: attempt.dueAt,
        lastHeartbeatAt: attempt.lastHeartbeatAt,
        leaveCount: attempt.leaveCount,
        flagged: attempt.flagged,
        flagReason: attempt.flagReason,
        identityStorageKey: attempt.identityStorageKey,
        ipAddress: attempt.ipAddress,
        events: attempt.integrityEvents,
        snapshots: attempt.snapshots,
      })),
    };
  },

  async unlockAttempt(actor: Actor, id: string, attemptId: string, ctx: SittingContext) {
    const paper = await requireAssessment(id);
    await assertCanAuthor(actor, paper.courseId);
    const attempt = await prisma.assessmentAttempt.findFirst({ where: { id: attemptId, assessmentId: id } });
    if (!attempt) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Attempt not found");
    await unlockSitting(attemptId, ctx.sessionId ?? attempt.sessionId, ctx.ipAddress);
    audit(actor, "assessment.unlock", id, `Unlocked sitting ${attemptId}`);
    return this.invigilate(actor, id);
  },

  async disqualifyAttempt(actor: Actor, id: string, attemptId: string, reason: string | null) {
    const paper = await requireAssessment(id);
    await assertCanAuthor(actor, paper.courseId);
    const attempt = await prisma.assessmentAttempt.findFirst({ where: { id: attemptId, assessmentId: id } });
    if (!attempt) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Attempt not found");
    if (attempt.status !== "IN_PROGRESS") throw new AppError(409, "ATTEMPT_SUBMITTED", "This sitting has already ended");
    await voidAttempt(attemptId, "STAFF", actor.id);
    if (reason) await prisma.assessmentAttempt.update({ where: { id: attemptId }, data: { flagReason: reason.slice(0, 255) } });
    audit(actor, "assessment.disqualify", id, `Disqualified sitting ${attemptId}`);
    return this.invigilate(actor, id);
  },
};

// ------------------------------------------------------
// Student helpers
// ------------------------------------------------------

async function requireStudentAssessment(studentId: string, id: string) {
  const row = await prisma.assessment.findUnique({
    where: { id },
    include: { course: { select: { id: true, code: true, title: true } }, _count: { select: { questions: true } } },
  });
  if (!row || row.status !== "APPROVED") throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Quiz or exam not found");
  const enrolled = await prisma.enrollment.findFirst({
    where: { studentId, courseId: row.courseId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!enrolled) throw new AppError(403, "NOT_ENROLLED", "You are not enrolled in this course");
  return row;
}

async function requireOwnAttempt(studentId: string, attemptId: string) {
  const attempt = await prisma.assessmentAttempt.findUnique({ where: { id: attemptId }, include: { answers: true } });
  if (!attempt || attempt.studentId !== studentId) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Attempt not found");
  return attempt;
}

async function writeAnswers(attemptId: string, assessmentId: string, answers: AnswerInput[]) {
  const questions = await prisma.assessmentQuestion.findMany({
    where: { assessmentId, id: { in: answers.map((row) => row.questionId) } },
    select: { id: true, type: true, choices: { select: { id: true } } },
  });
  const valid = new Map(questions.map((question) => [question.id, { type: question.type, choices: new Set(question.choices.map((choice) => choice.id)) }]));
  for (const answer of answers) {
    const question = valid.get(answer.questionId);
    if (!question) throw new AppError(400, "INVALID_QUESTION", "One of the questions doesn't belong to this paper");
    if (question.type === "MCQ" && answer.choiceId && !question.choices.has(answer.choiceId)) {
      throw new AppError(400, "INVALID_CHOICE", "One of the answers doesn't belong to its question");
    }
  }
  const now = new Date();
  await prisma.$transaction(
    answers.map((answer) => {
      const written = valid.get(answer.questionId)!.type === "STRUCTURED";
      const text = written ? (answer.text ?? "").trim() : "";
      const value = written ? text || null : (answer.choiceId ?? null);
      if (!value) return prisma.assessmentAnswer.deleteMany({ where: { attemptId, questionId: answer.questionId } });
      const data = written ? { textAnswer: text, choiceId: null } : { choiceId: value, textAnswer: null };
      return prisma.assessmentAnswer.upsert({
        where: { attemptId_questionId: { attemptId, questionId: answer.questionId } },
        create: { attemptId, questionId: answer.questionId, ...data },
        update: { ...data, answeredAt: now },
      });
    }),
  );
}

type StudentRow = Prisma.AssessmentGetPayload<{
  include: { course: { select: { id: true; code: true; title: true } }; _count: { select: { questions: true } } };
}>;
type AttemptRow = Prisma.AssessmentAttemptGetPayload<object>;

function studentSummary(row: StudentRow, attempts: AttemptRow[]) {
  const visible = resultsVisible(row);
  const submitted = attempts.filter((attempt) => attempt.status === "SUBMITTED" || attempt.status === "VOIDED");
  const best = submitted.reduce<AttemptRow | null>((top, attempt) => (!top || (attempt.score ?? 0) > (top.score ?? 0) ? attempt : top), null);
  const running = attempts.find((attempt) => attempt.status === "IN_PROGRESS");
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    instructions: row.instructions,
    course: row.course,
    opensAt: row.opensAt,
    closesAt: row.closesAt,
    durationMinutes: row.durationMinutes,
    maxAttempts: row.maxAttempts,
    passMark: row.passMark,
    totalMarks: row.totalMarks,
    questionCount: row._count.questions,
    securityMode: row.securityMode,
    requireCamera: true,
    phase: phaseOf(row),
    attemptsUsed: attempts.length,
    attemptsLeft: Math.max(0, row.maxAttempts - attempts.length),
    inProgressAttemptId: running?.id ?? null,
    inProgressDueAt: running?.dueAt ?? null,
    lastAttemptId: submitted.at(-1)?.id ?? null,
    attempts: submitted.map((attempt) => ({
      id: attempt.id,
      number: attempt.number,
      startedAt: attempt.startedAt,
      submittedAt: attempt.submittedAt,
      autoSubmitted: attempt.autoSubmitted,
      percent: visible && !attempt.needsMarking ? percent(attempt.score ?? 0, attempt.maxScore) : null,
      needsMarking: attempt.needsMarking,
    })),
    resultsVisible: visible && !best?.needsMarking,
    resultsMessage:
      submitted.length && best?.needsMarking
        ? "Your written answers are being marked by your lecturer."
        : submitted.length && !visible
          ? releaseMessage(row)
          : null,
    best:
      best && (best.status === "VOIDED" || (visible && !best.needsMarking))
        ? {
            attemptId: best.id,
            score: best.status === "VOIDED" ? 0 : best.score,
            maxScore: best.maxScore,
            percent: best.status === "VOIDED" ? 0 : percent(best.score ?? 0, best.maxScore),
            passed: best.status === "VOIDED" ? false : row.passMark === null ? null : percent(best.score ?? 0, best.maxScore) >= row.passMark,
            voided: best.status === "VOIDED",
          }
        : null,
  };
}
