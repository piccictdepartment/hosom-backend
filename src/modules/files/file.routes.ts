import path from "node:path";
import { Router, type RequestHandler } from "express";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { authenticate } from "../../middleware/authenticate.js";
import { storageService } from "../../integrations/storage/storage.service.js";
import {
  assertCourseTeachingAccess,
  assertStudentEnrolled,
  requireStudentForUser,
} from "../../utils/courseAccess.js";
import type { Role } from "../../generated/prisma/client.js";

/**
 * Authenticated download of course files stored by storageService.
 * URLs look like /api/uploads/<category>/<generated-name>, so files saved by the
 * materials and assignments modules resolve here with access checks per category.
 */

type ResolvedFile = { fileName: string; mimeType: string | null; allowDownload: boolean };

async function resolveMaterial(userId: string, role: Role, storageKey: string): Promise<ResolvedFile> {
  const material = await prisma.learningMaterial.findFirst({
    where: { OR: [{ storageKey }, { url: storageService.buildDownloadUrl(storageKey) }] },
    select: { courseId: true, status: true, expiresAt: true, fileName: true, mimeType: true, allowDownload: true },
  });
  if (!material) throw new AppError(404, "FILE_NOT_FOUND", "File not found");
  if (role === "STUDENT") {
    await assertStudentEnrolled(userId, material.courseId);
    if (material.status !== "PUBLISHED" || (material.expiresAt && material.expiresAt <= new Date())) {
      throw new AppError(403, "MATERIAL_UNAVAILABLE", "This learning material is not available");
    }
  } else {
    await assertCourseTeachingAccess(userId, role, material.courseId, ["MEDIA"]);
  }
  return { fileName: material.fileName ?? path.basename(storageKey), mimeType: material.mimeType, allowDownload: role !== "STUDENT" || material.allowDownload };
}

async function resolveAssignment(userId: string, role: Role, storageKey: string): Promise<ResolvedFile> {
  const assignment = await prisma.assignment.findFirst({
    where: { attachmentUrl: storageService.buildDownloadUrl(storageKey) },
    select: { courseId: true, status: true, attachmentName: true },
  });
  if (!assignment) throw new AppError(404, "FILE_NOT_FOUND", "File not found");
  if (role === "STUDENT") {
    await assertStudentEnrolled(userId, assignment.courseId);
    if (assignment.status !== "PUBLISHED" && assignment.status !== "CLOSED") {
      throw new AppError(403, "ASSIGNMENT_UNAVAILABLE", "This assignment is not available");
    }
  } else {
    await assertCourseTeachingAccess(userId, role, assignment.courseId);
  }
  return { fileName: assignment.attachmentName ?? path.basename(storageKey), mimeType: null, allowDownload: true };
}

async function resolveSubmission(userId: string, role: Role, storageKey: string): Promise<ResolvedFile> {
  const submission = await prisma.assignmentSubmission.findFirst({
    where: { attachmentUrl: storageService.buildDownloadUrl(storageKey) },
    select: { studentId: true, attachmentName: true, attachmentMimeType: true, assignment: { select: { courseId: true } } },
  });
  if (!submission) throw new AppError(404, "FILE_NOT_FOUND", "File not found");
  if (role === "STUDENT") {
    const student = await requireStudentForUser(userId);
    if (student.id !== submission.studentId) throw new AppError(403, "FORBIDDEN", "You can only open your own submissions");
  } else {
    await assertCourseTeachingAccess(userId, role, submission.assignment.courseId);
  }
  return { fileName: submission.attachmentName ?? path.basename(storageKey), mimeType: submission.attachmentMimeType, allowDownload: true };
}

