import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/AppError.js";

export const UPLOAD_CATEGORIES = [
  "admissions",
  "materials",
  "assignments",
  "submissions",
  "records",
  "requisitions",
  "finance",
  "general",
] as const;

export type UploadCategory = (typeof UPLOAD_CATEGORIES)[number];

export interface StoredFileMetadata {
  storageKey: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  url: string;
}

const MIME_TO_EXTENSION: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "text/plain": ".txt",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "audio/mpeg": ".mp3",
  "video/mp4": ".mp4",
};

function getUploadRoot(): string {
  return path.resolve(process.cwd(), env.UPLOAD_DIR);
}

function resolveSafePath(storageKey: string): string {
  const normalizedKey = storageKey.replace(/^\/+/, "");
  const root = getUploadRoot();
  const fullPath = path.resolve(root, normalizedKey);
  if (!fullPath.startsWith(root + path.sep)) {
    throw new AppError(400, "INVALID_STORAGE_KEY", "Invalid file storage key");
  }
  return fullPath;
}

function sanitizeOriginalExtension(originalName: string, mimeType: string): string {
  const mapped = MIME_TO_EXTENSION[mimeType];
  if (mapped) return mapped;
  const ext = path.extname(path.basename(originalName)).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : "";
}

export const localStorageService = {
  buildDownloadUrl(storageKey: string): string {
    return `/api/uploads/${storageKey}`;
  },

  async saveFile(
    file: Express.Multer.File,
    category: UploadCategory = "general",
  ): Promise<StoredFileMetadata> {
    const ext = sanitizeOriginalExtension(file.originalname, file.mimetype);
    const generatedName = `${randomUUID()}${ext}`;
    const storageKey = `${category}/${generatedName}`;
    const fullPath = resolveSafePath(storageKey);

    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, file.buffer);

    return {
      storageKey,
      fileName: path.basename(file.originalname) || generatedName,
      mimeType: file.mimetype,
      fileSize: file.size,
      url: this.buildDownloadUrl(storageKey),
    };
  },

  async getReadableFilePath(storageKey: string): Promise<string> {
    const fullPath = resolveSafePath(storageKey);
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) {
        throw new AppError(404, "FILE_NOT_FOUND", "File not found");
      }
      return fullPath;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(404, "FILE_NOT_FOUND", "File not found");
    }
  },

  async deleteFile(storageKey: string): Promise<void> {
    const fullPath = resolveSafePath(storageKey);
    try {
      await fs.unlink(fullPath);
    } catch (error) {
      const nodeError = error as NodeJS.ErrnoException;
      if (nodeError.code === "ENOENT") {
        throw new AppError(404, "FILE_NOT_FOUND", "File not found");
      }
      throw error;
    }
  },
};
