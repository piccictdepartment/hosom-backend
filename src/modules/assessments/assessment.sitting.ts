import { prisma } from "../../config/database.js";
import { sendEmail } from "../../integrations/email/mailer.js";
import { AppError } from "../../core/errors/AppError.js";
import type { Prisma, VoidReason } from "../../generated/prisma/client.js";
import { requireStudentForUser } from "../../utils/courseAccess.js";
import { storageService } from "../../integrations/storage/storage.service.js";
import { resolveAnswerLines } from "./answerLines.js";
import type { AnswerInput } from "./assessment.validation.js";
import type { SittingContext } from "./sittingContext.js";
import { forgetLock, lockMatches, normaliseIp, readLock, rememberLock } from "./sittingLock.js";

const HEARTBEAT_GRACE_MS = 180_000;
const HEARTBEAT_WRITE_MS = 12_000;

type PaperSecurity = {
  id: string;
  kind: string;
  title: string;
  courseId: string;
  createdById: string;
  closesAt: Date;
  opensAt: Date;
  durationMinutes: number | null;
  maxAttempts: number;
  shuffleQuestions: boolean;
  shuffleChoices: boolean;
  resultsRelease: string;
  showAnswers: boolean;
  resultsReleasedAt: Date | null;
  passMark: number | null;
  totalMarks: number;
  securityMode: string;
  requireCamera: boolean;
  requireFullscreen: boolean;
  bindSession: boolean;
  bindIp: boolean;
  poolSize: number | null;
  sequentialQuestions: boolean;
  status: string;
  instructions: string | null;
  course?: { id: string; code: string; title: string } | null;
};

export function isExtreme(paper: { securityMode?: string | null; kind?: string }) {
  return paper.securityMode === "EXTREME" || paper.kind === "EXAM";
}

export function isLockedSitting(paper: { kind?: string | null }) {
  return paper.kind === "QUIZ" || paper.kind === "EXAM";
}

function resultsVisible(item: { resultsRelease: string; closesAt: Date; resultsReleasedAt: Date | null }, now = new Date()) {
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
const hasWritten = (questions: { type: string }[]) => questions.some((question) => question.type === "STRUCTURED");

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

function phaseOf(item: { opensAt: Date; closesAt: Date }, now = new Date()) {
  if (now < item.opensAt) return "UPCOMING";
  if (now > item.closesAt) return "CLOSED";
  return "OPEN";
}

async function requireActiveStudent(userId: string) {
  const student = await requireStudentForUser(userId);
  if (student.status !== "ACTIVE") throw new AppError(403, "STUDENT_INACTIVE", "Your student record is not active");
  return student;
}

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
  const attempt = await prisma.assessmentAttempt.findUnique({
    where: { id: attemptId },
    include: { answers: true, drawnQuestions: { orderBy: { order: "asc" } } },
  });
  if (!attempt || attempt.studentId !== studentId) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Attempt not found");
  return attempt;
}

async function logEvent(attemptId: string, type: string, meta?: Prisma.InputJsonValue) {
  await prisma.assessmentIntegrityEvent.create({ data: { attemptId, type, meta: meta ?? undefined } });
}

function bindOf(attempt: { sessionId: string | null; ipAddress: string | null; studentId: string; dueAt: Date }, paper: PaperSecurity) {
  return {
    sessionId: attempt.sessionId,
    ip: attempt.ipAddress,
    studentId: attempt.studentId,
    dueAt: attempt.dueAt.getTime(),
    bindSession: paper.bindSession || isExtreme(paper),
    bindIp: paper.bindIp || isExtreme(paper),
  };
}

