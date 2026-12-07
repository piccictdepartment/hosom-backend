import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type {
  Prisma,
  RecordApprovalAction,
  RecordCategory,
  RecordStatus,
  Role,
} from "../../generated/prisma/client.js";
import { localStorageService } from "../../integrations/storage/localStorage.service.js";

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
      stored: await localStorageService.saveFile(file, "records"),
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
      uploadedFiles.map(({ stored }) => localStorageService.deleteFile(stored.storageKey)),
    );
    throw error;
  }
}

export async function listRecords(query: ListRecordsQuery) {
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

  return {
    items,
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
      stored: await localStorageService.saveFile(file, "records"),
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
      uploadedFiles.map(({ stored }) => localStorageService.deleteFile(stored.storageKey)),
    );
    throw error;
  }
}

export async function deleteRecord(id: string) {
  const existing = await prisma.record.findUnique({
    where: { id },
    include: { documents: true },
  });

  if (!existing) {
    throw new AppError(404, "RECORD_NOT_FOUND", "Record not found");
  }

  await prisma.record.delete({ where: { id } });

  await Promise.allSettled(
    existing.documents.map((doc) => localStorageService.deleteFile(doc.storageKey)),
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
    select: { id: true, status: true },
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
    select: { id: true, status: true },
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
    select: { id: true, status: true },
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
