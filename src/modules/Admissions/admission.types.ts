
import type { z } from "zod";

import type {
  createIntakeSchema,
  updateIntakeSchema,
  updateIntakeStatusSchema,
  listIntakesSchema,
  getIntakeSchema,
  listPublicIntakesSchema,
  submitApplicationSchema,
  listApplicationsSchema,
  getApplicationSchema,
  reviewApplicationSchema,
  trackApplicationSchema,
  createSelectionBatchSchema,
  updateSelectionSchema,
  listSelectionBatchesSchema,
  getSelectionBatchSchema,
  submitSelectionBatchSchema,
  approveSelectionBatchSchema,
} from "./admission.validation.js";

// Intakes
export type CreateIntakeInput =
  z.infer<typeof createIntakeSchema>["body"];

export type UpdateIntakeInput =
  z.infer<typeof updateIntakeSchema>["body"];

export type UpdateIntakeStatusInput =
  z.infer<typeof updateIntakeStatusSchema>["body"];

export type ListIntakesQuery =
  z.infer<typeof listIntakesSchema>["query"];

export type GetIntakeParams =
  z.infer<typeof getIntakeSchema>["params"];

export type ListPublicIntakesQuery =
  z.infer<typeof listPublicIntakesSchema>["query"];

// Applications
export type SubmitApplicationInput =
  z.infer<typeof submitApplicationSchema>["body"];

export type ListApplicationsQuery =
  z.infer<typeof listApplicationsSchema>["query"];

export type GetApplicationParams =
  z.infer<typeof getApplicationSchema>["params"];

export type ReviewApplicationInput =
  z.infer<typeof reviewApplicationSchema>["body"];

export type TrackApplicationInput =
  z.infer<typeof trackApplicationSchema>["body"];

// Admission selection
export type CreateSelectionBatchInput =
  z.infer<typeof createSelectionBatchSchema>["body"];

export type UpdateSelectionInput =
  z.infer<typeof updateSelectionSchema>["body"];

export type ListSelectionBatchesQuery =
  z.infer<typeof listSelectionBatchesSchema>["query"];

export type GetSelectionBatchParams =
  z.infer<typeof getSelectionBatchSchema>["params"];

export type SubmitSelectionBatchParams =
  z.infer<typeof submitSelectionBatchSchema>["params"];

export type ApproveSelectionBatchInput =
  z.infer<typeof approveSelectionBatchSchema>["body"];