async function assertSittingLock(
  attempt: { id: string; sessionId: string | null; ipAddress: string | null; studentId: string; dueAt: Date; status: string },
  paper: PaperSecurity,
  ctx: SittingContext,
) {
  if (attempt.status !== "IN_PROGRESS") return;
  const cached = readLock(attempt.id);
  const bind = cached ?? bindOf(attempt, paper);
  if (!cached) rememberLock(attempt.id, bind);
  if ((bind.bindSession && !bind.sessionId) || (bind.bindIp && !bind.ip)) {
    const rebound = await prisma.assessmentAttempt.update({
      where: { id: attempt.id },
      data: { sessionId: ctx.sessionId ?? attempt.sessionId, ipAddress: ctx.ipAddress, lastHeartbeatAt: new Date() },
    });
    rememberLock(attempt.id, bindOf(rebound, paper));
    await logEvent(attempt.id, "REBIND", { sessionId: ctx.sessionId ?? null, ipAddress: ctx.ipAddress });
    return;
  }
  const mismatch = lockMatches(bind, ctx.sessionId, ctx.ipAddress);
  if (!mismatch) return;
  await logEvent(attempt.id, mismatch === "SESSION" ? "SESSION_MISMATCH" : "IP_MISMATCH", {
    sessionId: ctx.sessionId ?? null,
    ipAddress: ctx.ipAddress,
  });
  await prisma.assessmentAttempt.update({
    where: { id: attempt.id },
    data: { flagged: true, flagReason: mismatch === "SESSION" ? "Session changed" : "IP changed" },
  });
  throw new AppError(409, "SITTING_LOCKED", "Sitting locked. Ask your lecturer to unlock.");
}

async function voidAttempt(attemptId: string, reason: VoidReason, actorId?: string) {
  forgetLock(attemptId);
  return prisma.assessmentAttempt.update({
    where: { id: attemptId },
    data: {
      status: "VOIDED",
      score: 0,
      submittedAt: new Date(),
      voidedAt: new Date(),
      voidReason: reason,
      voidedById: actorId ?? null,
      needsMarking: false,
      flagged: true,
      flagReason: reason === "EXIT" ? "Student exited" : `Disqualified: ${reason}`,
    },
  });
}

async function finalizeAttempt(attemptId: string, auto: boolean) {
  forgetLock(attemptId);
  return prisma.$transaction(async (tx) => {
    const attempt = await tx.assessmentAttempt.findUnique({
      where: { id: attemptId },
      include: {
        answers: { include: { choice: true, question: { select: { marks: true, type: true } } } },
        drawnQuestions: { include: { question: { select: { id: true, type: true, marks: true } } } },
        assessment: { select: { totalMarks: true, questions: { select: { id: true, type: true, marks: true } } } },
      },
    });
    if (!attempt || attempt.status !== "IN_PROGRESS") return attempt;
    const paperQuestions = attempt.drawnQuestions.length
      ? attempt.drawnQuestions.map((row) => row.question)
      : attempt.assessment.questions;
    const allowed = new Set(paperQuestions.map((question) => question.id));
    let score = 0;
    for (const answer of attempt.answers) {
      if (!allowed.has(answer.questionId) || answer.question.type !== "MCQ") continue;
      const correct = Boolean(answer.choice?.isCorrect);
      const marks = correct ? answer.question.marks : 0;
      score += marks;
      await tx.assessmentAnswer.update({ where: { id: answer.id }, data: { isCorrect: correct, marksAwarded: marks } });
    }
    const now = new Date();
    const maxScore = round(paperQuestions.reduce((sum, question) => sum + question.marks, 0));
    return tx.assessmentAttempt.update({
      where: { id: attemptId },
      data: {
        status: "SUBMITTED",
        submittedAt: auto && attempt.dueAt < now ? attempt.dueAt : now,
        autoSubmitted: auto,
        score: round(score),
        maxScore,
        needsMarking: hasWritten(paperQuestions),
      },
    });
  });
}

export async function finalizeExpiredAttempts(where: Prisma.AssessmentAttemptWhereInput) {
  const expired = await prisma.assessmentAttempt.findMany({
    where: { ...where, status: "IN_PROGRESS", dueAt: { lte: new Date() } },
    select: { id: true },
  });
  for (const row of expired) await finalizeAttempt(row.id, true);
  return expired.length;
}

async function enforceHeartbeat(attempt: { id: string; status: string; lastHeartbeatAt: Date | null; assessmentId: string }, paper: PaperSecurity) {
  if (attempt.status !== "IN_PROGRESS" || !isLockedSitting(paper) || !attempt.lastHeartbeatAt) return attempt;
  if (Date.now() - attempt.lastHeartbeatAt.getTime() <= HEARTBEAT_GRACE_MS) return attempt;
  await logEvent(attempt.id, "HEARTBEAT_LOST");
  return attempt;
}

