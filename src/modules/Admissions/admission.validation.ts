
import { z } from "zod";

const uuid = z.uuid();

export const intakeStatusEnum = [
  "DRAFT",
  "PUBLISHED",
  "CLOSED",
  "ARCHIVED",
] as const;

export const applicationStatusEnum = [
  "SUBMITTED",
  "UNDER_REVIEW",
  "RETURNED_FOR_CORRECTION",
  "VERIFIED",
  "NOT_QUALIFIED",
  "SELECTED",
  "AWAITING_APPROVAL",
  "APPROVED",
  "ADMITTED",
  "REJECTED",
  "WITHDRAWN",
  "READY_FOR_ENROLMENT",
  "ENROLLED",
] as const;

export const applicationDocumentTypeEnum = [
  "NATIONAL_ID",
  "ACADEMIC_CERTIFICATE",
  "ACADEMIC_TRANSCRIPT",
  "PASSPORT_PHOTO",
  "OTHER",
] as const;

export const applicationReviewDecisionEnum = [
  "VERIFIED",
  "RETURNED_FOR_CORRECTION",
  "NOT_QUALIFIED",
] as const;

export const admissionBatchStatusEnum = [
  "DRAFT",
  "SUBMITTED_FOR_APPROVAL",
  "APPROVED",
  "RETURNED",
  "REJECTED",
  "FINALIZED",
] as const;

export const admissionSelectionDecisionEnum = [
  "SELECTED",
  "NOT_SELECTED",
  "WAITLISTED",
] as const;

export const admissionApprovalDecisionEnum = [
  "APPROVED",
  "RETURNED",
  "REJECTED",
] as const;

const intakeFields = {
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(40),
  description: z.string().trim().max(5000).optional().nullable(),
  applicationOpensAt: z.coerce.date().optional().nullable(),
  applicationClosesAt: z.coerce.date().optional().nullable(),
  programIds: z.array(uuid).min(1),
};

export const createIntakeSchema = z.object({
  body: z.object(intakeFields).refine(
    (data) =>
      !data.applicationOpensAt ||
      !data.applicationClosesAt ||
      data.applicationClosesAt > data.applicationOpensAt,
    {
      message: "Application closing date must be after the opening date",
      path: ["applicationClosesAt"],
    },
  ),
});

export const updateIntakeSchema = z.object({
  params: z.object({ intakeId: uuid }),
  body: z.object({
    name: intakeFields.name.optional(),
    code: intakeFields.code.optional(),
    description: intakeFields.description,
    applicationOpensAt: intakeFields.applicationOpensAt,
    applicationClosesAt: intakeFields.applicationClosesAt,
    programIds: z.array(uuid).min(1).optional(),
  }),
});

export const updateIntakeStatusSchema = z.object({
  params: z.object({ intakeId: uuid }),
  body: z.object({
    status: z.enum(intakeStatusEnum),
  }),
});

export const getIntakeSchema = z.object({
  params: z.object({ intakeId: uuid }),
});

export const listIntakesSchema = z.object({
  query: z.object({
    status: z.enum(intakeStatusEnum).optional(),
    search: z.string().trim().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const listPublicIntakesSchema = z.object({
  query: z.object({
    search: z.string().trim().optional(),
  }),
});

export const submitApplicationSchema = z.object({
  body: z.object({
    intakeProgramId: uuid,
    firstName: z.string().trim().min(1).max(100),
    middleName: z.string().trim().max(100).optional().nullable(),
    surname: z.string().trim().min(1).max(100),
    gender: z.string().trim().max(30).optional().nullable(),
    age: z.coerce.number().int().min(15).max(120).optional().nullable(),
    maritalStatus: z.string().trim().max(40).optional().nullable(),
    phone: z.string().trim().min(5).max(30),
    email: z.email().trim().max(254),
    qualification: z.string().trim().max(180).optional().nullable(),
    residentialAddress: z.string().trim().max(5000).optional().nullable(),
    permanentAddress: z.string().trim().max(5000).optional().nullable(),
    village: z.string().trim().max(120).optional().nullable(),
    traditionalAuthority: z.string().trim().max(120).optional().nullable(),
    district: z.string().trim().max(100).optional().nullable(),
    country: z.string().trim().max(100).optional().nullable(),
    piccStatus: z.string().trim().max(80).optional().nullable(),
    serviceGroup: z.string().trim().max(120).optional().nullable(),
    denomination: z.string().trim().max(120).optional().nullable(),
    learningMode: z.string().trim().max(60).optional().nullable(),
  }),
});

export const listApplicationsSchema = z.object({
  query: z.object({
    status: z.enum(applicationStatusEnum).optional(),
    intakeId: uuid.optional(),
    intakeProgramId: uuid.optional(),
    search: z.string().trim().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const getApplicationSchema = z.object({
  params: z.object({ applicationId: uuid }),
});

export const reviewApplicationSchema = z.object({
  params: z.object({ applicationId: uuid }),
  body: z.object({
    decision: z.enum(applicationReviewDecisionEnum),
    comments: z.string().trim().max(5000).optional().nullable(),
  }),
});

export const createSelectionBatchSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(150),
    intakeId: uuid,
    applicationIds: z.array(uuid).min(1),
  }),
});

export const updateSelectionSchema = z.object({
  params: z.object({
    batchId: uuid,
    selectionId: uuid,
  }),
  body: z.object({
    decision: z.enum(admissionSelectionDecisionEnum),
    remarks: z.string().trim().max(5000).optional().nullable(),
  }),
});

export const getSelectionBatchSchema = z.object({
  params: z.object({ batchId: uuid }),
});

export const listSelectionBatchesSchema = z.object({
  query: z.object({
    intakeId: uuid.optional(),
    status: z.enum(admissionBatchStatusEnum).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const submitSelectionBatchSchema = z.object({
  params: z.object({ batchId: uuid }),
});

export const admitApplicationsSchema = z.object({
  params: z.object({ batchId: uuid }),
  body: z.object({
    applicationIds: z.array(uuid).min(1),
  }),
});

export const approveSelectionBatchSchema = z.object({
  params: z.object({ batchId: uuid }),
  body: z.object({
    decision: z.enum(admissionApprovalDecisionEnum),
    comments: z.string().trim().max(5000).optional().nullable(),
  }),
});

export const trackApplicationSchema = z.object({
  body: z.object({
    reference: z.string().trim().min(5).max(40),
    email: z.email().trim().max(254),
  }),
});

export const enrolApplicationsSchema = z.object({
  body: z.object({
    applicationIds: z.array(uuid).min(1),
  }),
});

export const uploadApplicationDocumentSchema = z.object({
  params: z.object({ applicationId: uuid }),
  body: z.object({
    documentType: z.enum(applicationDocumentTypeEnum),
    reference: z.string().trim().min(5).max(40),
    email: z.email().trim().max(254),
  }),
});

export const applicationDocumentParamSchema = z.object({
  params: z.object({
    applicationId: uuid,
    documentId: uuid,
  }),
});

export type CreateIntakeInput = z.infer<typeof createIntakeSchema>["body"];
export type UpdateIntakeInput = z.infer<typeof updateIntakeSchema>["body"];
export type SubmitApplicationInput = z.infer<typeof submitApplicationSchema>["body"];
export type ReviewApplicationInput = z.infer<typeof reviewApplicationSchema>["body"];
export type CreateSelectionBatchInput = z.infer<typeof createSelectionBatchSchema>["body"];
