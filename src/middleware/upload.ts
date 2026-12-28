import type { RequestHandler } from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { AppError } from "../core/errors/AppError.js";

export const DOCUMENT_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export const GENERAL_UPLOAD_MIME_TYPES = new Set([
  ...DOCUMENT_MIME_TYPES,
  "text/plain",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "audio/mpeg",
  "video/mp4",
]);

export const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function createMulterUpload(allowedMimeTypes: Set<string>, maxFiles = 1, maxBytes = env.UPLOAD_MAX_FILE_SIZE_BYTES) {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxBytes,
      files: maxFiles,
    },
    fileFilter: (_req, file, callback) => {
      if (!allowedMimeTypes.has(file.mimetype)) {
        callback(
          new AppError(
            400,
            "UNSUPPORTED_FILE_TYPE",
            `File type '${file.mimetype}' is not allowed`,
          ),
        );
        return;
      }
      callback(null, true);
    },
  });
}

const generalUploader = createMulterUpload(GENERAL_UPLOAD_MIME_TYPES);
const documentUploader = createMulterUpload(DOCUMENT_MIME_TYPES);
const recordDocumentsUploader = createMulterUpload(GENERAL_UPLOAD_MIME_TYPES, 10);
const thumbnailUploader = createMulterUpload(IMAGE_MIME_TYPES, 1, 2 * 1024 * 1024);

/** Middleware for a small preview image (thumbnails), at most 2 MB. */
export function uploadThumbnailImage(fieldName = "file"): RequestHandler {
  return thumbnailUploader.single(fieldName);
}

/** Middleware for uploading a single general/course/assignment file under `fieldName`. */
export function uploadSingleFile(fieldName = "file"): RequestHandler {
  return generalUploader.single(fieldName);
}

/** Middleware for uploading a single document or image (e.g., admissions documents). */
export function uploadDocumentFile(fieldName = "file"): RequestHandler {
  return documentUploader.single(fieldName);
}

/** Middleware for uploading multiple optional record documents under `fieldName`. */
export function uploadRecordDocuments(fieldName = "documents", maxCount = 10): RequestHandler {
  return recordDocumentsUploader.array(fieldName, maxCount);
}
