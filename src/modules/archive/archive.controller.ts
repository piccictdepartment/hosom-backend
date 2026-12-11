import type { RequestHandler } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import * as archiveService from "./archive.service.js";
import type { archiveDownloadSchema, listArchiveSchema } from "./archive.validation.js";
import { storageService } from "../../integrations/storage/storage.service.js";

const list: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listArchiveSchema>;
  sendSuccess(res, await archiveService.listArchive(query, req.user!.role));
};

const download: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof archiveDownloadSchema>;
  const file = await archiveService.getArchiveFile(params.source, params.id, req.user!.role);
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${encodeURIComponent(file.originalName)}"`,
  );
  await storageService.send(res, file.stored);
};

export const archiveController = { list, download };
