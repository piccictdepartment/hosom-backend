import { notifyLater } from "../notifications/notification.service.js";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type {
  Prisma,
  RecordApprovalAction,
  RecordCategory,
  RecordStatus,
  Role,
} from "../../generated/prisma/client.js";
import { storageService } from "../../integrations/storage/storage.service.js";

export interface CreateRecordInput {
  title: string;
  category: RecordCategory;
  otherCategory?: string;
  departments: Role[];
  description: string;
  tags: string[];
}

export interface ListRecordsQuery {
  category?: RecordCategory;
  department?: Role;
  status?: RecordStatus;
  search?: string;
  page: number;
  limit: number;
}

const recordInclude = {
  documents: {
    orderBy: { createdAt: "asc" as const },
  },
  createdBy: {
    select: {
      id: true,
      firstName: true,
      surname: true,
      email: true,
      role: true,
    },
  },
  approvalLogs: {
    orderBy: { createdAt: "asc" as const },
    include: {
      actor: {
        select: {
          id: true,
          firstName: true,
          surname: true,
          email: true,
          role: true,
        },
      },
    },
  },
} satisfies Prisma.RecordInclude;

export async function createRecord(
  input: CreateRecordInput,
  files: Express.Multer.File[],
  createdById: string,
) {
  const uploadedFiles = await Promise.all(
    files.map(async (file) => ({
      originalName: file.originalname,
      stored: await storageService.saveFile(file, "records"),
    })),
  );

  try {
    return await prisma.record.create({
      data: {
        title: input.title,
        category: input.category,
        otherCategory: input.category === "OTHER" ? input.otherCategory ?? null : null,
        departments: input.departments,
        description: input.description,
        tags: input.tags,
        createdById,
        documents: {
          create: uploadedFiles.map(({ originalName, stored }) => ({
            originalName,
            fileName: stored.fileName,
            storageKey: stored.storageKey,
            fileUrl: stored.url,
            mimeType: stored.mimeType,
            sizeBytes: stored.fileSize,
          })),
        },
      },
      include: recordInclude,
    });
  } catch (error) {
    await Promise.allSettled(
      uploadedFiles.map(({ stored }) => storageService.deleteFile(stored.storageKey)),
    );
    throw error;
  }
}

export async function listRecords(query: ListRecordsQuery, userId: string) {
  const where: Prisma.RecordWhereInput = {};

  if (query.category) {
    where.category = query.category;
  }

  if (query.status) {
    where.status = query.status;
  }

  if (query.search) {
    where.OR = [
      { title: { contains: query.search } },
      { description: { contains: query.search } },
    ];
  }

  if (query.department) {
    where.departments = {
      array_contains: query.department,
    };
  }

  const skip = (query.page - 1) * query.limit;

  const [items, total] = await Promise.all([
    prisma.record.findMany({
      where,
      include: recordInclude,
      orderBy: { createdAt: "desc" },
      skip,
      take: query.limit,
    }),
    prisma.record.count({ where }),
  ]);

  const keptDocumentIds = new Set(
    (await prisma.recordDocumentKeep.findMany({
      where: { userId, documentId: { in: items.flatMap((record) => record.documents.map((document) => document.id)) } },
      select: { documentId: true },
    })).map((keep) => keep.documentId),
  );

  return {
    items: items.map((record) => ({
      ...record,
      documents: record.documents.map((document) => ({ ...document, savedByMe: keptDocumentIds.has(document.id) })),
    })),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function getRecordById(id: string) {
  const record = await prisma.record.findUnique({
    where: { id },
    include: recordInclude,
  });

  if (!record) {
    throw new AppError(404, "RECORD_NOT_FOUND", "Record not found");
  }

  return record;
}

export async function listKeptDocuments(userId: string) {
  const keeps = await prisma.recordDocumentKeep.findMany({
    where: { userId },
    include: { document: { include: { record: { select: { id: true, title: true, category: true, otherCategory: true, status: true } } } } },
    orderBy: { keptAt: 'desc' },
  });
  return keeps.map((keep) => ({ ...keep.document, keptAt: keep.keptAt }));
}

export async function keepDocument(recordId: string, documentId: string, userId: string) {
  const document = await prisma.recordDocument.findFirst({ where: { id: documentId, recordId }, select: { id: true } });
  if (!document) throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found on this record");
  await prisma.$transaction([
    prisma.recordDocumentKeep.upsert({
      where: { documentId_userId: { documentId, userId } },
      update: {},
      create: { documentId, userId },
    }),
    prisma.recordDocument.update({ where: { id: documentId }, data: { kept: true } }),
  ]);
  return { kept: true };
}

const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function editableDocx(documentId: string, userId: string) {
  const document = await prisma.recordDocument.findUnique({
    where: { id: documentId },
    include: {
      record: { select: { status: true } },
      keeps: { where: { userId }, select: { userId: true } },
    },
  });
  if (!document || (!document.recordId && document.keeps.length === 0)) {
    throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
  }
  if (document.mimeType !== docxMime || !document.originalName.toLowerCase().endsWith(".docx")) {
    throw new AppError(400, "NOT_DOCX", "Only DOCX documents can be edited here");
  }
  return document;
}

export async function listDocumentVersions(documentId: string, userId: string) {
  await editableDocx(documentId, userId);
  return prisma.recordDocumentVersion.findMany({
    where: { documentId },
    orderBy: { createdAt: "desc" },
    select: { id: true, fileUrl: true, sizeBytes: true, editedById: true, createdAt: true },
  });
}

export interface UpdateRecordInput {
  title?: string;
  category?: RecordCategory;
  otherCategory?: string | null;
  departments?: Role[];
  description?: string;
  tags?: string[];
}

export async function updateRecord(
  id: string,
  input: UpdateRecordInput,
  files: Express.Multer.File[],
) {
  const existing = await prisma.record.findUnique({
    where: { id },
    select: { id: true, category: true },
  });

  if (!existing) {
    throw new AppError(404, "RECORD_NOT_FOUND", "Record not found");
  }

  const uploadedFiles = await Promise.all(
    files.map(async (file) => ({
      originalName: file.originalname,
      stored: await storageService.saveFile(file, "records"),
    })),
  );

  const nextCategory = input.category ?? existing.category;

  try {
    return await prisma.record.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.category !== undefined || input.otherCategory !== undefined
          ? {
              otherCategory:
                nextCategory === "OTHER" ? input.otherCategory ?? null : null,
            }
          : {}),
        ...(input.departments !== undefined ? { departments: input.departments } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
        ...(uploadedFiles.length > 0
          ? {
              documents: {
                create: uploadedFiles.map(({ originalName, stored }) => ({
                  originalName,
                  fileName: stored.fileName,
                  storageKey: stored.storageKey,
                  fileUrl: stored.url,
                  mimeType: stored.mimeType,
                  sizeBytes: stored.fileSize,
                })),
              },
            }
          : {}),
      },
      include: recordInclude,
    });
  } catch (error) {
    await Promise.allSettled(
      uploadedFiles.map(({ stored }) => storageService.deleteFile(stored.storageKey)),
    );
    throw error;
  }
}

