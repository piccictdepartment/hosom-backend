
import type { RequestHandler } from "express";
import type { z } from "zod";

import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { admissionService } from "./admission.service.js";

import type {
  createIntakeSchema,
  updateIntakeSchema,
  updateIntakeStatusSchema,
  getIntakeSchema,
  listIntakesSchema,
  submitApplicationSchema,
  listApplicationsSchema,
  getApplicationSchema,
  reviewApplicationSchema,
  createSelectionBatchSchema,
  updateSelectionSchema,
  getSelectionBatchSchema,
  listSelectionBatchesSchema,
  submitSelectionBatchSchema,
  admitApplicationsSchema,
  approveSelectionBatchSchema,
  trackApplicationSchema,
  enrolApplicationsSchema,
  uploadApplicationDocumentSchema,
  applicationDocumentParamSchema,
} from "./admission.validation.js";
import { storageService } from "../../integrations/storage/storage.service.js";

// --------------------------------------------------
// INTAKES
// --------------------------------------------------

const createIntake: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<
    typeof createIntakeSchema
  >;

  const result = await admissionService.createIntake(
    body,
    req.user!.id,
  );

  res.location(`/api/admissions/intakes/${result.id}`);
  sendSuccess(res, result, 201);
};

const listIntakes: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<
    typeof listIntakesSchema
  >;

  sendSuccess(res, await admissionService.listIntakes(query));
};

const getIntake: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getIntakeSchema
  >;

  sendSuccess(
    res,
    await admissionService.getIntake(params.intakeId),
  );
};

const updateIntake: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<
    typeof updateIntakeSchema
  >;

  sendSuccess(
    res,
    await admissionService.updateIntake(params.intakeId, body),
  );
};

const updateIntakeStatus: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<
    typeof updateIntakeStatusSchema
  >;

  sendSuccess(
    res,
    await admissionService.updateIntakeStatus(
      params.intakeId,
      body.status,
    ),
  );
};

const listPublicIntakes: RequestHandler = async (_req, res) => {
  sendSuccess(
    res,
    await admissionService.listPublicIntakes(),
  );
};

// --------------------------------------------------
// APPLICATIONS
// --------------------------------------------------

const submitApplication: RequestHandler = async (_req, res) => {
  const { body } = res.locals.validated as z.infer<
    typeof submitApplicationSchema
  >;

  const result = await admissionService.submitApplication(body);

  res.location(`/api/admissions/applications/${result.id}`);
  sendSuccess(res, result, 201);
};

const listApplications: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<
    typeof listApplicationsSchema
  >;

  sendSuccess(
    res,
    await admissionService.listApplications(query),
  );
};

const getApplication: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getApplicationSchema
  >;

  sendSuccess(
    res,
    await admissionService.getApplication(params.applicationId),
  );
};

const reviewApplication: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<
    typeof reviewApplicationSchema
  >;

  sendSuccess(
    res,
    await admissionService.reviewApplication(
      params.applicationId,
      req.user!.id,
      body,
    ),
  );
};

const trackApplication: RequestHandler = async (_req, res) => {
  const { body } = res.locals.validated as z.infer<
    typeof trackApplicationSchema
  >;

  sendSuccess(
    res,
    await admissionService.trackApplication(
      body.reference,
      body.email,
    ),
  );
};

// --------------------------------------------------
// SELECTION BATCHES
// --------------------------------------------------

const createSelectionBatch: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<
    typeof createSelectionBatchSchema
  >;

  const result = await admissionService.createSelectionBatch(
    body,
    req.user!.id,
  );

  res.location(`/api/admissions/selection-batches/${result.id}`);
  sendSuccess(res, result, 201);
};

const listSelectionBatches: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<
    typeof listSelectionBatchesSchema
  >;

  sendSuccess(
    res,
    await admissionService.listSelectionBatches(query),
  );
};

const getSelectionBatch: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getSelectionBatchSchema
  >;

  sendSuccess(
    res,
    await admissionService.getSelectionBatch(params.batchId),
  );
};

const updateSelection: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<
    typeof updateSelectionSchema
  >;

  sendSuccess(
    res,
    await admissionService.updateSelection(
      params.batchId,
      params.selectionId,
      body,
    ),
  );
};

const submitSelectionBatch: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof submitSelectionBatchSchema
  >;

  sendSuccess(
    res,
    await admissionService.submitSelectionBatch(params.batchId),
  );
};

const approveSelectionBatch: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<
    typeof approveSelectionBatchSchema
  >;

  sendSuccess(
    res,
    await admissionService.approveSelectionBatch(
      params.batchId,
      req.user!.id,
      body,
    ),
  );
};

const finaliseAdmissions: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getSelectionBatchSchema
  >;

  sendSuccess(
    res,
    await admissionService.finaliseAdmissions(params.batchId),
  );
};

const admitApplications: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<
    typeof admitApplicationsSchema
  >;

  sendSuccess(
    res,
    await admissionService.admitApplications(
      params.batchId,
      body.applicationIds,
    ),
  );
};

const sendAdmissionNotifications: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getSelectionBatchSchema
  >;

  sendSuccess(
    res,
    await admissionService.sendAdmissionNotifications(params.batchId),
  );
};

const forwardToEnrolment: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getSelectionBatchSchema
  >;

  sendSuccess(
    res,
    await admissionService.forwardToEnrolment(params.batchId),
  );
};

const enrolApplications: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<
    typeof enrolApplicationsSchema
  >;

  sendSuccess(
    res,
    await admissionService.enrolApplications(
      body.applicationIds,
      req.user!.id,
    ),
  );
};

const uploadApplicationDocument: RequestHandler = async (req, res) => {
  if (!req.file) {
    throw new AppError(400, "FILE_REQUIRED", "A document file must be provided in the 'file' field");
  }
  const { params, body } = res.locals.validated as z.infer<
    typeof uploadApplicationDocumentSchema
  >;

  const result = await admissionService.uploadApplicationDocument(
    params.applicationId,
    body,
    req.file,
  );
  sendSuccess(res, result, 201);
};

const listApplicationDocuments: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getApplicationSchema
  >;

  sendSuccess(
    res,
    await admissionService.listApplicationDocuments(params.applicationId),
  );
};

const downloadApplicationDocument: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof applicationDocumentParamSchema
  >;

  const { document, stored } = await admissionService.getApplicationDocumentFile(
    params.applicationId,
    params.documentId,
  );
  res.setHeader("Content-Type", document.mimeType);
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${encodeURIComponent(document.originalName)}"`,
  );
  await storageService.send(res, stored);
};

const deleteApplicationDocument: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof applicationDocumentParamSchema
  >;

  sendSuccess(
    res,
    await admissionService.deleteApplicationDocument(
      params.applicationId,
      params.documentId,
    ),
  );
};

export const admissionController = {
  createIntake,
  listIntakes,
  getIntake,
  updateIntake,
  updateIntakeStatus,
  listPublicIntakes,
  submitApplication,
  listApplications,
  getApplication,
  reviewApplication,
  trackApplication,
  createSelectionBatch,
  listSelectionBatches,
  getSelectionBatch,
  updateSelection,
  submitSelectionBatch,
  approveSelectionBatch,
  finaliseAdmissions,
  admitApplications,
  sendAdmissionNotifications,
  forwardToEnrolment,
  enrolApplications,
  uploadApplicationDocument,
  listApplicationDocuments,
  downloadApplicationDocument,
  deleteApplicationDocument,
};
