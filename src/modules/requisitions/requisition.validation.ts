import { z } from "zod";

const uuid = z.uuid();

const paymentFlag = z.preprocess(
  (value) => typeof value === "string" ? value === "true" : value,
  z.boolean(),
);

const optionalPaymentFlag = z.preprocess(
  (value) => value === undefined ? undefined : typeof value === "string" ? value === "true" : value,
  z.boolean().optional(),
);

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((value) => value || undefined);

const requisitionFields = {
  title: z.string().trim().min(3).max(180),
  description: z.string().trim().min(5).max(10000),
  category: z.enum([
    "GOODS",
    "SERVICES",
    "TRAVEL",
    "REIMBURSEMENT",
    "UTILITIES",
    "POLICY_CHANGE",
    "ACADEMIC",
    "COMMUNICATION",
    "OTHER",
  ]),
  requiresPayment: paymentFlag,
  amount: z.coerce.number().finite().min(0).max(9999999999.99),
  beneficiaryName: optionalText(180),
  destinationProvider: optionalText(120),
  destinationAccount: optionalText(120),
};

export const createRequisitionSchema = z.object({
  body: z.object(requisitionFields).superRefine((body, context) => {
    if (body.requiresPayment && body.amount <= 0) {
      context.addIssue({
        code: "custom",
        message: "A payment requisition must have an amount greater than zero",
        path: ["amount"],
      });
    }
    if (body.requiresPayment && !body.beneficiaryName) {
      context.addIssue({
        code: "custom",
        message: "A beneficiary is required for payment",
        path: ["beneficiaryName"],
      });
    }
    if (body.requiresPayment && !body.destinationAccount) {
      context.addIssue({
        code: "custom",
        message: "Destination account details are required for payment",
        path: ["destinationAccount"],
      });
    }
  }),
});

export const updateRequisitionSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    title: requisitionFields.title.optional(),
    description: requisitionFields.description.optional(),
    category: requisitionFields.category.optional(),
    requiresPayment: optionalPaymentFlag,
    amount: requisitionFields.amount.optional(),
    beneficiaryName: optionalText(180),
    destinationProvider: optionalText(120),
    destinationAccount: optionalText(120),
  }),
});

export const requisitionIdSchema = z.object({
  params: z.object({ id: uuid }),
});

export const listRequisitionsSchema = z.object({
  query: z.object({
    status: z.enum([
      "DRAFT",
      "PENDING_DIRECTOR",
      "DIRECTOR_RETURNED",
      "PENDING_FINANCE",
      "FINANCE_RETURNED",
      "FINANCE_REVIEWED",
      "PARTIALLY_PAID",
      "APPROVED",
      "PAID",
      "REJECTED",
    ]).optional(),
    search: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }),
});

export const listRequisitionPaymentsSchema = z.object({
  query: z.object({
    category: requisitionFields.category.optional(),
  }),
});

export const requisitionReviewSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    action: z.enum(["APPROVE", "RETURN", "REJECT"]),
    note: z.string().trim().max(2000).optional(),
  }).superRefine((body, context) => {
    if (body.action !== "APPROVE" && !body.note) {
      context.addIssue({
        code: "custom",
        message: "A note is required when returning or rejecting a requisition",
        path: ["note"],
      });
    }
  }),
});

export const financeReviewSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    action: z.enum(["APPROVE_PAYMENT", "RETURN"]),
    note: z.string().trim().max(2000).optional(),
  }).superRefine((body, context) => {
    if (body.action === "RETURN" && !body.note) {
      context.addIssue({
        code: "custom",
        message: "A note is required when returning a requisition",
        path: ["note"],
      });
    }
  }),
});

export const recordRequisitionPaymentSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    amount: z.coerce.number().finite().positive().max(9999999999.99),
    method: z.enum(["CASH", "BANK_TRANSFER", "AIRTEL_MONEY", "TNM_MPAMBA", "OTHER"]),
    reference: optionalText(100),
    notes: optionalText(500),
    paidAt: z.coerce.date().optional(),
  }),
});
