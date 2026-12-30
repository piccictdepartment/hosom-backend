import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { uploadRecordDocuments } from "../../middleware/upload.js";
import { validate } from "../../middleware/validate.js";
import { recordController } from "./record.controller.js";
import {
  createRecordSchema,
  directorReviewSchema,
  headOfHosomReviewSchema,
  listRecordsSchema,
  keepRecordDocumentSchema,
  recordDocumentIdSchema,
  recordIdSchema,
  sendRecordSchema,
  updateRecordSchema,
} from "./record.validation.js";

export const recordRouter = Router();

recordRouter.get('/kept-documents', authenticate, authorize('ADMINISTRATION'), recordController.listKeptDocuments);
recordRouter.post('/:id/documents/:documentId/keep', authenticate, authorize('ADMINISTRATION'), validate(keepRecordDocumentSchema), recordController.keepDocument);
recordRouter.get('/documents/:documentId/versions', authenticate, authorize('ADMINISTRATION'), validate(recordDocumentIdSchema), recordController.listDocumentVersions);

recordRouter.get(
  "/",
  authenticate,
  authorize("ADMINISTRATION", "HEAD_OF_HOSOM", "DIRECTOR", "SYSTEM_ADMIN"),
  validate(listRecordsSchema),
  recordController.list,
);

recordRouter.get(
  "/:id",
  authenticate,
  authorize("ADMINISTRATION", "HEAD_OF_HOSOM", "DIRECTOR", "SYSTEM_ADMIN"),
  validate(recordIdSchema),
  recordController.getById,
);

recordRouter.post(
  "/",
  authenticate,
  authorize("ADMINISTRATION", "SYSTEM_ADMIN"),
  uploadRecordDocuments("documents", 10),
  validate(createRecordSchema),
  recordController.create,
);

recordRouter.patch(
  "/:id",
  authenticate,
  authorize("ADMINISTRATION", "SYSTEM_ADMIN"),
  uploadRecordDocuments("documents", 10),
  validate(updateRecordSchema),
  recordController.update,
);

recordRouter.delete(
  "/:id",
  authenticate,
  authorize("ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(recordIdSchema),
  recordController.remove,
);

recordRouter.post(
  "/:id/send",
  authenticate,
  authorize("ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(sendRecordSchema),
  recordController.send,
);

recordRouter.post(
  "/:id/head-of-hosom-review",
  authenticate,
  authorize("HEAD_OF_HOSOM", "SYSTEM_ADMIN"),
  validate(headOfHosomReviewSchema),
  recordController.headOfHosomReview,
);

recordRouter.post(
  "/:id/director-review",
  authenticate,
  authorize("DIRECTOR", "SYSTEM_ADMIN"),
  validate(directorReviewSchema),
  recordController.directorReview,
);
