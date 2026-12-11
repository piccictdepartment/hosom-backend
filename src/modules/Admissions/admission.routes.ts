
import { Router } from "express";

import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { uploadDocumentFile } from "../../middleware/upload.js";
import { validate } from "../../middleware/validate.js";

import { admissionController } from "./admission.controller.js";

import {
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

import type { Role } from "../../generated/prisma/client.js";

const router = Router();

const SECRETARIAT: Role = "SECRETARIAT";
const HEAD_OF_PROGRAMS: Role = "HEAD_OF_PROGRAMS";

// --------------------------------------------------
// PUBLIC CANDIDATE ROUTES
// No authentication required.
// --------------------------------------------------

router.get(
  "/public/intakes",
  admissionController.listPublicIntakes,
);

router.post(
  "/applications",
  validate(submitApplicationSchema),
  admissionController.submitApplication,
);

router.post(
  "/applications/track",
  validate(trackApplicationSchema),
  admissionController.trackApplication,
);

router.post(
  "/applications/:applicationId/documents",
  uploadDocumentFile("file"),
  validate(uploadApplicationDocumentSchema),
  admissionController.uploadApplicationDocument,
);

// --------------------------------------------------
// HEAD OF PROGRAMS INTAKE MANAGEMENT
// Head of Programs manages intake setup and publication.
// --------------------------------------------------

router.post(
  "/intakes",
  authenticate,
  authorize(HEAD_OF_PROGRAMS),
  validate(createIntakeSchema),
  admissionController.createIntake,
);

router.get(
  "/intakes",
  authenticate,
  authorize(HEAD_OF_PROGRAMS),
  validate(listIntakesSchema),
  admissionController.listIntakes,
);

router.get(
  "/intakes/:intakeId",
  authenticate,
  authorize(HEAD_OF_PROGRAMS),
  validate(getIntakeSchema),
  admissionController.getIntake,
);

router.patch(
  "/intakes/:intakeId",
  authenticate,
  authorize(HEAD_OF_PROGRAMS),
  validate(updateIntakeSchema),
  admissionController.updateIntake,
);

router.patch(
  "/intakes/:intakeId/status",
  authenticate,
  authorize(HEAD_OF_PROGRAMS),
  validate(updateIntakeStatusSchema),
  admissionController.updateIntakeStatus,
);

// --------------------------------------------------
// SECRETARIAT APPLICATIONS WORKSPACE
// --------------------------------------------------

router.get(
  "/applications",
  authenticate,
  authorize(SECRETARIAT),
  validate(listApplicationsSchema),
  admissionController.listApplications,
);

router.get(
  "/applications/:applicationId",
  authenticate,
  authorize(SECRETARIAT),
  validate(getApplicationSchema),
  admissionController.getApplication,
);

router.get(
  "/applications/:applicationId/documents",
  authenticate,
  authorize(SECRETARIAT),
  validate(getApplicationSchema),
  admissionController.listApplicationDocuments,
);

router.get(
  "/applications/:applicationId/documents/:documentId/download",
  authenticate,
  authorize(SECRETARIAT),
  validate(applicationDocumentParamSchema),
  admissionController.downloadApplicationDocument,
);

router.delete(
  "/applications/:applicationId/documents/:documentId",
  authenticate,
  authorize(SECRETARIAT),
  validate(applicationDocumentParamSchema),
  admissionController.deleteApplicationDocument,
);

router.patch(
  "/applications/:applicationId/review",
  authenticate,
  authorize(SECRETARIAT),
  validate(reviewApplicationSchema),
  admissionController.reviewApplication,
);

// --------------------------------------------------
// SECRETARIAT ADMISSIONS WORKSPACE
// --------------------------------------------------

router.post(
  "/selection-batches",
  authenticate,
  authorize(SECRETARIAT),
  validate(createSelectionBatchSchema),
  admissionController.createSelectionBatch,
);

router.get(
  "/selection-batches",
  authenticate,
  authorize(SECRETARIAT, HEAD_OF_PROGRAMS),
  validate(listSelectionBatchesSchema),
  admissionController.listSelectionBatches,
);

router.get(
  "/selection-batches/:batchId",
  authenticate,
  authorize(SECRETARIAT, HEAD_OF_PROGRAMS),
  validate(getSelectionBatchSchema),
  admissionController.getSelectionBatch,
);

// Update an individual selection within a batch.
router.patch(
  "/selection-batches/:batchId/selections/:selectionId",
  authenticate,
  authorize(SECRETARIAT),
  validate(updateSelectionSchema),
  admissionController.updateSelection,
);

router.post(
  "/selection-batches/:batchId/submit",
  authenticate,
  authorize(SECRETARIAT),
  validate(submitSelectionBatchSchema),
  admissionController.submitSelectionBatch,
);

// --------------------------------------------------
// HEAD OF PROGRAMS APPROVAL WORKSPACE
// --------------------------------------------------

router.post(
  "/selection-batches/:batchId/approval",
  authenticate,
  authorize(HEAD_OF_PROGRAMS),
  validate(approveSelectionBatchSchema),
  admissionController.approveSelectionBatch,
);

// --------------------------------------------------
// SECRETARIAT FINAL ADMISSIONS
// --------------------------------------------------

router.post(
  "/selection-batches/:batchId/finalise",
  authenticate,
  authorize(SECRETARIAT),
  validate(getSelectionBatchSchema),
  admissionController.finaliseAdmissions,
);

router.post(
  "/selection-batches/:batchId/admit",
  authenticate,
  authorize(SECRETARIAT),
  validate(admitApplicationsSchema),
  admissionController.admitApplications,
);

router.post(
  "/selection-batches/:batchId/notifications",
  authenticate,
  authorize(SECRETARIAT),
  validate(getSelectionBatchSchema),
  admissionController.sendAdmissionNotifications,
);

router.post(
  "/selection-batches/:batchId/forward-to-enrolment",
  authenticate,
  authorize(SECRETARIAT),
  validate(getSelectionBatchSchema),
  admissionController.forwardToEnrolment,
);

router.post(
  "/enrol",
  authenticate,
  authorize(SECRETARIAT),
  validate(enrolApplicationsSchema),
  admissionController.enrolApplications,
);

export default router;