async function writeAnswers(attemptId: string, questionIds: Set<string>, answers: AnswerInput[]) {
  const questions = await prisma.assessmentQuestion.findMany({
    where: { id: { in: answers.map((row) => row.questionId) } },
    select: { id: true, type: true, choices: { select: { id: true } } },
  });
  const valid = new Map(questions.map((question) => [question.id, { type: question.type, choices: new Set(question.choices.map((choice) => choice.id)) }]));
  for (const answer of answers) {
    if (!questionIds.has(answer.questionId)) throw new AppError(400, "INVALID_QUESTION", "One of the questions doesn't belong to this paper");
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

async function paperQuestions(assessmentId: string) {
  return prisma.assessment.findUniqueOrThrow({
    where: { id: assessmentId },
    include: {
      course: { select: { id: true, code: true, title: true } },
      sections: { orderBy: { order: "asc" }, select: { id: true, order: true, title: true, instructions: true } },
      questions: { orderBy: { order: "asc" }, include: { choices: { orderBy: { order: "asc" } } } },
    },
  });
}

function orderedQuestions(
  assessment: Awaited<ReturnType<typeof paperQuestions>>,
  attempt: { id: string; drawnQuestions: { questionId: string; order: number }[] },
) {
  const drawn = attempt.drawnQuestions.length
    ? attempt.drawnQuestions
        .map((row) => assessment.questions.find((question) => question.id === row.questionId))
        .filter((question): question is (typeof assessment.questions)[number] => Boolean(question))
    : assessment.questions;
  if (!assessment.shuffleQuestions) return drawn;
  if (!assessment.sections.length) return seededShuffle(drawn, attempt.id);
  return assessment.sections
    .flatMap((section) => seededShuffle(drawn.filter((question) => question.sectionId === section.id), `${attempt.id}:${section.id}`))
    .concat(drawn.filter((question) => !question.sectionId));
}

async function retriesRemain(studentId: string, paper: { id: string; maxAttempts: number }) {
  const used = await prisma.assessmentAttempt.count({ where: { studentId, assessmentId: paper.id, status: { in: ["SUBMITTED", "VOIDED"] } } });
  return used < paper.maxAttempts;
}

export async function buildAttemptView(userId: string, attemptId: string, ctx: SittingContext, index?: number) {
  const student = await requireActiveStudent(userId);
  let attempt = await requireOwnAttempt(student.id, attemptId);
  const assessment = await paperQuestions(attempt.assessmentId);
  if (assessment.status !== "APPROVED" && assessment.status !== "ARCHIVED") {
    throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Quiz or exam not found");
  }
  await requireStudentAssessment(student.id, assessment.id).catch(async (error) => {
    if (assessment.status === "ARCHIVED" && attempt.status !== "IN_PROGRESS") return assessment;
    throw error;
  });

  if (attempt.status === "IN_PROGRESS" && attempt.dueAt.getTime() <= Date.now()) {
    await finalizeAttempt(attempt.id, true);
    attempt = await requireOwnAttempt(student.id, attemptId);
  }
  const afterBeat = await enforceHeartbeat(attempt, assessment);
  if (afterBeat && "status" in afterBeat && afterBeat.status === "VOIDED") {
    attempt = await requireOwnAttempt(student.id, attemptId);
  }

  if (attempt.status === "IN_PROGRESS") {
    await assertSittingLock(attempt, assessment, ctx);
    const last = attempt.lastHeartbeatAt?.getTime() ?? 0;
    if (Date.now() - last >= HEARTBEAT_WRITE_MS) {
      void prisma.assessmentAttempt.update({ where: { id: attempt.id }, data: { lastHeartbeatAt: new Date() } }).catch(() => undefined);
    }
  }

  const ordered = orderedQuestions(assessment, attempt);
  const selected = new Map(attempt.answers.map((answer) => [answer.questionId, answer]));
  const visible = attempt.status === "SUBMITTED" && !attempt.needsMarking && resultsVisible(assessment);
  const canRetry = await retriesRemain(student.id, assessment);
  const reveal = visible && assessment.showAnswers && !canRetry;
  const showCorrectness = visible && !canRetry;
  const liveSitting = isLockedSitting(assessment) && attempt.status === "IN_PROGRESS";
  const hidePaper = attempt.status !== "IN_PROGRESS" && !visible;
  const currentIndex = Math.max(0, Math.min(index ?? attempt.currentIndex, Math.max(0, ordered.length - 1)));
  const source = hidePaper ? [] : liveSitting ? ordered.slice(currentIndex, currentIndex + 1) : ordered;

  return {
    attempt: {
      id: attempt.id,
      number: attempt.number,
      status: attempt.status,
      startedAt: attempt.startedAt,
      dueAt: attempt.dueAt,
      submittedAt: attempt.submittedAt,
      autoSubmitted: attempt.autoSubmitted,
      voidReason: attempt.voidReason,
      flagged: attempt.flagged,
      currentIndex,
      serverNow: new Date(),
    },
    assessment: {
      id: assessment.id,
      kind: assessment.kind,
      title: assessment.title,
      instructions: assessment.instructions,
      course: assessment.course,
      totalMarks: attempt.maxScore || assessment.totalMarks,
      durationMinutes: assessment.durationMinutes,
      passMark: assessment.passMark,
      closesAt: assessment.closesAt,
      sections: assessment.sections,
      securityMode: assessment.securityMode,
      requireCamera: true,
      requireFullscreen: true,
      bindSession: assessment.bindSession || isExtreme(assessment),
      bindIp: assessment.bindIp || isExtreme(assessment),
      sequentialQuestions: assessment.sequentialQuestions || isExtreme(assessment),
    },
    sitting: liveSitting
      ? {
          questionCount: ordered.length,
          currentIndex,
          answeredIds: attempt.answers.filter((answer) => answer.choiceId || answer.textAnswer).map((answer) => answer.questionId),
          map: ordered.map((question, order) => ({
            id: question.id,
            number: order + 1,
            answered: Boolean(selected.get(question.id)?.choiceId || selected.get(question.id)?.textAnswer),
          })),
        }
      : null,
    result: visible
      ? {
          score: attempt.score,
          maxScore: attempt.maxScore,
          percent: percent(attempt.score ?? 0, attempt.maxScore),
          passed: assessment.passMark === null ? null : percent(attempt.score ?? 0, attempt.maxScore) >= assessment.passMark,
          correct: attempt.answers.filter((answer) => answer.isCorrect).length,
          answered: attempt.answers.filter((answer) => answer.choiceId || answer.textAnswer).length,
        }
      : null,
    resultsMessage:
      attempt.status === "VOIDED"
        ? "This sitting was disqualified."
        : attempt.status === "SUBMITTED" && !visible
          ? attempt.needsMarking
            ? "Your written answers are being marked by your lecturer. Your score appears once marking is done."
            : releaseMessage(assessment)
          : null,
    questions: source.map((question) => {
      const answer = selected.get(question.id);
      const number = ordered.findIndex((row) => row.id === question.id) + 1;
      const choices = assessment.shuffleChoices ? seededShuffle(question.choices, `${attempt.id}:${question.id}`) : question.choices;
      return {
        id: question.id,
        number,
        sectionId: question.sectionId,
        type: question.type,
        text: question.text,
        marks: question.marks,
        answerLines: resolveAnswerLines(question.type, question.marks, question.answerLines),
        selectedChoiceId: answer?.choiceId ?? null,
        textAnswer: answer?.textAnswer ?? null,
        choices: question.type === "MCQ" ? choices.map((choice) => ({ id: choice.id, text: choice.text, ...(reveal ? { isCorrect: choice.isCorrect } : {}) })) : [],
        ...(showCorrectness ? { marksAwarded: answer?.marksAwarded ?? 0, isCorrect: answer?.isCorrect ?? false, feedback: answer?.feedback ?? null } : {}),
        ...(reveal ? { explanation: question.explanation } : {}),
      };
    }),
  };
}

async function drawPaper(tx: Prisma.TransactionClient, assessmentId: string, attemptId: string, poolSize: number | null, shuffle: boolean) {
  const questions = await tx.assessmentQuestion.findMany({ where: { assessmentId }, orderBy: { order: "asc" }, select: { id: true, marks: true } });
  const size = poolSize && poolSize > 0 && poolSize < questions.length ? poolSize : questions.length;
  const picked = size < questions.length ? seededShuffle(questions, attemptId).slice(0, size) : questions;
  const ordered = shuffle ? seededShuffle(picked, `${attemptId}:draw`) : picked;
  if (ordered.length) {
    await tx.assessmentAttemptQuestion.createMany({
      data: ordered.map((question, order) => ({ attemptId, questionId: question.id, order: order + 1 })),
    });
  }
  return round(ordered.reduce((sum, question) => sum + question.marks, 0));
}

export const sittingService = {
  async startAttempt(userId: string, id: string, ctx: SittingContext) {
    const student = await requireActiveStudent(userId);
    const assessment = await requireStudentAssessment(student.id, id);
    await finalizeExpiredAttempts({ studentId: student.id, assessmentId: id });

    const running = await prisma.assessmentAttempt.findFirst({
      where: { studentId: student.id, assessmentId: id, status: "IN_PROGRESS" },
    });
    if (running) {
      await assertSittingLock(running, assessment, ctx);
      const timedOut = await enforceHeartbeat(running, assessment);
      if (timedOut && "status" in timedOut && timedOut.status === "VOIDED") {
        throw new AppError(409, "SITTING_DISQUALIFIED", "This sitting was disqualified after the connection was lost.");
      }
      return buildAttemptView(userId, running.id, ctx);
    }

    const phase = phaseOf(assessment);
    if (phase === "UPCOMING") throw new AppError(409, "NOT_OPEN_YET", "This paper hasn't opened yet");
    if (phase === "CLOSED") throw new AppError(409, "CLOSED", "This paper has closed");
    const used = await prisma.assessmentAttempt.count({ where: { studentId: student.id, assessmentId: id } });
    if (used >= assessment.maxAttempts) {
      throw new AppError(409, "NO_ATTEMPTS_LEFT", assessment.maxAttempts === 1 ? "You have already sat this paper" : "You have used all your attempts");
    }

    const locked = isLockedSitting(assessment);
    if (locked && !ctx.sessionId) {
      throw new AppError(401, "SESSION_REQUIRED", "Sign in again to start this sitting");
    }

    if (isExtreme(assessment) && ctx.sessionId) {
      await prisma.userSession.updateMany({
        where: { userId, revokedAt: null, id: { not: ctx.sessionId } },
        data: { revokedAt: new Date() },
      });
    }

    const now = Date.now();
    const timerEnd = assessment.durationMinutes ? now + assessment.durationMinutes * 60_000 : Infinity;
    const attempt = await prisma.$transaction(async (tx) => {
      const again = await tx.assessmentAttempt.findFirst({
        where: { studentId: student.id, assessmentId: id, status: "IN_PROGRESS" },
      });
      if (again) return again;
      const created = await tx.assessmentAttempt.create({
        data: {
          assessmentId: id,
          studentId: student.id,
          number: used + 1,
          dueAt: new Date(Math.min(timerEnd, assessment.closesAt.getTime())),
          maxScore: assessment.totalMarks,
          sessionId: ctx.sessionId ?? null,
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          lastHeartbeatAt: new Date(),
        },
      });
      const maxScore = await drawPaper(tx, id, created.id, isExtreme(assessment) ? assessment.poolSize : null, assessment.shuffleQuestions);
      return tx.assessmentAttempt.update({ where: { id: created.id }, data: { maxScore } });
    });

    rememberLock(attempt.id, bindOf(attempt, assessment));
    await logEvent(attempt.id, "START", { ipAddress: ctx.ipAddress, sessionId: ctx.sessionId ?? null });
    return buildAttemptView(userId, attempt.id, ctx);
  },

  getAttempt(userId: string, attemptId: string, ctx: SittingContext, index?: number) {
    return buildAttemptView(userId, attemptId, ctx, index);
  },

  async saveAnswers(userId: string, attemptId: string, answers: AnswerInput[], ctx: SittingContext) {
    const student = await requireActiveStudent(userId);
    const attempt = await requireOwnAttempt(student.id, attemptId);
    const paper = await prisma.assessment.findUniqueOrThrow({ where: { id: attempt.assessmentId } });
    if (attempt.status !== "IN_PROGRESS") throw new AppError(409, "ATTEMPT_SUBMITTED", "This attempt has already been submitted");
    await assertSittingLock(attempt, paper, ctx);
    if (!attempt.identityStorageKey) throw new AppError(409, "CAMERA_REQUIRED", "Capture your identity photo before answering.");
    if (attempt.dueAt.getTime() <= Date.now()) {
      await finalizeAttempt(attempt.id, true);
      throw new AppError(409, "TIME_UP", "Time is up. Your answers were submitted automatically.");
    }
    const allowed = new Set(
      (attempt.drawnQuestions.length ? attempt.drawnQuestions.map((row) => row.questionId) : (await prisma.assessmentQuestion.findMany({ where: { assessmentId: paper.id }, select: { id: true } })).map((row) => row.id)),
    );
    if (answers.length) await writeAnswers(attempt.id, allowed, answers);
    const answered = await prisma.assessmentAnswer.count({ where: { attemptId, OR: [{ choiceId: { not: null } }, { textAnswer: { not: null } }] } });
    return { saved: answers.length, answered, savedAt: new Date() };
  },

  async submitAttempt(userId: string, attemptId: string, answers: AnswerInput[], ctx: SittingContext) {
    const student = await requireActiveStudent(userId);
    const attempt = await requireOwnAttempt(student.id, attemptId);
    const paper = await prisma.assessment.findUniqueOrThrow({
      where: { id: attempt.assessmentId },
      include: { course: { select: { id: true, code: true, title: true } } },
    });
    if (attempt.status === "IN_PROGRESS") {
      await assertSittingLock(attempt, paper, ctx);
      if (answers.length) {
        const allowed = new Set(
          (attempt.drawnQuestions.length ? attempt.drawnQuestions.map((row) => row.questionId) : (await prisma.assessmentQuestion.findMany({ where: { assessmentId: paper.id }, select: { id: true } })).map((row) => row.id)),
        );
        await writeAnswers(attempt.id, allowed, answers);
      }
      const timedOut = attempt.dueAt.getTime() <= Date.now();
      if (!timedOut) {
        const questionIds = attempt.drawnQuestions.length
          ? attempt.drawnQuestions.map((row) => row.questionId)
          : (await prisma.assessmentQuestion.findMany({ where: { assessmentId: paper.id }, select: { id: true } })).map((row) => row.id);
        const answered = await prisma.assessmentAnswer.count({
          where: {
            attemptId,
            questionId: { in: questionIds },
            OR: [{ choiceId: { not: null } }, { textAnswer: { not: null } }],
          },
        });
        if (answered < questionIds.length) {
          throw new AppError(409, "ANSWERS_INCOMPLETE", "Answer every question before submitting early.");
        }
      }
      await finalizeAttempt(attempt.id, timedOut);
      await logEvent(attempt.id, timedOut ? "AUTO_SUBMIT" : "SUBMIT");
    }
    return buildAttemptView(userId, attemptId, ctx);
  },

  async exitAttempt(userId: string, attemptId: string, ctx: SittingContext) {
    return this.submitAttempt(userId, attemptId, [], ctx);
  },

  async heartbeat(userId: string, attemptId: string, ctx: SittingContext) {
    const student = await requireActiveStudent(userId);
    const attempt = await requireOwnAttempt(student.id, attemptId);
    const paper = await prisma.assessment.findUniqueOrThrow({ where: { id: attempt.assessmentId } });
    if (attempt.status !== "IN_PROGRESS") return { ok: true, status: attempt.status };
    await assertSittingLock(attempt, paper, ctx);
    const last = attempt.lastHeartbeatAt?.getTime() ?? 0;
    if (Date.now() - last >= HEARTBEAT_WRITE_MS) {
      void prisma.assessmentAttempt.update({ where: { id: attemptId }, data: { lastHeartbeatAt: new Date() } }).catch(() => undefined);
    }
    return { ok: true, status: "IN_PROGRESS", dueAt: attempt.dueAt, serverNow: new Date() };
  },

  async navigate(userId: string, attemptId: string, index: number, ctx: SittingContext) {
    const student = await requireActiveStudent(userId);
    const attempt = await requireOwnAttempt(student.id, attemptId);
    const paper = await prisma.assessment.findUniqueOrThrow({ where: { id: attempt.assessmentId } });
    if (attempt.status !== "IN_PROGRESS") throw new AppError(409, "ATTEMPT_SUBMITTED", "This attempt has already ended");
    await assertSittingLock(attempt, paper, ctx);
    await prisma.assessmentAttempt.update({ where: { id: attemptId }, data: { currentIndex: Math.max(0, index) } });
    return buildAttemptView(userId, attemptId, ctx, index);
  },

  async recordEvent(userId: string, attemptId: string, type: string, meta: Prisma.InputJsonValue | undefined, ctx: SittingContext) {
    const student = await requireActiveStudent(userId);
    const attempt = await requireOwnAttempt(student.id, attemptId);
    const paper = await prisma.assessment.findUniqueOrThrow({ where: { id: attempt.assessmentId } });
    if (attempt.status !== "IN_PROGRESS") return { ok: true };
    await assertSittingLock(attempt, paper, ctx);
    await logEvent(attemptId, type.slice(0, 40), meta);
    if (type === "LEAVE" || type === "FULLSCREEN_EXIT") {
      await prisma.assessmentAttempt.update({
        where: { id: attemptId },
        data: { leaveCount: { increment: 1 }, flagged: true, flagReason: "Left the exam room" },
      });
      void Promise.all([
        prisma.user.findUnique({ where: { id: paper.createdById }, select: { email: true, firstName: true, lastName: true } }),
        prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, email: true } }),
      ]).then(([lecturer, studentUser]) => {
        if (!lecturer?.email) return;
        const studentName = studentUser ? `${studentUser.firstName} ${studentUser.lastName}`.trim() : student.studentNumber ?? "A student";
        const eventLabel = type === "FULLSCREEN_EXIT" ? "exited fullscreen" : "left exam focus";
        return sendEmail({
          to: lecturer.email,
          subject: `[HOSOM] Exam focus alert: ${paper.title}`,
          text: `${studentName} (${student.studentNumber ?? studentUser?.email ?? attemptId}) ${eventLabel} during "${paper.title}".`,
          html: `<p><strong>Exam focus alert</strong></p><p><strong>${studentName}</strong> (${student.studentNumber ?? studentUser?.email ?? attemptId}) ${eventLabel} during <strong>${paper.title}</strong>.</p>`,
        });
      }).catch(() => undefined);
    }
    return { ok: true };
  },

  async saveSnapshot(userId: string, attemptId: string, file: Express.Multer.File, kind: string, ctx: SittingContext) {
    const student = await requireActiveStudent(userId);
    const attempt = await requireOwnAttempt(student.id, attemptId);
    const paper = await prisma.assessment.findUniqueOrThrow({ where: { id: attempt.assessmentId } });
    if (attempt.status !== "IN_PROGRESS") throw new AppError(409, "ATTEMPT_SUBMITTED", "This attempt has already ended");
    await assertSittingLock(attempt, paper, ctx);
    const stored = await storageService.saveFile(file, "proctoring");
    await prisma.assessmentSnapshot.create({
      data: { attemptId, storageKey: stored.storageKey, kind: kind.slice(0, 20) },
    });
    if (kind === "identity") {
      await prisma.assessmentAttempt.update({ where: { id: attemptId }, data: { identityStorageKey: stored.storageKey } });
    }
    return { storageKey: stored.storageKey, url: stored.url };
  },
};

export async function unlockSitting(attemptId: string, sessionId: string | null, ipAddress: string | null) {
  const attempt = await prisma.assessmentAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt) throw new AppError(404, "ATTEMPT_NOT_FOUND", "Attempt not found");
  const ip = normaliseIp(ipAddress);
  const updated = await prisma.assessmentAttempt.update({
    where: { id: attemptId },
    data: {
      status: attempt.status === "VOIDED" && attempt.voidReason !== "EXIT" && attempt.dueAt > new Date() ? "IN_PROGRESS" : attempt.status,
      sessionId: null,
      ipAddress: null,
      lastHeartbeatAt: new Date(),
      voidedAt: attempt.voidReason === "EXIT" ? attempt.voidedAt : null,
      voidReason: attempt.voidReason === "EXIT" ? attempt.voidReason : null,
      flagged: false,
      flagReason: null,
    },
  });
  const paper = await prisma.assessment.findUniqueOrThrow({ where: { id: attempt.assessmentId } });
  rememberLock(attemptId, bindOf(updated, paper));
  await logEvent(attemptId, "UNLOCK", { sessionId, ipAddress: ip });
  return updated;
}

export { voidAttempt, finalizeAttempt };
