import { z } from "zod";

const uuid = z.uuid();
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((value) => value || null);
const when = z.string().pipe(z.coerce.date());

export const kindEnum = z.enum(["QUIZ", "EXAM"]);
export const statusEnum = z.enum(["DRAFT", "PENDING_APPROVAL", "CHANGES_REQUESTED", "APPROVED", "ARCHIVED"]);

const choiceInput = z.object({
  text: z.string().trim().min(1, "Every answer choice needs text").max(1000),
  isCorrect: z.boolean().default(false),
});

const questionInput = z
  .object({
    text: z.string().trim().min(1, "Every question needs text").max(5000),
    marks: z.number().min(0.5, "A question is worth at least 0.5 marks").max(1000).multipleOf(0.5),
    explanation: optionalText(3000),
    choices: z.array(choiceInput).min(2, "Give each question at least two choices").max(8, "Use at most eight choices"),
  })
  .refine((question) => question.choices.filter((choice) => choice.isCorrect).length === 1, {
    message: "Mark exactly one correct answer for each question",
    path: ["choices"],
  });

export const assessmentInput = z
  .object({
    courseId: uuid,
    kind: kindEnum.default("QUIZ"),
    title: z.string().trim().min(2).max(200),
    instructions: optionalText(10000),
    durationMinutes: z.number().int().min(1).max(600).optional().nullable(),
    opensAt: when,
    closesAt: when,
    maxAttempts: z.number().int().min(1).max(10).default(1),
    passMark: z.number().int().min(0).max(100).optional().nullable(),
    shuffleQuestions: z.boolean().default(false),
    shuffleChoices: z.boolean().default(false),
    resultsRelease: z.enum(["IMMEDIATE", "AFTER_CLOSE", "MANUAL"]).optional(),
    showAnswers: z.boolean().default(true),
    questions: z.array(questionInput).max(200).default([]),
  })
  .refine((input) => input.closesAt > input.opensAt, { message: "The closing time must be after the opening time", path: ["closesAt"] });

export type AssessmentInput = z.infer<typeof assessmentInput>;

export const idSchema = z.object({ params: z.object({ id: uuid }) });

export const listSchema = z.object({
  query: z.object({
    courseId: uuid.optional(),
    kind: kindEnum.optional(),
    status: statusEnum.optional(),
    search: z.string().trim().max(80).optional(),
  }),
});
export type ListQuery = z.infer<typeof listSchema>["query"];

export const createSchema = z.object({ body: assessmentInput });
export const updateSchema = z.object({ params: z.object({ id: uuid }), body: assessmentInput });
export const noteSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ note: optionalText(2000) }).default({ note: null }),
});
export const requestChangesSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ note: z.string().trim().min(3, "Tell the lecturer what to change").max(2000) }),
});
export const extendSchema = z.object({ params: z.object({ id: uuid }), body: z.object({ closesAt: when }) });
export const answerKeySchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    answers: z.array(z.object({ questionId: uuid, choiceId: uuid })).min(1, "Choose at least one correct answer").max(200),
  }),
});
export const archiveSchema = z.object({ params: z.object({ id: uuid }), body: z.object({ archived: z.boolean().default(true) }) });

const answerInput = z.object({ questionId: uuid, choiceId: uuid.nullable() });
export const answersSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ answers: z.array(answerInput).max(200).default([]) }).default({ answers: [] }),
});
