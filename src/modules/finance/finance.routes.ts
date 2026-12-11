import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { uploadSingleFile } from "../../middleware/upload.js";
import { validate } from "../../middleware/validate.js";
import { financeController } from "./finance.controller.js";
import {
  createFinanceDocumentSchema,
  financeReportCategorySchema,
  financeDocumentIdSchema,
  financeReportListSchema,
  listFinanceDocumentsSchema,
  saveFinanceReportSchema,
} from "./finance.validation.js";

export const financeRouter = Router();

financeRouter.use(authenticate, authorize("FINANCE", "SYSTEM_ADMIN"));

financeRouter.get(
  "/documents",
  validate(listFinanceDocumentsSchema),
  financeController.listDocuments,
);
financeRouter.post(
  "/documents",
  uploadSingleFile("file"),
  validate(createFinanceDocumentSchema),
  financeController.createDocument,
);
financeRouter.get(
  "/documents/:id/download",
  validate(financeDocumentIdSchema),
  financeController.downloadDocument,
);
financeRouter.post(
  "/documents/:id/archive",
  validate(financeDocumentIdSchema),
  financeController.archiveDocument,
);
financeRouter.post(
  "/documents/:id/restore",
  validate(financeDocumentIdSchema),
  financeController.restoreDocument,
);

financeRouter.get(
  "/reports",
  validate(financeReportListSchema),
  financeController.listReports,
);
financeRouter.get(
  "/reports/:category",
  validate(financeReportCategorySchema),
  financeController.reportByCategory,
);
financeRouter.post(
  "/reports",
  validate(saveFinanceReportSchema),
  financeController.saveReport,
);
