import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import express from "express";
import request from "supertest";
import { localStorageService } from "../../src/integrations/storage/localStorage.service.js";
import { uploadDocumentFile, uploadSingleFile } from "../../src/middleware/upload.js";
import { errorHandler } from "../../src/middleware/errorHandler.js";
import { sendSuccess } from "../../src/core/responses/ApiResponse.js";

test("localStorageService saves, reads, blocks traversal, and deletes files", async () => {
  const fakeMulterFile = {
    originalname: "transcript.pdf",
    mimetype: "application/pdf",
    size: 11,
    buffer: Buffer.from("hello world"),
  } as Express.Multer.File;

  const stored = await localStorageService.saveFile(fakeMulterFile, "admissions");
  assert.ok(stored.storageKey.startsWith("admissions/"));
  assert.ok(stored.storageKey.endsWith(".pdf"));
  assert.equal(stored.fileName, "transcript.pdf");
  assert.equal(stored.url, `/api/uploads/${stored.storageKey}`);

  const fullPath = await localStorageService.getReadableFilePath(stored.storageKey);
  const content = await fs.readFile(fullPath, "utf8");
  assert.equal(content, "hello world");

  await assert.rejects(
    () => localStorageService.getReadableFilePath("../package.json"),
    (err: { code?: string }) => err.code === "INVALID_STORAGE_KEY",
  );

  await localStorageService.deleteFile(stored.storageKey);
  await assert.rejects(
    () => localStorageService.getReadableFilePath(stored.storageKey),
    (err: { code?: string }) => err.code === "FILE_NOT_FOUND",
  );

  // Clean up empty directory if needed
  const dir = path.dirname(fullPath);
  const remaining = await fs.readdir(dir);
  if (remaining.length === 0) {
    await fs.rmdir(dir);
  }
});

test("upload middleware accepts allowed types and rejects unsupported types", async () => {
  const testApp = express();
  testApp.post("/upload", uploadSingleFile("file"), (req, res) => {
    sendSuccess(res, { name: req.file?.originalname, size: req.file?.size }, 201);
  });
  testApp.post("/upload-doc", uploadDocumentFile("file"), (req, res) => {
    sendSuccess(res, { name: req.file?.originalname }, 201);
  });
  testApp.use(errorHandler);

  const okRes = await request(testApp)
    .post("/upload")
    .attach("file", Buffer.from("pdf-bytes"), {
      filename: "notes.pdf",
      contentType: "application/pdf",
    });
  assert.equal(okRes.status, 201);
  assert.equal(okRes.body.data.name, "notes.pdf");

  const badRes = await request(testApp)
    .post("/upload-doc")
    .attach("file", Buffer.from("#!/bin/sh"), {
      filename: "script.sh",
      contentType: "application/x-sh",
    });
  assert.equal(badRes.status, 400);
  assert.equal(badRes.body.error.code, "UNSUPPORTED_FILE_TYPE");
});
