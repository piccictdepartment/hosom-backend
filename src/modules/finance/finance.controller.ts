import type { RequestHandler } from "express";
import type { z } from "zod";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import * as financeService from "./finance.service.js";
import type {
  createFinanceDocumentSchema,
  financeReportCategorySchema,
  financeDocumentIdSchema,
  financeReportListSchema,
  listFinanceDocumentsSchema,
  saveFinanceReportSchema,
} from "./finance.validation.js";
import { storageService } from "../../integrations/storage/storage.service.js";

const listDocuments: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listFinanceDocumentsSchema>;
  sendSuccess(res, await financeService.listDocuments(query));
};

const createDocument: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createFinanceDocumentSchema>;
  if (!req.file) {
    throw new AppError(400, "FINANCE_DOCUMENT_REQUIRED", "Upload a finance document");
  }
  sendSuccess(
    res,
    await financeService.createDocument(body, req.file, req.user!.id),
    201,
  );
};

const archiveDocument: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof financeDocumentIdSchema>;
  sendSuccess(res, await financeService.setDocumentStatus(params.id, "ARCHIVED"));
};

const restoreDocument: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof financeDocumentIdSchema>;
  sendSuccess(res, await financeService.setDocumentStatus(params.id, "ACTIVE"));
};

const downloadDocument: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof financeDocumentIdSchema>;
  const file = await financeService.getDocumentFile(params.id);
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${encodeURIComponent(file.originalName)}"`,
  );
  await storageService.send(res, file.stored);
};

const reportByCategory: RequestHandler = async (_req, res) => {
  const { params, query } = res.locals.validated as z.infer<typeof financeReportCategorySchema>;
  sendSuccess(res, await financeService.getReportSummary(params.category, query));
};

const listReports: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof financeReportListSchema>;
  sendSuccess(res, await financeService.listReports(query));
};

const saveReport: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof saveFinanceReportSchema>;
  sendSuccess(res, await financeService.saveReport(body, req.user!.id), 201);
};

export const financeController = {
  listDocuments,
  createDocument,
  archiveDocument,
  restoreDocument,
  downloadDocument,
  reportByCategory,
  listReports,
  saveReport,
};
