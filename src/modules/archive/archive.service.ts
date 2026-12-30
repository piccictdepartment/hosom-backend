import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { Role } from "../../generated/prisma/client.js";
import { storageService } from "../../integrations/storage/storage.service.js";

type ArchiveCategory = "APPLICATION" | "INSTITUTIONAL" | "REQUISITION" | "RECEIPT";
type ArchiveSource = "application" | "institutional" | "requisition" | "receipt";

type ArchiveItem = {
  id: string;
  source: ArchiveSource;
  category: string;
  title: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: Date;
  reference: string | null;
  status: string | null;
  person: string | null;
  programme: string | null;
  intake: string | null;
  studentNumber: string | null;
};

function searchContains(search: string) {
  return { contains: search };
}

export async function listArchive(query: {
  category?: ArchiveCategory;
  search?: string;
  page: number;
  limit: number;
}, actorRole: Role) {
  if (!["SECRETARIAT", "FINANCE", "ADMINISTRATION", "DIRECTOR", "SYSTEM_ADMIN"].includes(actorRole)) {
    throw new AppError(403, "ARCHIVE_FORBIDDEN", "You do not have permission to browse the archive");
  }
  const search = query.search?.trim();
  const take = (query.page - 1) * query.limit + query.limit;
  const includeApplications = actorRole !== "FINANCE";
  const includeRecords = actorRole !== "FINANCE";
  const includeRequisitions = true;
  const includeReceipts = true;

  const [applications, applicationCount, records, recordCount, requisitions, requisitionCount, receipts, receiptCount] =
    await Promise.all([
      includeApplications && (!query.category || query.category === "APPLICATION")
        ? prisma.applicationDocument.findMany({
            where: search
              ? {
                  OR: [
                    { originalName: searchContains(search) },
                    { application: { reference: searchContains(search) } },
                    { application: { firstName: searchContains(search) } },
                    { application: { surname: searchContains(search) } },
                    { application: { email: searchContains(search) } },
                  ],
                }
              : {},
            include: {
              application: {
                include: {
                  intakeProgram: { include: { intake: true, program: true } },
                  student: { select: { studentNumber: true } },
                },
              },
            },
            orderBy: { uploadedAt: "desc" },
            take,
          })
        : [],
      includeApplications && (!query.category || query.category === "APPLICATION")
        ? prisma.applicationDocument.count({
            where: search
              ? {
                  OR: [
                    { originalName: searchContains(search) },
                    { application: { reference: searchContains(search) } },
                    { application: { firstName: searchContains(search) } },
                    { application: { surname: searchContains(search) } },
                    { application: { email: searchContains(search) } },
                  ],
                }
              : {},
          })
        : 0,
      includeRecords && (!query.category || query.category === "INSTITUTIONAL")
        ? prisma.recordDocument.findMany({
            where: search
              ? {
                  OR: [
                    { originalName: searchContains(search) },
                    { record: { title: searchContains(search) } },
                    { record: { description: searchContains(search) } },
                  ],
                  recordId: { not: null },
                }
              : { recordId: { not: null } },
            include: {
              record: {
                include: {
                  createdBy: { select: { firstName: true, surname: true } },
                },
              },
            },
            orderBy: { createdAt: "desc" },
            take,
          })
        : [],
      includeRecords && (!query.category || query.category === "INSTITUTIONAL")
        ? prisma.recordDocument.count({
            where: search
              ? {
                  OR: [
                    { originalName: searchContains(search) },
                    { record: { title: searchContains(search) } },
                    { record: { description: searchContains(search) } },
                  ],
                  recordId: { not: null },
                }
              : { recordId: { not: null } },
          })
        : 0,
      includeRequisitions && (!query.category || query.category === "REQUISITION")
        ? prisma.requisitionDocument.findMany({
            where: {
              ...(actorRole === "FINANCE" ? { requisition: { requiresPayment: true } } : {}),
              ...(search
                ? {
                  OR: [
                    { originalName: searchContains(search) },
                    { requisition: { requestNumber: searchContains(search) } },
                    { requisition: { title: searchContains(search) } },
                    { requisition: { beneficiaryName: searchContains(search) } },
                  ],
                }
                : {}),
            },
            include: { requisition: true },
            orderBy: { uploadedAt: "desc" },
            take,
          })
        : [],
      includeRequisitions && (!query.category || query.category === "REQUISITION")
        ? prisma.requisitionDocument.count({
            where: {
              ...(actorRole === "FINANCE" ? { requisition: { requiresPayment: true } } : {}),
              ...(search
                ? {
                  OR: [
                    { originalName: searchContains(search) },
                    { requisition: { requestNumber: searchContains(search) } },
                    { requisition: { title: searchContains(search) } },
                    { requisition: { beneficiaryName: searchContains(search) } },
                  ],
                }
                : {}),
            },
          })
        : 0,
      includeReceipts && (!query.category || query.category === "RECEIPT")
        ? prisma.requisitionPayment.findMany({
            where: {
              receiptStorageKey: { not: null },
              ...(search
                ? {
                    OR: [
                      { receiptOriginalName: searchContains(search) },
                      { reference: searchContains(search) },
                      { requisition: { requestNumber: searchContains(search) } },
                      { requisition: { title: searchContains(search) } },
                    ],
                  }
                : {}),
            },
            include: { requisition: true },
            orderBy: { paidAt: "desc" },
            take,
          })
        : [],
      includeReceipts && (!query.category || query.category === "RECEIPT")
        ? prisma.requisitionPayment.count({
            where: {
              receiptStorageKey: { not: null },
              ...(search
                ? {
                    OR: [
                      { receiptOriginalName: searchContains(search) },
                      { reference: searchContains(search) },
                      { requisition: { requestNumber: searchContains(search) } },
                      { requisition: { title: searchContains(search) } },
                    ],
                  }
                : {}),
            },
          })
        : 0,
    ]);

  const items: ArchiveItem[] = [
    ...applications.map((document): ArchiveItem => ({
      id: document.id,
      source: "application",
      category: document.documentType,
      title: `${document.application.firstName} ${document.application.surname}`,
      originalName: document.originalName,
      mimeType: document.mimeType,
      sizeBytes: document.fileSize,
      uploadedAt: document.uploadedAt,
      reference: document.application.reference,
      status: document.application.status,
      person: `${document.application.firstName} ${document.application.surname}`,
      programme: document.application.intakeProgram.program.name,
      intake: document.application.intakeProgram.intake.name,
      studentNumber: document.application.student?.studentNumber ?? null,
    })),
    ...records.map((document): ArchiveItem => ({
      id: document.id,
      source: "institutional",
      category: document.record?.category ?? 'INSTITUTIONAL',
      title: document.record?.title ?? document.sourceTitle ?? document.originalName,
      originalName: document.originalName,
      mimeType: document.mimeType,
      sizeBytes: document.sizeBytes,
      uploadedAt: document.createdAt,
      reference: null,
      status: document.record?.status ?? null,
      person: document.record ? `${document.record.createdBy.firstName} ${document.record.createdBy.surname}` : null,
      programme: null,
      intake: null,
      studentNumber: null,
    })),
    ...requisitions.map((document): ArchiveItem => ({
      id: document.id,
      source: "requisition",
      category: document.documentType,
      title: document.requisition.title,
      originalName: document.originalName,
      mimeType: document.mimeType,
      sizeBytes: document.sizeBytes,
      uploadedAt: document.uploadedAt,
      reference: document.requisition.requestNumber,
      status: document.requisition.status,
      person: document.requisition.beneficiaryName,
      programme: null,
      intake: null,
      studentNumber: null,
    })),
    ...receipts.map((payment): ArchiveItem => ({
      id: payment.id,
      source: "receipt",
      category: "PAYMENT_RECEIPT",
      title: payment.requisition.title,
      originalName: payment.receiptOriginalName ?? "Payment receipt",
      mimeType: payment.receiptMimeType ?? "application/octet-stream",
      sizeBytes: payment.receiptSizeBytes ?? 0,
      uploadedAt: payment.paidAt,
      reference: payment.reference ?? payment.requisition.requestNumber,
      status: payment.requisition.status,
      person: payment.requisition.beneficiaryName,
      programme: null,
      intake: null,
      studentNumber: null,
    })),
  ];

  items.sort((left, right) => right.uploadedAt.getTime() - left.uploadedAt.getTime());
  const total = applicationCount + recordCount + requisitionCount + receiptCount;
  return {
    items: items.slice((query.page - 1) * query.limit, query.page * query.limit),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
    totals: {
      application: applicationCount,
      institutional: recordCount,
      requisition: requisitionCount,
      receipt: receiptCount,
    },
  };
}