export async function deleteRecord(id: string) {
  const removedDocuments = await prisma.$transaction(async (tx) => {
    const existing = await tx.record.findUnique({ where: { id }, include: { documents: true } });
    if (!existing) throw new AppError(404, "RECORD_NOT_FOUND", "Record not found");
    // Detach retained files before deleting the record and its remaining attachments.
    await tx.recordDocument.updateMany({ where: { recordId: id, kept: true }, data: { recordId: null, sourceTitle: existing.title } });
    const removed = await tx.recordDocument.findMany({ where: { recordId: id }, select: { storageKey: true, versions: { select: { storageKey: true } } } });
    await tx.recordDocument.deleteMany({ where: { recordId: id } });
    await tx.record.delete({ where: { id } });
    return removed.flatMap((doc) => [doc.storageKey, ...doc.versions.map((version) => version.storageKey)]);
  });

  await Promise.allSettled(
    removedDocuments.map((storageKey) => storageService.deleteFile(storageKey)),
  );

  return { deleted: true, id };
}

export async function sendRecord(
  id: string,
  actorId: string,
  actorRole: Role,
  note?: string,
) {
  const existing = await prisma.record.findUnique({
    where: { id },
    select: { id: true, status: true, title: true, createdById: true },
  });

  if (!existing) {
    throw new AppError(404, "RECORD_NOT_FOUND", "Record not found");
  }

  if (existing.status !== "DRAFT" && existing.status !== "REVERTED_TO_ADMIN") {
    throw new AppError(
      400,
      "INVALID_RECORD_STATUS",
      "Only draft or reverted records can be sent to Head of HOSOM",
    );
  }

  return prisma.record.update({
    where: { id },
    data: {
      status: "PENDING_HEAD_OF_HOSOM",
      approvalLogs: {
        create: {
          actorId,
          actorRole,
          action: "SENT",
          fromStatus: existing.status,
          toStatus: "PENDING_HEAD_OF_HOSOM",
          note: note?.trim() || null,
        },
      },
    },
    include: recordInclude,
  }).then((row) => {
    notifyLater({ roles: ["HEAD_OF_HOSOM"], except: [actorId] }, { title: "Record awaiting your review", message: `"${existing.title}" was sent to you for review.${note?.trim() ? ` Note: ${note.trim()}` : ""}`, entityType: "record", entityId: id, href: "/portal/head-of-hosom/approvals" });
    return row;
  });
}

