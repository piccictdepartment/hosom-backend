
import { z } from "zod";

const feeCategory = z.enum([
  "TUITION",
  "REGISTRATION",
  "EXAMINATION",
  "LIBRARY",
  "ACCOMMODATION",
  "OTHER",
]);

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
    category: feeCategory.optional(),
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
    category: feeCategory.default("OTHER"),
    amount: z.number().positive().finite(),
    academicPeriodId: z.uuid(),
    programId: z.uuid().optional().nullable(),
    studentId: z.uuid().optional().nullable(),
    dueDate: z.coerce.date().optional().nullable(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  }).strict().refine(
    (value) => !(value.programId && value.studentId),
    {
      message: "Choose either a programme or an individual student, not both",
      path: ["studentId"],
    },
  ),
});

export const updateFeeStructureSchema = z.object({
  params: z.object({
    id: z.uuid(),
  }),
  body: z.object({
    name: z.string().trim().min(2).max(150).optional(),
    description: z.string().trim().max(500).optional().nullable(),
    category: feeCategory.optional(),
    amount: z.number().positive().finite().optional(),
    academicPeriodId: z.uuid().optional(),
    programId: z.uuid().optional().nullable(),
    studentId: z.uuid().optional().nullable(),
    dueDate: z.coerce.date().optional().nullable(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  }).strict()
    .refine((value) => Object.keys(value).length > 0)
    .refine(
      (value) => !(value.programId && value.studentId),
      {
        message: "Choose either a programme or an individual student, not both",
        path: ["studentId"],
      },
    ),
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

export const createBulkStudentFeeSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(150),
    description: z.string().trim().max(500).optional().nullable(),
    category: feeCategory.default("OTHER"),
    amount: z.number().positive().finite(),
    academicPeriodId: z.uuid(),
    dueDate: z.coerce.date().optional().nullable(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
    studentIds: z.array(z.uuid()).min(1, "Select at least one active student"),
  }).strict(),
});

/** Ways a student can pay and then upload proof. Cash is recorded by Finance at the office. */
export const STUDENT_PAYMENT_METHODS = ["BANK_TRANSFER", "AIRTEL_MONEY", "TNM_MPAMBA"] as const;

export const submitStudentPaymentSchema = z.object({
  params: z.object({ id: z.uuid() }),
  body: z.object({
    amount: z.coerce.number().positive().finite().max(100_000_000),
    method: z.enum(STUDENT_PAYMENT_METHODS),
    reference: z.string().trim().min(3, "Enter the transaction reference").max(100),
    paidAt: z.coerce.date().optional(),
    notes: z.string().trim().max(500).optional().nullable(),
  }).strict(),
});

export const approveFeePaymentSchema = z.object({
  params: z.object({ paymentId: z.uuid() }),
  body: z.object({
    note: z.string().trim().max(500).optional().nullable(),
  }).strict(),
});

export const rejectFeePaymentSchema = z.object({
  params: z.object({ paymentId: z.uuid() }),
  body: z.object({
    reason: z.string().trim().min(3, "Give a reason so the student knows what to fix").max(500),
  }).strict(),
});
