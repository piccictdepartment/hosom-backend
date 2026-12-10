import { z } from "zod";

const documentCategory = z.enum([
  "BANK_STATEMENT",
  "BUDGET",
  "FEE_SCHEDULE",
  "INVOICE",
  "PAYMENT_SUPPORT",
  "AUDIT",
  "OTHER",
]);

const reportCategory = z.enum([
  "COLLECTIONS",
  "BALANCES",
  "PAYMENT_METHODS",
  "REQUISITIONS",
]);

const reportPeriod = {
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
};

export const listFinanceDocumentsSchema = z.object({
  query: z.object({
    category: documentCategory.optional(),
    status: z.enum(["ACTIVE", "ARCHIVED"]).default("ACTIVE"),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }).strict(),
});

export const createFinanceDocumentSchema = z.object({
  body: z.object({
    title: z.string().trim().min(2).max(180),
    description: z.string().trim().max(1000).optional().nullable(),
    category: documentCategory,
  }).strict(),
});

export const financeDocumentIdSchema = z.object({
  params: z.object({ id: z.uuid() }),
});

export const financeReportListSchema = z.object({
  query: z.object({
    category: reportCategory.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }).strict(),
});

export const financeReportCategorySchema = z.object({
  params: z.object({ category: reportCategory }),
  query: z.object(reportPeriod).strict().refine(
    (value) => !value.from || !value.to || value.from <= value.to,
    { message: "The start date must be on or before the end date", path: ["from"] },
  ),
});

export const saveFinanceReportSchema = z.object({
  body: z.object({
    title: z.string().trim().min(2).max(180),
    category: reportCategory,
    ...reportPeriod,
  }).strict().refine(
    (value) => !value.from || !value.to || value.from <= value.to,
    { message: "The start date must be on or before the end date", path: ["from"] },
  ),
});
