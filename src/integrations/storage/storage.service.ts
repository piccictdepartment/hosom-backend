import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Response } from "express";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { env } from "../../config/env.js";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { currentUserId } from "../../core/context/requestContext.js";

/**
 * File storage for every upload in the system.
 *
 * With STORAGE_DRIVER=s3 (the default) files go to the S3-compatible bucket (Supabase Storage) under
 * the `hosom/` prefix, because the bucket is shared with other apps. STORAGE_DRIVER=local writes to
 * UPLOAD_DIR instead, for offline development.
 *
 * Modules keep a short logical key such as `materials/<uuid>.pdf`; every saved file also gets a row in
 * `stored_files` with its bucket, object key, object URL, app download URL, size, type, checksum and uploader.
 */

export const UPLOAD_CATEGORIES = [
  "admissions",
  "materials",
  "assignments",
  "submissions",
  "records",
  "requisitions",
  "finance",
  "fee-proofs",
  "proctoring",
  "general",
] as const;

export type UploadCategory = (typeof UPLOAD_CATEGORIES)[number];

export interface StoredFileMetadata {
  storageKey: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  /** Authenticated app link (`/api/uploads/...`). */
  url: string;
  /** Where the object lives in the bucket (private: opens only with signed credentials). */
  objectUrl: string;
  checksum: string;
}

/** A file that exists in storage and can be streamed to a response with `send`. */
export interface StoredObject {
  storageKey: string;
  driver: "s3" | "local";
  size: number | null;
  contentType: string | null;
  etag: string | null;
}

const OBJECT_PREFIX = "hosom/";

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

const useS3 = () => env.STORAGE_DRIVER === "s3";

let client: S3Client | null = null;
function s3(): S3Client {
  if (!client) {
    client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
    });
  }
  return client;
}

/** Accepts only keys like `materials/0b3e….pdf` (no traversal, no absolute paths). */
function normaliseKey(storageKey: string): string {
  const key = storageKey.replace(/^\/+/, "");
  if (!/^[a-z0-9-]+(\/[A-Za-z0-9._-]+)+$/.test(key) || key.split("/").some((part) => part === "." || part === "..")) {
    throw new AppError(400, "INVALID_STORAGE_KEY", "Invalid file storage key");
  }
  return key;
}

const objectKeyOf = (storageKey: string) => `${OBJECT_PREFIX}${normaliseKey(storageKey)}`;

function objectUrlOf(objectKey: string): string {
  if (!useS3()) return `file://${path.resolve(process.cwd(), env.UPLOAD_DIR, objectKey.slice(OBJECT_PREFIX.length))}`;
  const encoded = objectKey.split("/").map(encodeURIComponent).join("/");
  return `${env.S3_ENDPOINT!.replace(/\/+$/, "")}/${env.S3_BUCKET}/${encoded}`;
}

function localPathOf(storageKey: string): string {
  const root = path.resolve(process.cwd(), env.UPLOAD_DIR);
  const fullPath = path.resolve(root, normaliseKey(storageKey));
  if (!fullPath.startsWith(root + path.sep)) throw new AppError(400, "INVALID_STORAGE_KEY", "Invalid file storage key");
  return fullPath;
}

function extensionFor(originalName: string, mimeType: string): string {
  const mapped = MIME_TO_EXTENSION[mimeType];
  if (mapped) return mapped;
  const ext = path.extname(path.basename(originalName)).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : "";
}

const isMissing = (error: unknown) =>
  error instanceof S3ServiceException && (error.name === "NotFound" || error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404);

function storageUnavailable(error: unknown): never {
  console.error("[storage] bucket request failed", error);
  throw new AppError(502, "STORAGE_UNAVAILABLE", "File storage is not reachable right now. Please try again.");
}

async function localObject(storageKey: string): Promise<StoredObject | null> {
  try {
    const stat = await fs.stat(localPathOf(storageKey));
    return stat.isFile() ? { storageKey, driver: "local", size: stat.size, contentType: null, etag: null } : null;
  } catch {
    return null;
  }
}