export async function getArchiveFile(source: ArchiveSource, id: string, actorRole: Role) {
  if (!["SECRETARIAT", "FINANCE", "ADMINISTRATION", "DIRECTOR", "SYSTEM_ADMIN"].includes(actorRole)) {
    throw new AppError(403, "ARCHIVE_FORBIDDEN", "You do not have permission to download archive documents");
  }
  if (actorRole === "FINANCE" && ["application", "institutional"].includes(source)) {
    throw new AppError(403, "ARCHIVE_SOURCE_FORBIDDEN", "Finance can only access requisitions and payment receipts");
  }

  let document:
    | { originalName: string; mimeType: string; storageKey: string }
    | null = null;
  if (source === "application") {
    document = await prisma.applicationDocument.findUnique({
      where: { id },
      select: { originalName: true, mimeType: true, storageKey: true },
    });
  } else if (source === "institutional") {
    document = await prisma.recordDocument.findFirst({
      where: { id, recordId: { not: null } },
      select: { originalName: true, mimeType: true, storageKey: true },
    });
  } else if (source === "requisition") {
    const requisitionDocument = await prisma.requisitionDocument.findUnique({
      where: { id },
      select: {
        originalName: true,
        mimeType: true,
        storageKey: true,
        requisition: { select: { requiresPayment: true } },
      },
    });
    if (requisitionDocument && actorRole === "FINANCE" && !requisitionDocument.requisition.requiresPayment) {
      throw new AppError(404, "ARCHIVE_DOCUMENT_NOT_FOUND", "Archive document not found");
    }
    if (requisitionDocument) {
      document = {
        originalName: requisitionDocument.originalName,
        mimeType: requisitionDocument.mimeType,
        storageKey: requisitionDocument.storageKey,
      };
    }
  } else {
    document = await prisma.requisitionPayment.findUnique({
      where: { id },
      select: {
        receiptOriginalName: true,
        receiptMimeType: true,
        receiptStorageKey: true,
      },
    }).then((payment) =>
      payment?.receiptStorageKey && payment.receiptOriginalName && payment.receiptMimeType
        ? {
            originalName: payment.receiptOriginalName,
            mimeType: payment.receiptMimeType,
            storageKey: payment.receiptStorageKey,
          }
        : null,
    );
  }
  if (!document) {
    throw new AppError(404, "ARCHIVE_DOCUMENT_NOT_FOUND", "Archive document not found");
  }
  const stored = await storageService.open(document.storageKey);
  return { ...document, stored };
}
