import { z } from "zod";
import { RecordStatus, Role } from "../../generated/prisma/client.js";

const CATEGORY_MAP: Record<string, "BOARD_DECISIONS" | "POLICY" | "SYLLABUS" | "MINUTES" | "OTHER"> = {
  BOARD_DECISIONS: "BOARD_DECISIONS",
  "BOARD-DECISIONS": "BOARD_DECISIONS",
  "BOARD-DESCISIONS": "BOARD_DECISIONS",
  "BOARD DECISIONS": "BOARD_DECISIONS",
  POLICY: "POLICY",
  SYLLABUS: "SYLLABUS",
  MINUTES: "MINUTES",
  OTHER: "OTHER",
};

const recordCategorySchema = z.preprocess((val) => {
  if (typeof val === "string") {
    return CATEGORY_MAP[val.trim().toUpperCase()] ?? val;
  }
  return val;
}, z.enum(["BOARD_DECISIONS", "POLICY", "SYLLABUS", "MINUTES", "OTHER"]));

function parseStringArray(val: unknown): unknown {
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return val;
      }
    }
    return trimmed
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return val;
}

const departmentsSchema = z.preprocess(
  parseStringArray,
  z.array(z.nativeEnum(Role)).min(1, "At least one department is required"),
);

const tagsSchema = z.preprocess(
  (val) => (val === undefined || val === null ? [] : parseStringArray(val)),
  z.array(z.string().trim().min(1).max(60)).default([]),
);

export const createRecordSchema = z.object({
  body: z
    .object({
      title: z.string().trim().min(1, "Title is required").max(255),
      category: recordCategorySchema,
      otherCategory: z.string().trim().min(1).max(120).optional(),
      departments: departmentsSchema,
      description: z.string().trim().min(1, "Description is required"),
      tags: tagsSchema,
    })
    .superRefine((data, ctx) => {
      if (data.category === "OTHER" && !data.otherCategory) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["otherCategory"],
          message: "Please specify the category when 'Other' is selected",
        });
      }
    }),
});

export const listRecordsSchema = z.object({
  query: z.object({
    category: recordCategorySchema.optional(),
    department: z.nativeEnum(Role).optional(),
    status: z.nativeEnum(RecordStatus).optional(),
    search: z.string().trim().min(1).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const recordIdSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid record ID"),
  }),
});

export const keepRecordDocumentSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid record ID"),
    documentId: z.string().uuid("Invalid document ID"),
  }),
});

export const recordDocumentIdSchema = z.object({
  params: z.object({ documentId: z.string().uuid("Invalid document ID") }),
});

export const updateRecordSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid record ID"),
  }),
  body: z
    .object({
      title: z.string().trim().min(1, "Title is required").max(255).optional(),
      category: recordCategorySchema.optional(),
      otherCategory: z.string().trim().min(1).max(120).optional().nullable(),
      departments: departmentsSchema.optional(),
      description: z.string().trim().min(1, "Description is required").optional(),
      tags: tagsSchema.optional(),
    })
    .superRefine((data, ctx) => {
      if (data.category === "OTHER" && !data.otherCategory) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["otherCategory"],
          message: "Please specify the category when 'Other' is selected",
        });
      }
    }),
});

export const sendRecordSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid record ID"),
  }),
  body: z.object({
    note: z.string().trim().max(2000).optional(),
  }),
});

export const headOfHosomReviewSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid record ID"),
  }),
  body: z
    .object({
      action: z.enum(["FORWARD_TO_DIRECTOR", "REVERT_TO_ADMIN"]),
      note: z.string().trim().max(2000).optional(),
    })
    .superRefine((data, ctx) => {
      if (data.action === "REVERT_TO_ADMIN" && !data.note) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["note"],
          message: "A note is required when reverting a record back to Administration",
        });
      }
    }),
});

export const directorReviewSchema = z.object({
  params: z.object({
    id: z.string().uuid("Invalid record ID"),
  }),
  body: z
    .object({
      action: z.enum(["APPROVE", "REJECT", "REVERT_TO_HEAD_OF_HOSOM"]),
      note: z.string().trim().max(2000).optional(),
    })
    .superRefine((data, ctx) => {
      if (
        (data.action === "REJECT" || data.action === "REVERT_TO_HEAD_OF_HOSOM") &&
        !data.note
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["note"],
          message: "A note is required when rejecting or reverting a record",
        });
      }
    }),
});
