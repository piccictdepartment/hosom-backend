import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import type { Prisma, Role } from "../../generated/prisma/client.js";
import { assertCourseTeachingAccess, isAcademicOversightRole, requireCourse } from "../../utils/courseAccess.js";
import { resolveAnswerLines } from "../assessments/answerLines.js";

/**
 * Question bank: questions a course's lecturers write ahead of time and reuse when setting quizzes and exams.
 * Items belong to a course and are shared by everyone who teaches it (and by academic leadership).
 */

const AUTHORS = ["LECTURER", "HEAD_OF_PROGRAMS", "SYSTEM_ADMIN"] as const;
const uuid = z.uuid();
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((value) => value || null);

const itemFields = z
  .object({
    courseId: uuid,
    type: z.enum(["MCQ", "STRUCTURED"]).default("MCQ"),
    text: z.string().trim().min(1, "Write the question").max(5000),
    marks: z.number().min(0.5, "A question is worth at least 0.5 marks").max(1000).multipleOf(0.5),
    explanation: optionalText(3000),
    answerGuide: optionalText(10000),
    answerLines: z.number().int().min(2).max(40).optional().nullable(),
    choices: z
      .array(z.object({ text: z.string().trim().min(1, "Every answer choice needs text").max(1000), isCorrect: z.boolean().default(false) }))
      .max(8, "Use at most eight choices")
      .default([]),
    topic: optionalText(120),
    difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional().nullable(),
  })
  .superRefine((item, ctx) => {
    if (item.type !== "MCQ") return;
    if (item.choices.length < 2) ctx.addIssue({ code: "custom", message: "Give a multiple-choice question at least two choices", path: ["choices"] });
    if (item.choices.filter((choice) => choice.isCorrect).length !== 1) {
      ctx.addIssue({ code: "custom", message: "Mark exactly one correct answer", path: ["choices"] });
    }
  });
type ItemInput = z.infer<typeof itemFields>;

const listSchema = z.object({
  query: z.object({
    courseId: uuid.optional(),
    type: z.enum(["MCQ", "STRUCTURED"]).optional(),
    topic: z.string().trim().max(120).optional(),
    difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional(),
    search: z.string().trim().max(120).optional(),
  }),
});
const createSchema = z.object({ body: itemFields });
const bulkSchema = z.object({ body: z.object({ items: z.array(itemFields).min(1).max(200) }) });
const updateSchema = z.object({ params: z.object({ id: uuid }), body: itemFields });
const idSchema = z.object({ params: z.object({ id: uuid }) });
const usedSchema = z.object({ body: z.object({ ids: z.array(uuid).min(1).max(200) }) });

type Actor = { id: string; role: Role };
const actorOf = (req: Request): Actor => ({ id: req.user!.id, role: req.user!.role });

const include = {
  course: { select: { id: true, code: true, title: true } },
  createdBy: { select: { id: true, firstName: true, surname: true } },
} satisfies Prisma.QuestionBankItemInclude;

function dataOf(input: ItemInput) {
  const mcq = input.type === "MCQ";
  return {
    courseId: input.courseId,
    type: input.type,
    text: input.text,
    marks: input.marks,
    explanation: input.explanation,
    answerGuide: mcq ? null : input.answerGuide,
    answerLines: resolveAnswerLines(input.type, input.marks, input.answerLines),
    choices: mcq ? input.choices.map((choice) => ({ text: choice.text, isCorrect: choice.isCorrect })) : [],
    topic: input.topic,
    difficulty: input.difficulty ?? null,
  };
}

/** Courses whose bank this user may read and change. */
async function courseScope(actor: Actor): Promise<Prisma.QuestionBankItemWhereInput> {
  if (isAcademicOversightRole(actor.role)) return {};
  if (actor.role === "LECTURER") {
    const rows = await prisma.courseLecturer.findMany({ where: { lecturerId: actor.id }, select: { courseId: true } });
    return { courseId: { in: rows.map((row) => row.courseId) } };
  }
  throw new AppError(403, "FORBIDDEN", "You do not have access to the question bank");
}

