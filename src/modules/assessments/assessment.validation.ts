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

export const questionTypeEnum = z.enum(["MCQ", "STRUCTURED"]);

/** One question. MCQ needs 2–8 choices with exactly one correct; STRUCTURED is answered in writing. */
export const questionInput = z
  .object({
    type: questionTypeEnum.default("MCQ"),
    /** Index into `sections` (0-based); omitted when the paper has no sections. */
    section: z.number().int().min(0).max(19).optional().nullable(),
    text: z.string().trim().min(1, "Every question needs text").max(5000),
    marks: z.number().min(0.5, "A question is worth at least 0.5 marks").max(1000).multipleOf(0.5),
    explanation: optionalText(3000),
    answerGuide: optionalText(10000),
    answerLines: z.number().int().min(2).max(40).optional().nullable(),
    choices: z.array(choiceInput).max(8, "Use at most eight choices").default([]),
  })
  .superRefine((question, ctx) => {
    if (question.type !== "MCQ") return;
    if (question.choices.length < 2) ctx.addIssue({ code: "custom", message: "Give each multiple-choice question at least two choices", path: ["choices"] });
    if (question.choices.filter((choice) => choice.isCorrect).length !== 1) {
      ctx.addIssue({ code: "custom", message: "Mark exactly one correct answer for each multiple-choice question", path: ["choices"] });
    }
  });

const sectionInput = z.object({
  title: z.string().trim().min(1, "Give each section a title").max(160),
  instructions: optionalText(3000),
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
    securityMode: z.enum(["STANDARD", "EXTREME"]).optional(),
    requireCamera: z.boolean().optional(),
    requireFullscreen: z.boolean().optional(),
    bindSession: z.boolean().optional(),
    bindIp: z.boolean().optional(),
    poolSize: z.number().int().min(1).max(200).optional().nullable(),
    sequentialQuestions: z.boolean().optional(),
    sections: z.array(sectionInput).max(20).default([]),
    questions: z.array(questionInput).max(200).default([]),
  })
  .refine((input) => input.closesAt > input.opensAt, { message: "The closing time must be after the opening time", path: ["closesAt"] })
  .refine((input) => input.questions.every((question) => question.section == null || question.section < input.sections.length), {
    message: "A question points at a section that doesn't exist",
    path: ["questions"],
  });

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

const answerInput = z.object({
  questionId: uuid,
  choiceId: uuid.nullable().optional(),
  /** Written answer for a structured question. */
  text: z.string().max(50_000).nullable().optional(),
});
export type AnswerInput = z.infer<typeof answerInput>;
export const answersSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ answers: z.array(answerInput).max(200).default([]) }).default({ answers: [] }),
});

export const attemptParamsSchema = z.object({ params: z.object({ id: uuid, attemptId: uuid }) });
export const attemptIndexSchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({ index: z.coerce.number().int().min(0).max(199).optional() }),
});
export const navigateSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ index: z.number().int().min(0).max(199) }),
});
export const eventSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ type: z.string().trim().min(1).max(40), meta: z.record(z.string(), z.unknown()).optional() }),
});
export const snapshotSchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({ kind: z.enum(["identity", "periodic", "leave", "submit", "exit"]).default("periodic") }),
});
export const disqualifySchema = z.object({
  params: z.object({ id: uuid, attemptId: uuid }),
  body: z.object({ reason: optionalText(255) }).default({ reason: null }),
});
export const markAttemptSchema = z.object({
  params: z.object({ id: uuid, attemptId: uuid }),
  body: z.object({
    marks: z
      .array(z.object({ questionId: uuid, marksAwarded: z.number().min(0).max(1000), feedback: optionalText(3000) }))
      .min(1)
      .max(200),
  }),
});
