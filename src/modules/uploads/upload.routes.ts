import { Router, type Response } from "express";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import {
  localStorageService,
  UPLOAD_CATEGORIES,
  type UploadCategory,
} from "../../integrations/storage/localStorage.service.js";
import { authenticate } from "../../middleware/authenticate.js";
import { uploadSingleFile } from "../../middleware/upload.js";

export const uploadRouter = Router();

async function sendStoredFile(storageKey: string, res: Response) {
  const fullPath = await localStorageService.getReadableFilePath(storageKey);
  res.sendFile(fullPath);
}

function resolveCategory(raw: unknown): UploadCategory {
  if (typeof raw !== "string" || raw.trim() === "") {
    return "general";
  }
  if ((UPLOAD_CATEGORIES as readonly string[]).includes(raw)) {
    return raw as UploadCategory;
  }
  throw new AppError(400, "INVALID_UPLOAD_CATEGORY", `Invalid upload category '${raw}'`);
}

uploadRouter.post("/", authenticate, uploadSingleFile("file"), async (req, res) => {
  if (!req.file) {
    throw new AppError(400, "FILE_REQUIRED", "A file must be provided in the 'file' field");
  }
  const category = resolveCategory(req.body?.category ?? req.query.category);
  const stored = await localStorageService.saveFile(req.file, category);
  sendSuccess(res, stored, 201);
});

uploadRouter.get("/records/:fileName", authenticate, async (req, res) => {
  if (!["ADMINISTRATION", "HEAD_OF_HOSOM", "DIRECTOR", "SYSTEM_ADMIN"].includes(req.user!.role)) {
    throw new AppError(403, "RECORD_DOCUMENT_FORBIDDEN", "You cannot access institutional record uploads");
  }
  await sendStoredFile(`records/${req.params.fileName}`, res);
});

uploadRouter.get("/admissions/:fileName", authenticate, async (_req, _res) => {
  throw new AppError(
    403,
    "USE_APPLICATION_DOCUMENT_ROUTE",
    "Download application documents through the admissions document route",
  );
});

uploadRouter.get("/requisitions/:fileName", authenticate, async (_req, _res) => {
  throw new AppError(
    403,
    "USE_ARCHIVE_DOCUMENT_ROUTE",
    "Download requisition documents through the authenticated archive",
  );
});

uploadRouter.get("/:category/:fileName", async (req, res) => {
  const storageKey = `${req.params.category}/${req.params.fileName}`;
  await sendStoredFile(storageKey, res);
});
