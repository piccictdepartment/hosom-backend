
import { z } from "zod";

export const feeStructureIdSchema = z.object({
  params: z.object({
    id: z.uuid(),
  }),
});

export const generateFeeAccountsSchema = z.object({
  params: z.object({
    id: z.uuid(),
  }),
});

export const feeAccountIdSchema = z.object({
  params: z.object({
    id: z.uuid(),
  }),
});

export const feePaymentIdSchema = z.object({
  params: z.object({
    id: z.uuid(),
  }),
});

export const listFeeStructuresSchema = z.object({
  query: z.object({
    search: z.string().trim().min(1).max(100).optional(),
    academicPeriodId: z.uuid().optional(),
    programId: z.uuid().optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  }).strict(),
});

export const listFeeAccountsSchema = z.object({
  query: z.object({
    search: z.string().trim().min(1).max(100).optional(),
    feeStructureId: z.uuid().optional(),
    studentId: z.uuid().optional(),
    status: z.enum(["OPEN", "PAID", "OVERDUE", "CLOSED"]).optional(),
  }).strict(),
});

export const listFeePaymentsSchema = z.object({
  query: z.object({
    studentFeeAccountId: z.uuid().optional(),
    status: z.enum(["PENDING", "CONFIRMED", "REVERSED"]).optional(),
    method: z.enum([
      "CASH",
      "BANK_TRANSFER",
      "AIRTEL_MONEY",
      "TNM_MPAMBA",
      "OTHER",
    ]).optional(),
  }).strict(),
});

export const createFeeStructureSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(150),
    description: z.string().trim().max(500).optional().nullable(),
    amount: z.number().positive().finite(),
    academicPeriodId: z.uuid(),
    programId: z.uuid().optional().nullable(),
    dueDate: z.coerce.date().optional().nullable(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  }).strict(),
});

export const updateFeeStructureSchema = z.object({
  params: z.object({
    id: z.uuid(),
  }),
  body: z.object({
    name: z.string().trim().min(2).max(150).optional(),
    description: z.string().trim().max(500).optional().nullable(),
    amount: z.number().positive().finite().optional(),
    academicPeriodId: z.uuid().optional(),
    programId: z.uuid().optional().nullable(),
    dueDate: z.coerce.date().optional().nullable(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0),
});

export const createFeePaymentSchema = z.object({
  params: z.object({
    id: z.uuid(),
  }),
  body: z.object({
    amount: z.number().positive().finite(),
    method: z.enum([
      "CASH",
      "BANK_TRANSFER",
      "AIRTEL_MONEY",
      "TNM_MPAMBA",
      "OTHER",
    ]),
    reference: z.string().trim().max(100).optional().nullable(),
    paidAt: z.coerce.date().optional(),
    notes: z.string().trim().max(500).optional().nullable(),
  }).strict(),
});
