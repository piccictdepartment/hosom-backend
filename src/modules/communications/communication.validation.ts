import { z } from "zod";

const uuid = z.uuid();
const audience = z.enum(["ALL_USERS", "STUDENTS", "STAFF", "SPECIFIC_USERS"]);
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((value) => value || undefined);

const recipientFields = {
  audience,
  recipientIds: z.array(uuid).max(500).default([]),
};

function validateRecipients(
  value: { audience: string; recipientIds: string[] },
  context: z.RefinementCtx,
) {
  if (value.audience === "SPECIFIC_USERS" && value.recipientIds.length === 0) {
    context.addIssue({
      code: "custom",
      message: "Select at least one recipient",
      path: ["recipientIds"],
    });
  }
  if (value.audience !== "SPECIFIC_USERS" && value.recipientIds.length > 0) {
    context.addIssue({
      code: "custom",
      message: "Recipient IDs are only valid for a specific audience",
      path: ["recipientIds"],
    });
  }
}

export const recipientSearchSchema = z.object({
  query: z.object({ search: z.string().trim().max(100).default("") }),
});

export const announcementListSchema = z.object({
  query: z.object({
    category: z.enum([
      "ACADEMIC_RESULTS",
      "ACADEMIC_CALENDAR",
      "POLICY_CHANGE",
      "GENERAL",
      "STAFF",
      "GRADUATION",
      "FINANCE",
      "OTHER",
    ]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }),
});

export const createAnnouncementSchema = z.object({
  body: z.object({
    title: z.string().trim().min(3).max(180),
    body: z.string().trim().min(3).max(10000),
    category: z.enum([
      "ACADEMIC_RESULTS",
      "ACADEMIC_CALENDAR",
      "POLICY_CHANGE",
      "GENERAL",
      "STAFF",
      "GRADUATION",
      "FINANCE",
      "OTHER",
    ]),
    ...recipientFields,
    expiresAt: z.coerce.date().optional(),
  }).superRefine((body, context) => {
    validateRecipients(body, context);
    if (body.expiresAt && body.expiresAt <= new Date()) {
      context.addIssue({
        code: "custom",
        message: "Expiry must be in the future",
        path: ["expiresAt"],
      });
    }
  }),
});

export const approvedRequisitionAnnouncementSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    title: z.string().trim().min(3).max(180),
    body: z.string().trim().min(3).max(10000),
    category: z.enum([
      "ACADEMIC_RESULTS",
      "ACADEMIC_CALENDAR",
      "POLICY_CHANGE",
      "GENERAL",
      "STAFF",
      "GRADUATION",
      "FINANCE",
      "OTHER",
    ]),
    ...recipientFields,
    expiresAt: z.coerce.date().optional(),
  }).superRefine((body, context) => {
    validateRecipients(body, context);
    if (body.expiresAt && body.expiresAt <= new Date()) {
      context.addIssue({
        code: "custom",
        message: "Expiry must be in the future",
        path: ["expiresAt"],
      });
    }
  }),
});

export const eventListSchema = z.object({
  query: z.object({
    category: z.enum([
      "ACADEMIC",
      "STUDENT",
      "STAFF",
      "GRADUATION",
      "GENERAL",
      "OTHER",
    ]).optional(),
    status: z.enum([
      "DRAFT",
      "PENDING_DIRECTOR",
      "DIRECTOR_RETURNED",
      "PENDING_FINANCE",
      "FINANCE_RETURNED",
      "FINANCE_REVIEWED",
      "SCHEDULED",
      "PARTIALLY_PAID",
      "COMPLETED",
      "CANCELLED",
      "REJECTED",
    ]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }),
});

export const createEventSchema = z.object({
  body: z.object({
    title: z.string().trim().min(3).max(180),
    description: z.string().trim().min(3).max(10000),
    location: z.string().trim().min(2).max(255),
    spoc: z.string().trim().min(2).max(180),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date().optional(),
    category: z.enum([
      "ACADEMIC",
      "STUDENT",
      "STAFF",
      "GRADUATION",
      "GENERAL",
      "OTHER",
    ]).default("GENERAL"),
    ...recipientFields,
    requiresDirectorApproval: z.boolean().default(true),
    requiresPayment: z.boolean().default(false),
    amount: z.coerce.number().finite().min(0).max(9999999999.99).default(0),
    beneficiaryName: optionalText(180),
    destinationProvider: optionalText(120),
    destinationAccount: optionalText(120),
  }).superRefine((body, context) => {
    validateRecipients(body, context);
    if (body.endsAt && body.endsAt < body.startsAt) {
      context.addIssue({
        code: "custom",
        message: "Event end must be after its start",
        path: ["endsAt"],
      });
    }
    if (body.requiresPayment && body.amount <= 0) {
      context.addIssue({
        code: "custom",
        message: "Payment events must have an amount greater than zero",
        path: ["amount"],
      });
    }
    if (body.requiresPayment && (!body.beneficiaryName || !body.destinationAccount)) {
      context.addIssue({
        code: "custom",
        message: "Payment events require a beneficiary and destination account",
        path: ["beneficiaryName"],
      });
    }
    if (!body.requiresPayment && body.amount > 0) {
      context.addIssue({
        code: "custom",
        message: "Set requiresPayment to record an event budget",
        path: ["requiresPayment"],
      });
    }
  }),
});

export const eventIdSchema = z.object({ params: z.object({ id: uuid }) });
export const eventPaymentReceiptSchema = z.object({
  params: z.object({ id: uuid, paymentId: uuid }),
});

export const eventReviewSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    action: z.enum(["APPROVE", "RETURN", "REJECT"]),
    note: z.string().trim().max(2000).optional(),
  }).superRefine((body, context) => {
    if (body.action !== "APPROVE" && !body.note) {
      context.addIssue({
        code: "custom",
        message: "A note is required when returning or rejecting an event",
        path: ["note"],
      });
    }
  }),
});

export const eventFinanceReviewSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    action: z.enum(["APPROVE_PAYMENT", "RETURN"]),
    note: z.string().trim().max(2000).optional(),
  }).superRefine((body, context) => {
    if (body.action === "RETURN" && !body.note) {
      context.addIssue({
        code: "custom",
        message: "A note is required when returning an event",
        path: ["note"],
      });
    }
  }),
});

export const recordEventPaymentSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    amount: z.coerce.number().finite().positive().max(9999999999.99),
    method: z.enum(["CASH", "BANK_TRANSFER", "AIRTEL_MONEY", "TNM_MPAMBA", "OTHER"]),
    reference: optionalText(100),
    notes: optionalText(500),
    paidAt: z.coerce.date().optional(),
  }),
});

export const eventStatusSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    status: z.enum(["COMPLETED", "CANCELLED"]),
    note: optionalText(2000),
  }),
});
