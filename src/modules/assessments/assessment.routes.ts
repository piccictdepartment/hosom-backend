import { Router, type Request } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { assessmentService, type Actor } from "./assessment.service.js";
import {
  answersSchema,
  archiveSchema,
  createSchema,
  extendSchema,
  answerKeySchema,
  attemptParamsSchema,
  idSchema,
  markAttemptSchema,
  listSchema,
  noteSchema,
  requestChangesSchema,
  updateSchema,
  attemptIndexSchema,
  navigateSchema,
  eventSchema,
  snapshotSchema,
  disqualifySchema,
} from "./assessment.validation.js";
import { sittingContextOf } from "./sittingContext.js";
import { sittingRateLimit } from "../../middleware/rateLimit.js";
import { uploadThumbnailImage } from "../../middleware/upload.js";

/** Quizzes and exams (multiple choice and written answers, optionally in sections). Lecturers author, the Head of Programs approves, students sit them. */

const AUTHORS = ["LECTURER", "HEAD_OF_PROGRAMS", "SYSTEM_ADMIN"] as const;
const APPROVERS = ["HEAD_OF_PROGRAMS", "SYSTEM_ADMIN"] as const;
const STAFF = [...AUTHORS, "HEAD_OF_HOSOM", "DIRECTOR", "ADMINISTRATION", "SECRETARIAT"] as const;
const EVERYONE = [...STAFF, "STUDENT"] as const;

const actor = (req: Request): Actor => ({ id: req.user!.id, role: req.user!.role });
const input = <T extends z.ZodType>(res: { locals: Record<string, unknown> }) => res.locals.validated as z.infer<T>;

export const assessmentRouter = Router();
assessmentRouter.use(authenticate);

assessmentRouter.get("/", authorize(...EVERYONE), validate(listSchema), async (req, res) => {
  const { query } = input<typeof listSchema>(res);
  const data =
    req.user!.role === "STUDENT"
      ? await assessmentService.listForStudent(req.user!.id, query)
      : await assessmentService.listForStaff(actor(req), query);
  sendSuccess(res, data);
});

assessmentRouter.post("/", authorize(...AUTHORS), validate(createSchema), async (req, res) => {
  const { body } = input<typeof createSchema>(res);
  sendSuccess(res, await assessmentService.create(actor(req), body), 201);
});

assessmentRouter.get("/:id", authorize(...EVERYONE), validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  const data =
    req.user!.role === "STUDENT"
      ? await assessmentService.getForStudent(req.user!.id, params.id)
      : await assessmentService.getForStaff(actor(req), params.id);
  sendSuccess(res, data);
});

assessmentRouter.put("/:id", authorize(...AUTHORS), validate(updateSchema), async (req, res) => {
  const { params, body } = input<typeof updateSchema>(res);
  sendSuccess(res, await assessmentService.update(actor(req), params.id, body));
});

assessmentRouter.delete("/:id", authorize(...AUTHORS), validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  await assessmentService.remove(actor(req), params.id);
  sendSuccess(res, { deleted: true });
});

assessmentRouter.post("/:id/duplicate", authorize(...AUTHORS), validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.duplicate(actor(req), params.id), 201);
});

assessmentRouter.post("/:id/submit", authorize(...AUTHORS), validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.submitForApproval(actor(req), params.id));
});

assessmentRouter.post("/:id/withdraw", authorize(...AUTHORS), validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.withdraw(actor(req), params.id));
});

assessmentRouter.post("/:id/approve", authorize(...APPROVERS), validate(noteSchema), async (req, res) => {
  const { params, body } = input<typeof noteSchema>(res);
  sendSuccess(res, await assessmentService.approve(actor(req), params.id, body.note));
});

assessmentRouter.post("/:id/request-changes", authorize(...APPROVERS), validate(requestChangesSchema), async (req, res) => {
  const { params, body } = input<typeof requestChangesSchema>(res);
  sendSuccess(res, await assessmentService.requestChanges(actor(req), params.id, body.note));
});

assessmentRouter.post("/:id/extend", authorize(...AUTHORS), validate(extendSchema), async (req, res) => {
  const { params, body } = input<typeof extendSchema>(res);
  sendSuccess(res, await assessmentService.extend(actor(req), params.id, body.closesAt));
});

assessmentRouter.put("/:id/answer-key", authorize(...AUTHORS), validate(answerKeySchema), async (req, res) => {
  const { params, body } = input<typeof answerKeySchema>(res);
  sendSuccess(res, await assessmentService.updateAnswerKey(actor(req), params.id, body.answers));
});