async function resolveFeeProof(userId: string, role: Role, storageKey: string): Promise<ResolvedFile> {
  const payment = await prisma.feePayment.findFirst({
    where: { proofUrl: storageService.buildDownloadUrl(storageKey) },
    select: { proofName: true, proofMimeType: true, studentFeeAccount: { select: { student: { select: { userId: true } } } } },
  });
  if (!payment) throw new AppError(404, "FILE_NOT_FOUND", "File not found");
  const isOwner = payment.studentFeeAccount.student.userId === userId;
  if (!isOwner && role !== "FINANCE" && role !== "SYSTEM_ADMIN") {
    throw new AppError(403, "FORBIDDEN", "Only Finance and the student can open this proof of payment");
  }
  return { fileName: payment.proofName ?? path.basename(storageKey), mimeType: payment.proofMimeType, allowDownload: true };
}

async function resolveProctoring(userId: string, role: Role, storageKey: string): Promise<ResolvedFile> {
  const snapshot = await prisma.assessmentSnapshot.findFirst({
    where: { storageKey },
    select: { attempt: { select: { assessment: { select: { courseId: true } } } } },
  });
  const identity = snapshot
    ? null
    : await prisma.assessmentAttempt.findFirst({
        where: { identityStorageKey: storageKey },
        select: { assessment: { select: { courseId: true } } },
      });
  const courseId = snapshot?.attempt.assessment.courseId ?? identity?.assessment.courseId;
  if (!courseId) throw new AppError(404, "FILE_NOT_FOUND", "File not found");
  if (role === "STUDENT") throw new AppError(403, "FORBIDDEN", "Sitting photos are for staff review");
  await assertCourseTeachingAccess(userId, role, courseId);
  return { fileName: path.basename(storageKey), mimeType: "image/jpeg", allowDownload: true };
}

const resolvers: Record<string, (userId: string, role: Role, storageKey: string) => Promise<ResolvedFile>> = {
  records: async (userId, role, storageKey) => {
    if (!['ADMINISTRATION', 'HEAD_OF_HOSOM', 'DIRECTOR', 'SYSTEM_ADMIN'].includes(role)) throw new AppError(403, 'FORBIDDEN', 'You cannot access record documents');
    const doc = await prisma.recordDocument.findFirst({ where: { storageKey }, include: { keeps: { where: { userId }, select: { userId: true } } } })
      ?? (await prisma.recordDocumentVersion.findFirst({
        where: { storageKey },
        include: { document: { include: { keeps: { where: { userId }, select: { userId: true } } } } },
      }))?.document;
    if (!doc) throw new AppError(404, 'FILE_NOT_FOUND', 'File not found');
    if (!doc.recordId && (role !== 'ADMINISTRATION' || doc.keeps.length === 0)) throw new AppError(403, 'FORBIDDEN', 'This kept document is available to its administrator');
    return { fileName: doc.originalName, mimeType: doc.mimeType, allowDownload: true };
  },
  materials: resolveMaterial,
  assignments: resolveAssignment,
  submissions: resolveSubmission,
  "fee-proofs": resolveFeeProof,
  proctoring: resolveProctoring,
};

const download: RequestHandler = async (req, res) => {
  const category = String(req.params.category);
  const fileName = String(req.params.fileName);
  const resolver = resolvers[category];
  if (!resolver || !/^[a-zA-Z0-9-]+(\.[a-z0-9]{1,10})?$/.test(fileName)) {
    throw new AppError(404, "FILE_NOT_FOUND", "File not found");
  }
  const storageKey = `${category}/${fileName}`;
  const file = await resolver(req.user!.id, req.user!.role, storageKey);
  const stored = await storageService.open(storageKey);

  const wantsDownload = req.query.download === "1";
  if (wantsDownload && !file.allowDownload) {
    throw new AppError(403, "DOWNLOAD_DISABLED", "Downloading this resource has been disabled by the lecturer");
  }
  if (file.mimeType) res.type(file.mimeType);
  const safeName = file.fileName.replace(/["\r\n]/g, "");
  res.setHeader(
    "Content-Disposition",
    `${wantsDownload ? "attachment" : "inline"}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  await storageService.send(res, stored);
};

export const fileRouter = Router();
fileRouter.get("/:category/:fileName", authenticate, download);