export const storageService = {
  buildDownloadUrl(storageKey: string): string {
    return `/api/uploads/${storageKey}`;
  },

  /** Stores an uploaded file and records it in `stored_files`. */
  async saveFile(file: Express.Multer.File, category: UploadCategory = "general"): Promise<StoredFileMetadata> {
    const storageKey = `${category}/${randomUUID()}${extensionFor(file.originalname, file.mimetype)}`;
    const objectKey = objectKeyOf(storageKey);
    const fileName = path.basename(file.originalname) || path.basename(storageKey);
    const checksum = createHash("sha256").update(file.buffer).digest("hex");

    if (useS3()) {
      try {
        await new Upload({
          client: s3(),
          queueSize: 4,
          partSize: 8 * 1024 * 1024,
          params: {
            Bucket: env.S3_BUCKET!,
            Key: objectKey,
            Body: file.buffer,
            ContentType: file.mimetype,
            CacheControl: "private, max-age=0",
            Metadata: { "original-name": encodeURIComponent(fileName), sha256: checksum },
          },
        }).done();
      } catch (error) {
        storageUnavailable(error);
      }
    } else {
      const fullPath = localPathOf(storageKey);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, file.buffer);
    }

    const stored: StoredFileMetadata = {
      storageKey,
      fileName,
      mimeType: file.mimetype,
      fileSize: file.size,
      url: this.buildDownloadUrl(storageKey),
      objectUrl: objectUrlOf(objectKey),
      checksum,
    };

    try {
      await prisma.storedFile.create({
        data: {
          storageKey,
          driver: env.STORAGE_DRIVER,
          bucket: useS3() ? env.S3_BUCKET! : null,
          objectKey,
          objectUrl: stored.objectUrl,
          downloadUrl: stored.url,
          category,
          originalName: fileName.slice(0, 255),
          mimeType: file.mimetype,
          sizeBytes: file.size,
          checksum,
          uploadedById: currentUserId(),
        },
      });
    } catch (error) {
      // Never leave an object in the bucket that the database does not know about.
      await this.deleteFile(storageKey).catch(() => undefined);
      throw error;
    }
    return stored;
  },

  /** Looks a stored file up; 404 when it does not exist. Files saved before the move to the bucket are still served from disk. */
  async open(storageKey: string): Promise<StoredObject> {
    if (useS3()) {
      try {
        const head = await s3().send(new HeadObjectCommand({ Bucket: env.S3_BUCKET!, Key: objectKeyOf(storageKey) }));
        return { storageKey, driver: "s3", size: head.ContentLength ?? null, contentType: head.ContentType ?? null, etag: head.ETag ?? null };
      } catch (error) {
        if (!isMissing(error)) storageUnavailable(error);
      }
    }
    const local = await localObject(storageKey);
    if (local) return local;
    throw new AppError(404, "FILE_NOT_FOUND", "File not found");
  },

  /**
   * Streams a stored file to the response. Supports byte ranges (video seeking).
   * Set Content-Type / Content-Disposition before calling if you want specific values.
   */
  async send(res: Response, object: StoredObject): Promise<void> {
    if (object.driver === "local") {
      const fullPath = localPathOf(object.storageKey);
      await new Promise<void>((resolve, reject) => res.sendFile(fullPath, (error) => (error ? reject(error) : resolve())));
      return;
    }

    const range = typeof res.req?.headers.range === "string" ? res.req.headers.range : undefined;
    let result;
    try {
      result = await s3().send(new GetObjectCommand({ Bucket: env.S3_BUCKET!, Key: objectKeyOf(object.storageKey), Range: range }));
    } catch (error) {
      if (isMissing(error)) throw new AppError(404, "FILE_NOT_FOUND", "File not found");
      if (error instanceof S3ServiceException && error.$metadata?.httpStatusCode === 416) {
        res.status(416).setHeader("Content-Range", `bytes */${object.size ?? "*"}`).end();
        return;
      }
      storageUnavailable(error);
    }

    if (!res.getHeader("Content-Type")) res.type(result.ContentType ?? object.contentType ?? "application/octet-stream");
    res.setHeader("Accept-Ranges", "bytes");
    if (result.ContentLength !== undefined) res.setHeader("Content-Length", String(result.ContentLength));
    if (result.ETag) res.setHeader("ETag", result.ETag);
    if (result.ContentRange) {
      res.status(206).setHeader("Content-Range", result.ContentRange);
    }
    const body = result.Body;
    if (!body) {
      res.end();
      return;
    }
    await pipeline(body as Readable, res);
  },

  /** Removes a file from storage and marks its `stored_files` row deleted. Missing files are ignored. */
  async deleteFile(storageKey: string): Promise<void> {
    const key = normaliseKey(storageKey);
    if (useS3()) {
      try {
        await s3().send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET!, Key: objectKeyOf(key) }));
      } catch (error) {
        if (!isMissing(error)) storageUnavailable(error);
      }
    }
    await fs.unlink(localPathOf(key)).catch(() => undefined);
    await prisma.storedFile
      .updateMany({ where: { storageKey: key, status: "ACTIVE" }, data: { status: "DELETED", deletedAt: new Date() } })
      .catch(() => undefined);
  },

  /** The storage key behind an app link such as `/api/uploads/materials/x.pdf`, or null for other links. */
  keyFromUrl(url: string | null | undefined): string | null {
    const prefix = "/api/uploads/";
    return url && url.startsWith(prefix) ? url.slice(prefix.length) : null;
  },

  /** Best-effort removal of a file that is no longer referenced (replaced or its record deleted). Never throws. */
  async discard(storageKeyOrUrl: string | null | undefined): Promise<void> {
    if (!storageKeyOrUrl) return;
    const key = this.keyFromUrl(storageKeyOrUrl) ?? storageKeyOrUrl;
    if (key.startsWith("http") || key.startsWith("/")) return;
    try {
      await this.deleteFile(key);
    } catch (error) {
      console.warn("[storage] could not remove", key, error);
    }
  },

  /** Checks the bucket answers; used by the admin Integrations page. */
  async ping(): Promise<{ ok: boolean; ms: number; error?: string }> {
    const started = performance.now();
    if (!useS3()) return { ok: true, ms: 0 };
    try {
      await s3().send(new ListObjectsV2Command({ Bucket: env.S3_BUCKET!, Prefix: OBJECT_PREFIX, MaxKeys: 1 }));
      return { ok: true, ms: Math.round(performance.now() - started) };
    } catch (error) {
      return { ok: false, ms: Math.round(performance.now() - started), error: error instanceof Error ? error.message : String(error) };
    }
  },

  /** Totals for the admin dashboards, from `stored_files`. */
  async usage() {
    const [totals, byCategory] = await Promise.all([
      prisma.storedFile.aggregate({ where: { status: "ACTIVE" }, _count: { _all: true }, _sum: { sizeBytes: true } }),
      prisma.storedFile.groupBy({ by: ["category"], where: { status: "ACTIVE" }, _count: { _all: true }, _sum: { sizeBytes: true } }),
    ]);
    return {
      driver: env.STORAGE_DRIVER,
      bucket: useS3() ? env.S3_BUCKET! : null,
      files: totals._count._all,
      bytes: totals._sum.sizeBytes ?? 0,
      byCategory: byCategory.map((row) => ({ category: row.category, files: row._count._all, bytes: row._sum.sizeBytes ?? 0 })),
    };
  },
};