assessmentRouter.post("/:id/release-results", authorize(...AUTHORS), validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.releaseResults(actor(req), params.id));
});

assessmentRouter.post("/:id/archive", authorize(...AUTHORS), validate(archiveSchema), async (req, res) => {
  const { params, body } = input<typeof archiveSchema>(res);
  sendSuccess(res, await assessmentService.archive(actor(req), params.id, body.archived));
});

assessmentRouter.get("/:id/results", authorize(...STAFF), validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.results(actor(req), params.id));
});

// Marking written (structured) answers.
assessmentRouter.get("/:id/scripts/:attemptId", authorize(...AUTHORS), validate(attemptParamsSchema), async (req, res) => {
  const { params } = input<typeof attemptParamsSchema>(res);
  sendSuccess(res, await assessmentService.getScript(actor(req), params.id, params.attemptId));
});
assessmentRouter.put("/:id/scripts/:attemptId/marks", authorize(...AUTHORS), validate(markAttemptSchema), async (req, res) => {
  const { params, body } = input<typeof markAttemptSchema>(res);
  sendSuccess(res, await assessmentService.markScript(actor(req), params.id, params.attemptId, body.marks));
});

// Students start (or resume) a sitting.
assessmentRouter.post("/:id/attempts", authorize("STUDENT"), sittingRateLimit, validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.startAttempt(req.user!.id, params.id, sittingContextOf(req)), 201);
});

assessmentRouter.get("/:id/invigilate", authorize(...AUTHORS), validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.invigilate(actor(req), params.id));
});
assessmentRouter.post("/:id/attempts/:attemptId/unlock", authorize(...AUTHORS), validate(attemptParamsSchema), async (req, res) => {
  const { params } = input<typeof attemptParamsSchema>(res);
  sendSuccess(res, await assessmentService.unlockAttempt(actor(req), params.id, params.attemptId, sittingContextOf(req)));
});
assessmentRouter.post("/:id/attempts/:attemptId/disqualify", authorize(...AUTHORS), validate(disqualifySchema), async (req, res) => {
  const { params, body } = input<typeof disqualifySchema>(res);
  sendSuccess(res, await assessmentService.disqualifyAttempt(actor(req), params.id, params.attemptId, body.reason));
});

export const attemptRouter = Router();
attemptRouter.use(authenticate, authorize("STUDENT"), sittingRateLimit);

attemptRouter.get("/:id", validate(attemptIndexSchema), async (req, res) => {
  const { params, query } = input<typeof attemptIndexSchema>(res);
  sendSuccess(res, await assessmentService.getAttempt(req.user!.id, params.id, sittingContextOf(req), query.index));
});

attemptRouter.put("/:id/answers", validate(answersSchema), async (req, res) => {
  const { params, body } = input<typeof answersSchema>(res);
  sendSuccess(res, await assessmentService.saveAnswers(req.user!.id, params.id, body.answers, sittingContextOf(req)));
});

attemptRouter.post("/:id/submit", validate(answersSchema), async (req, res) => {
  const { params, body } = input<typeof answersSchema>(res);
  sendSuccess(res, await assessmentService.submitAttempt(req.user!.id, params.id, body.answers, sittingContextOf(req)));
});

attemptRouter.post("/:id/exit", validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.exitAttempt(req.user!.id, params.id, sittingContextOf(req)));
});

attemptRouter.post("/:id/heartbeat", validate(idSchema), async (req, res) => {
  const { params } = input<typeof idSchema>(res);
  sendSuccess(res, await assessmentService.heartbeat(req.user!.id, params.id, sittingContextOf(req)));
});

attemptRouter.post("/:id/navigate", validate(navigateSchema), async (req, res) => {
  const { params, body } = input<typeof navigateSchema>(res);
  sendSuccess(res, await assessmentService.navigate(req.user!.id, params.id, body.index, sittingContextOf(req)));
});

attemptRouter.post("/:id/events", validate(eventSchema), async (req, res) => {
  const { params, body } = input<typeof eventSchema>(res);
  sendSuccess(res, await assessmentService.recordEvent(req.user!.id, params.id, body.type, body.meta as never, sittingContextOf(req)));
});

attemptRouter.post("/:id/snapshots", uploadThumbnailImage("file"), validate(snapshotSchema), async (req, res) => {
  const { params, query } = input<typeof snapshotSchema>(res);
  if (!req.file) throw new (await import("../../core/errors/AppError.js")).AppError(400, "FILE_REQUIRED", "Attach a camera still");
  sendSuccess(res, await assessmentService.snapshot(req.user!.id, params.id, req.file, query.kind, sittingContextOf(req)), 201);
});
