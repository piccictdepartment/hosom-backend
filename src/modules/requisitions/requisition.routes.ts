import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { uploadRecordDocuments, uploadSingleFile } from "../../middleware/upload.js";
import { validate } from "../../middleware/validate.js";
import { requisitionController } from "./requisition.controller.js";
import {
  createRequisitionSchema,
  financeReviewSchema,
  listRequisitionPaymentsSchema,
  listRequisitionsSchema,
  recordRequisitionPaymentSchema,
  requisitionIdSchema,
  requisitionReviewSchema,
  updateRequisitionSchema,
} from "./requisition.validation.js";

export const requisitionRouter = Router();

const workspaceRoles = ["SECRETARIAT", "ADMINISTRATION", "DIRECTOR", "FINANCE", "SYSTEM_ADMIN"] as const;

requisitionRouter.get(
  "/",
  authenticate,
  authorize(...workspaceRoles),
  validate(listRequisitionsSchema),
  requisitionController.list,
);

requisitionRouter.get(
  "/payments",
  authenticate,
  authorize("FINANCE", "SYSTEM_ADMIN"),
  validate(listRequisitionPaymentsSchema),
  requisitionController.listPayments,
);

requisitionRouter.post(
  "/",
  authenticate,
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  uploadRecordDocuments("documents", 10),
  validate(createRequisitionSchema),
  requisitionController.create,
);

requisitionRouter.get(
  "/:id",
  authenticate,
  authorize(...workspaceRoles),
  validate(requisitionIdSchema),
  requisitionController.getById,
);

requisitionRouter.patch(
  "/:id",
  authenticate,
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(updateRequisitionSchema),
  requisitionController.update,
);

requisitionRouter.post(
  "/:id/documents",
  authenticate,
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  uploadRecordDocuments("documents", 10),
  validate(requisitionIdSchema),
  requisitionController.addDocuments,
);

requisitionRouter.post(
  "/:id/submit",
  authenticate,
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(requisitionIdSchema),
  requisitionController.submit,
);

requisitionRouter.post(
  "/:id/director-review",
  authenticate,
  authorize("DIRECTOR", "SYSTEM_ADMIN"),
  validate(requisitionReviewSchema),
  requisitionController.directorReview,
);

requisitionRouter.post(
  "/:id/finance-review",
  authenticate,
  authorize("FINANCE", "SYSTEM_ADMIN"),
  validate(financeReviewSchema),
  requisitionController.financeReview,
);

requisitionRouter.post(
  "/:id/payments",
  authenticate,
  authorize("FINANCE", "SYSTEM_ADMIN"),
  uploadSingleFile("receipt"),
  validate(recordRequisitionPaymentSchema),
  requisitionController.recordPayment,
);