export async function reviewByHeadOfHosom(
  id: string,
  actorId: string,
  actorRole: Role,
  action: "FORWARD_TO_DIRECTOR" | "REVERT_TO_ADMIN",
  note?: string,
) {
  const existing = await prisma.record.findUnique({
    where: { id },
    select: { id: true, status: true, title: true, createdById: true },
  });

  if (!existing) {
    throw new AppError(404, "RECORD_NOT_FOUND", "Record not found");
  }

  if (existing.status !== "PENDING_HEAD_OF_HOSOM") {
    throw new AppError(
      400,
      "INVALID_RECORD_STATUS",
      "Record is not currently awaiting Head of HOSOM review",
    );
  }

  const toStatus: RecordStatus =
    action === "FORWARD_TO_DIRECTOR" ? "PENDING_DIRECTOR" : "REVERTED_TO_ADMIN";
  const logAction: RecordApprovalAction =
    action === "FORWARD_TO_DIRECTOR" ? "FORWARDED_TO_DIRECTOR" : "REVERTED_TO_ADMIN";

  return prisma.record.update({
    where: { id },
    data: {
      status: toStatus,
      approvalLogs: {
        create: {
          actorId,
          actorRole,
          action: logAction,
          fromStatus: existing.status,
          toStatus,
          note: note?.trim() || null,
        },
      },
    },
    include: recordInclude,
  }).then((row) => {
    const comment = note?.trim() ? ` Note: ${note.trim()}` : "";
    if (toStatus === "PENDING_DIRECTOR") {
      notifyLater({ roles: ["DIRECTOR"], except: [actorId] }, { title: "Record awaiting approval", message: `Head of HOSOM forwarded "${existing.title}" for your approval.${comment}`, entityType: "record", entityId: id, href: "/portal/director/approvals" });
      notifyLater({ users: [existing.createdById], except: [actorId] }, { title: "Record forwarded", message: `"${existing.title}" was forwarded to the Director / Chancellor.`, entityType: "record", entityId: id, href: "/portal/administration/records" });
    } else {
      notifyLater({ users: [existing.createdById], roles: ["ADMINISTRATION"], except: [actorId] }, { title: "Record returned", message: `Head of HOSOM returned "${existing.title}" for changes.${comment}`, entityType: "record", entityId: id, href: "/portal/administration/records" });
    }
    return row;
  });
}

export async function reviewByDirector(
  id: string,
  actorId: string,
  actorRole: Role,
  action: "APPROVE" | "REJECT" | "REVERT_TO_HEAD_OF_HOSOM",
  note?: string,
) {
  const existing = await prisma.record.findUnique({
    where: { id },
    select: { id: true, status: true, title: true, createdById: true },
  });

  if (!existing) {
    throw new AppError(404, "RECORD_NOT_FOUND", "Record not found");
  }

  if (existing.status !== "PENDING_DIRECTOR") {
    throw new AppError(
      400,
      "INVALID_RECORD_STATUS",
      "Record is not currently awaiting Director / Chancellor approval",
    );
  }

  const transitionMap: Record<
    "APPROVE" | "REJECT" | "REVERT_TO_HEAD_OF_HOSOM",
    { toStatus: RecordStatus; logAction: RecordApprovalAction }
  > = {
    APPROVE: { toStatus: "APPROVED", logAction: "APPROVED" },
    REJECT: { toStatus: "REJECTED", logAction: "REJECTED" },
    REVERT_TO_HEAD_OF_HOSOM: {
      toStatus: "PENDING_HEAD_OF_HOSOM",
      logAction: "REVERTED_TO_HEAD_OF_HOSOM",
    },
  };

  const { toStatus, logAction } = transitionMap[action];

  const comment = note?.trim() ? ` Note: ${note.trim()}` : "";
  if (toStatus === "PENDING_HEAD_OF_HOSOM") {
    notifyLater({ roles: ["HEAD_OF_HOSOM"], except: [actorId] }, { title: "Record returned by Director", message: `The Director / Chancellor returned "${existing.title}" to you.${comment}`, entityType: "record", entityId: id, href: "/portal/head-of-hosom/approvals" });
  } else {
    const verb = toStatus === "APPROVED" ? "approved" : "rejected";
    notifyLater({ users: [existing.createdById], roles: ["ADMINISTRATION"], except: [actorId] }, { title: `Record ${verb}`, message: `The Director / Chancellor ${verb} "${existing.title}".${comment}`, entityType: "record", entityId: id, href: "/portal/administration/records" });
    notifyLater({ roles: ["HEAD_OF_HOSOM"], except: [actorId] }, { title: `Record ${verb}`, message: `The Director / Chancellor ${verb} "${existing.title}".${comment}`, entityType: "record", entityId: id, href: "/portal/head-of-hosom/approvals" });
  }

  return prisma.record.update({
    where: { id },
    data: {
      status: toStatus,
      approvalLogs: {
        create: {
          actorId,
          actorRole,
          action: logAction,
          fromStatus: existing.status,
          toStatus,
          note: note?.trim() || null,
        },
      },
    },
    include: recordInclude,
  });
}