async function requireItem(actor: Actor, id: string) {
  const item = await prisma.questionBankItem.findUnique({ where: { id }, include });
  if (!item) throw new AppError(404, "BANK_ITEM_NOT_FOUND", "Question not found in the bank");
  await assertCourseTeachingAccess(actor.id, actor.role, item.courseId);
  return item;
}

const list: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listSchema>;
  const scope = await courseScope(actorOf(req));
  const where: Prisma.QuestionBankItemWhereInput = {
    ...scope,
    ...(query.type ? { type: query.type } : {}),
    ...(query.topic ? { topic: query.topic } : {}),
    ...(query.difficulty ? { difficulty: query.difficulty } : {}),
    ...(query.search ? { OR: [{ text: { contains: query.search } }, { topic: { contains: query.search } }] } : {}),
  };
  if (query.courseId) where.AND = [{ courseId: query.courseId }];
  const items = await prisma.questionBankItem.findMany({ where, include, orderBy: [{ updatedAt: "desc" }], take: 1000 });
  const topics = await prisma.questionBankItem.findMany({
    where: { ...scope, ...(query.courseId ? { courseId: query.courseId } : {}), topic: { not: null } },
    select: { topic: true },
    distinct: ["topic"],
    orderBy: { topic: "asc" },
  });
  sendSuccess(res, {
    items: items.map((item) => ({ ...item, answerLines: resolveAnswerLines(item.type, item.marks, item.answerLines) })),
    topics: topics.map((row) => row.topic!),
  });
};

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createSchema>;
  const actor = actorOf(req);
  await requireCourse(body.courseId);
  await assertCourseTeachingAccess(actor.id, actor.role, body.courseId);
  const item = await prisma.questionBankItem.create({ data: { ...dataOf(body), createdById: actor.id }, include });
  sendSuccess(res, { ...item, answerLines: resolveAnswerLines(item.type, item.marks, item.answerLines) }, 201);
};

/** Saves several questions at once (e.g. a whole paper). Questions already in that course's bank are skipped. */
const bulk: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof bulkSchema>;
  const actor = actorOf(req);
  const courseIds = [...new Set(body.items.map((item) => item.courseId))];
  for (const courseId of courseIds) {
    await requireCourse(courseId);
    await assertCourseTeachingAccess(actor.id, actor.role, courseId);
  }
  const existing = await prisma.questionBankItem.findMany({ where: { courseId: { in: courseIds } }, select: { courseId: true, text: true } });
  const seen = new Set(existing.map((row) => `${row.courseId}|${row.text.trim().toLowerCase()}`));
  const fresh = body.items.filter((item) => {
    const key = `${item.courseId}|${item.text.trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  await prisma.$transaction(fresh.map((item) => prisma.questionBankItem.create({ data: { ...dataOf(item), createdById: actor.id } })));
  sendSuccess(res, { saved: fresh.length, skipped: body.items.length - fresh.length }, 201);
};

const update: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateSchema>;
  const actor = actorOf(req);
  await requireItem(actor, params.id);
  if (body.courseId) await assertCourseTeachingAccess(actor.id, actor.role, body.courseId);
  const item = await prisma.questionBankItem.update({ where: { id: params.id }, data: dataOf(body), include });
  sendSuccess(res, { ...item, answerLines: resolveAnswerLines(item.type, item.marks, item.answerLines) });
};

const remove: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  await requireItem(actorOf(req), params.id);
  await prisma.questionBankItem.delete({ where: { id: params.id } });
  sendSuccess(res, { id: params.id });
};

/** Counts how often questions are pulled into papers, so popular ones surface. */
const markUsed: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof usedSchema>;
  const scope = await courseScope(actorOf(req));
  const result = await prisma.questionBankItem.updateMany({ where: { ...scope, id: { in: body.ids } }, data: { timesUsed: { increment: 1 } } });
  sendSuccess(res, { updated: result.count });
};

export const questionBankRouter = Router();
questionBankRouter.use(authenticate, authorize(...AUTHORS));
questionBankRouter.get("/", validate(listSchema), list);
questionBankRouter.post("/", validate(createSchema), create);
questionBankRouter.post("/bulk", validate(bulkSchema), bulk);
questionBankRouter.post("/used", validate(usedSchema), markUsed);
questionBankRouter.put("/:id", validate(updateSchema), update);
questionBankRouter.delete("/:id", validate(idSchema), remove);
