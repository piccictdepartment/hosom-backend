import { randomUUID } from "node:crypto";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type {
  Prisma,
  RequisitionAction,
  RequisitionStatus,
  Role,
} from "../../generated/prisma/client.js";
import { localStorageService } from "../../integrations/storage/localStorage.service.js";
import { notifyRole, notifyUsers } from "../notifications/notification.service.js";

type RequisitionInput = {
  title: string;
  description: string;
  category:
    | "GOODS"
    | "SERVICES"
    | "TRAVEL"
    | "REIMBURSEMENT"
    | "UTILITIES"
    | "POLICY_CHANGE"
    | "ACADEMIC"
    | "COMMUNICATION"
    | "OTHER";
  requiresPayment: boolean;
  amount: number;
  beneficiaryName?: string;
  destinationProvider?: string;
  destinationAccount?: string;
};

type RequisitionUpdate = Partial<RequisitionInput>;

const requisitionInclude = {
  requestedBy: {
    select: { id: true, firstName: true, surname: true, email: true, role: true },
  },
  documents: {
    select: {
      id: true,
      documentType: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      uploadedAt: true,
    },
    orderBy: { uploadedAt: "asc" as const },
  },
  approvalLogs: {
    orderBy: { createdAt: "asc" as const },
    include: {
      actor: {
        select: { id: true, firstName: true, surname: true, role: true },
      },
    },
  },
  payments: {
    orderBy: { paidAt: "asc" as const },
    select: {
      id: true,
      amount: true,
      method: true,
      reference: true,
      notes: true,
      paidAt: true,
      receiptOriginalName: true,
      receiptMimeType: true,
      receiptSizeBytes: true,
      recordedBy: {
        select: { id: true, firstName: true, surname: true, role: true },
      },
    },
  },
} satisfies Prisma.RequisitionInclude;

function assertPaymentDetails(input: RequisitionInput) {
  if (!input.requiresPayment) return;
  if (input.amount <= 0) {
    throw new AppError(400, "INVALID_REQUISITION_AMOUNT", "Payment amount must be greater than zero");
  }
  if (!input.beneficiaryName?.trim() || !input.destinationAccount?.trim()) {
    throw new AppError(
      400,
      "INCOMPLETE_PAYMENT_DESTINATION",
      "A beneficiary and destination account are required for payment",
    );
  }
}

function assertCanEdit(status: RequisitionStatus) {
  if (!["DRAFT", "DIRECTOR_RETURNED", "FINANCE_RETURNED"].includes(status)) {
    throw new AppError(409, "REQUISITION_NOT_EDITABLE", "This requisition can no longer be edited");
  }
}

async function findRequisition(id: string) {
  const requisition = await prisma.requisition.findUnique({
    where: { id },
    include: requisitionInclude,
  });
  if (!requisition) {
    throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
  }
  return requisition;
}

async function createAuditLog(
  transaction: Prisma.TransactionClient,
  input: {
    requisitionId: string;
    actorId: string;
    actorRole: Role;
    action: RequisitionAction;
    fromStatus: RequisitionStatus;
    toStatus: RequisitionStatus;
    note?: string;
  },
) {
  await transaction.requisitionApprovalLog.create({
    data: {
      ...input,
      note: input.note || null,
    },
  });
}

export async function createRequisition(
  input: RequisitionInput,
  files: Express.Multer.File[],
  requestedById: string,
) {
  assertPaymentDetails(input);
  const uploadedFiles: {
    originalName: string;
    stored: Awaited<ReturnType<typeof localStorageService.saveFile>>;
  }[] = [];
  try {
    for (const file of files) {
      uploadedFiles.push({
        originalName: file.originalname,
        stored: await localStorageService.saveFile(file, "requisitions"),
      });
    }
    const id = randomUUID();
    return await prisma.requisition.create({
      data: {
        id,
        requestNumber: `REQ-${new Date().getFullYear()}-${id.slice(0, 8).toUpperCase()}`,
        title: input.title,
        description: input.description,
        category: input.category,
        requiresPayment: input.requiresPayment,
        amount: input.requiresPayment ? input.amount : 0,
        beneficiaryName: input.requiresPayment ? input.beneficiaryName ?? null : null,
        destinationProvider: input.requiresPayment ? input.destinationProvider ?? null : null,
        destinationAccount: input.requiresPayment ? input.destinationAccount ?? null : null,
        requestedById,
        documents: {
          create: uploadedFiles.map(({ originalName, stored }) => ({
            originalName,
            storageKey: stored.storageKey,
            mimeType: stored.mimeType,
            sizeBytes: stored.fileSize,
          })),
        },
      },
      include: requisitionInclude,
    });
  } catch (error) {
    await Promise.allSettled(
      uploadedFiles.map(({ stored }) => localStorageService.deleteFile(stored.storageKey)),
    );
    throw error;
  }
}

export async function updateRequisition(
  id: string,
  input: RequisitionUpdate,
  actorId: string,
  actorRole: Role,
) {
  const existing = await prisma.requisition.findUnique({ where: { id } });
  if (!existing) {
    throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
  }
  if (existing.requestedById !== actorId && actorRole !== "SYSTEM_ADMIN") {
    throw new AppError(403, "REQUISITION_EDIT_FORBIDDEN", "Only the requester can edit this requisition");
  }
  assertCanEdit(existing.status);
  const merged = {
    title: input.title ?? existing.title,
    description: input.description ?? existing.description,
    category: input.category ?? existing.category,
    requiresPayment: input.requiresPayment ?? existing.requiresPayment,
    amount: input.amount ?? Number(existing.amount),
    beneficiaryName: input.beneficiaryName ?? existing.beneficiaryName ?? undefined,
    destinationProvider: input.destinationProvider ?? existing.destinationProvider ?? undefined,
    destinationAccount: input.destinationAccount ?? existing.destinationAccount ?? undefined,
  };
  assertPaymentDetails(merged);

  const updated = await prisma.requisition.updateMany({
    where: { id, status: existing.status },
    data: {
      ...input,
      amount: merged.requiresPayment ? merged.amount : 0,
      beneficiaryName: merged.requiresPayment ? merged.beneficiaryName ?? null : null,
      destinationProvider: merged.requiresPayment ? merged.destinationProvider ?? null : null,
      destinationAccount: merged.requiresPayment ? merged.destinationAccount ?? null : null,
    },
  });
  if (updated.count !== 1) {
    throw new AppError(409, "REQUISITION_STATE_CHANGED", "The requisition changed during editing; refresh and try again");
  }
  return findRequisition(id);
}

export async function addRequisitionDocuments(
  id: string,
  files: Express.Multer.File[],
  actorId: string,
  actorRole: Role,
) {
  const requisition = await prisma.requisition.findUnique({ where: { id } });
  if (!requisition) {
    throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
  }
  if (requisition.requestedById !== actorId && actorRole !== "SYSTEM_ADMIN") {
    throw new AppError(403, "REQUISITION_EDIT_FORBIDDEN", "Only the requester can add documents");
  }
  assertCanEdit(requisition.status);
  if (files.length === 0) {
    throw new AppError(400, "DOCUMENTS_REQUIRED", "Select at least one document to upload");
  }

  const uploadedFiles: {
    originalName: string;
    stored: Awaited<ReturnType<typeof localStorageService.saveFile>>;
  }[] = [];
  try {
    for (const file of files) {
      uploadedFiles.push({
        originalName: file.originalname,
        stored: await localStorageService.saveFile(file, "requisitions"),
      });
    }
    await prisma.requisitionDocument.createMany({
      data: uploadedFiles.map(({ originalName, stored }) => ({
        requisitionId: id,
        originalName,
        storageKey: stored.storageKey,
        mimeType: stored.mimeType,
        sizeBytes: stored.fileSize,
      })),
    });
  } catch (error) {
    await Promise.allSettled(
      uploadedFiles.map(({ stored }) => localStorageService.deleteFile(stored.storageKey)),
    );
    throw error;
  }
  return findRequisition(id);
}

export async function submitRequisition(id: string, actorId: string, actorRole: Role) {
  const existing = await prisma.requisition.findUnique({ where: { id } });
  if (!existing) {
    throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
  }
  if (existing.requestedById !== actorId && actorRole !== "SYSTEM_ADMIN") {
    throw new AppError(403, "REQUISITION_SUBMIT_FORBIDDEN", "Only the requester can submit this requisition");
  }
  if (!["DRAFT", "DIRECTOR_RETURNED", "FINANCE_RETURNED"].includes(existing.status)) {
    throw new AppError(409, "REQUISITION_NOT_SUBMITTABLE", "This requisition cannot be submitted in its current state");
  }
  assertPaymentDetails({
    title: existing.title,
    description: existing.description,
    category: existing.category,
    requiresPayment: existing.requiresPayment,
    amount: Number(existing.amount),
    beneficiaryName: existing.beneficiaryName ?? undefined,
    destinationProvider: existing.destinationProvider ?? undefined,
    destinationAccount: existing.destinationAccount ?? undefined,
  });

  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.requisition.updateMany({
      where: { id, status: existing.status },
      data: { status: "PENDING_DIRECTOR", submittedAt: new Date() },
    });
    if (updated.count !== 1) {
      throw new AppError(409, "REQUISITION_STATE_CHANGED", "The requisition changed before submission; refresh and try again");
    }
    await createAuditLog(transaction, {
      requisitionId: id,
      actorId,
      actorRole,
      action: "SUBMITTED",
      fromStatus: existing.status,
      toStatus: "PENDING_DIRECTOR",
    });
    await notifyRole(transaction, "DIRECTOR", {
      title: "Requisition awaiting approval",
      message: existing.title,
      type: "WORKFLOW",
      entityType: "requisition",
      entityId: id,
      href: "/portal/requisitions",
    });
  });
  return findRequisition(id);
}

export async function reviewByDirector(
  id: string,
  actorId: string,
  actorRole: Role,
  action: "APPROVE" | "RETURN" | "REJECT",
  note?: string,
) {
  const existing = await prisma.requisition.findUnique({ where: { id } });
  if (!existing) {
    throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
  }
  if (existing.status !== "PENDING_DIRECTOR") {
    throw new AppError(409, "REQUISITION_NOT_AWAITING_DIRECTOR", "This requisition is not awaiting Director review");
  }
  const toStatus: RequisitionStatus =
    action === "APPROVE"
      ? existing.requiresPayment ? "PENDING_FINANCE" : "APPROVED"
      : action === "RETURN"
        ? "DIRECTOR_RETURNED"
        : "REJECTED";
  const logAction: RequisitionAction =
    action === "APPROVE" ? "APPROVED" : action === "RETURN" ? "RETURNED" : "REJECTED";

  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.requisition.updateMany({
      where: { id, status: "PENDING_DIRECTOR" },
      data: { status: toStatus },
    });
    if (updated.count !== 1) {
      throw new AppError(409, "REQUISITION_STATE_CHANGED", "The requisition changed during review; refresh and try again");
    }
    await createAuditLog(transaction, {
      requisitionId: id,
      actorId,
      actorRole,
      action: logAction,
      fromStatus: "PENDING_DIRECTOR",
      toStatus,
      note,
    });
    await notifyUsers(transaction, [existing.requestedById], {
      title: action === "APPROVE" ? "Requisition approved by Director" : `Requisition ${action.toLowerCase()}ed`,
      message: note || existing.title,
      type: "WORKFLOW",
      entityType: "requisition",
      entityId: id,
      href: "/portal/requisitions",
    });
    if (toStatus === "PENDING_FINANCE") {
      await notifyRole(transaction, "FINANCE", {
        title: "Requisition awaiting Finance review",
        message: existing.title,
        type: "WORKFLOW",
        entityType: "requisition",
        entityId: id,
        href: "/portal/requisitions",
      });
    }
  });
  return findRequisition(id);
}

export async function reviewByFinance(
  id: string,
  actorId: string,
  actorRole: Role,
  action: "APPROVE_PAYMENT" | "RETURN",
  note?: string,
) {
  const existing = await prisma.requisition.findUnique({ where: { id } });
  if (!existing) {
    throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
  }
  if (existing.status !== "PENDING_FINANCE") {
    throw new AppError(409, "REQUISITION_NOT_AWAITING_FINANCE", "This requisition is not awaiting Finance review");
  }
  const toStatus: RequisitionStatus =
    action === "APPROVE_PAYMENT" ? "FINANCE_REVIEWED" : "FINANCE_RETURNED";

  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.requisition.updateMany({
      where: { id, status: "PENDING_FINANCE" },
      data: { status: toStatus },
    });
    if (updated.count !== 1) {
      throw new AppError(409, "REQUISITION_STATE_CHANGED", "The requisition changed during review; refresh and try again");
    }
    await createAuditLog(transaction, {
      requisitionId: id,
      actorId,
      actorRole,
      action: action === "APPROVE_PAYMENT" ? "FINANCE_APPROVED" : "RETURNED",
      fromStatus: "PENDING_FINANCE",
      toStatus,
      note,
    });
    await notifyUsers(transaction, [existing.requestedById], {
      title: action === "APPROVE_PAYMENT" ? "Requisition payment approved" : "Requisition returned by Finance",
      message: note || existing.title,
      type: "WORKFLOW",
      entityType: "requisition",
      entityId: id,
      href: "/portal/requisitions",
    });
  });
  return findRequisition(id);
}

export async function recordPayment(
  id: string,
  actorId: string,
  actorRole: Role,
  input: {
    amount: number;
    method: "CASH" | "BANK_TRANSFER" | "AIRTEL_MONEY" | "TNM_MPAMBA" | "OTHER";
    reference?: string;
    notes?: string;
    paidAt?: Date;
  },
  receipt?: Express.Multer.File,
) {
  if (!receipt) {
    throw new AppError(400, "PAYMENT_RECEIPT_REQUIRED", "Upload the transfer receipt to record payment");
  }
  const existing = await prisma.requisition.findUnique({ where: { id } });
  if (!existing) {
    throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
  }
  if (!["FINANCE_REVIEWED", "PARTIALLY_PAID"].includes(existing.status)) {
    throw new AppError(409, "REQUISITION_NOT_PAYABLE", "Finance must review this requisition before payment is recorded");
  }
  if (input.amount > Number(existing.amount) - Number(existing.amountPaid)) {
    throw new AppError(400, "PAYMENT_EXCEEDS_BALANCE", "Payment cannot exceed the remaining approved amount");
  }

  const stored = await localStorageService.saveFile(receipt, "requisitions");
  const amountPaid = Number(existing.amountPaid) + input.amount;
  const toStatus: RequisitionStatus =
    amountPaid >= Number(existing.amount) ? "PAID" : "PARTIALLY_PAID";

  try {
    await prisma.$transaction(async (transaction) => {
      const updated = await transaction.requisition.updateMany({
        where: {
          id,
          status: existing.status,
          amountPaid: existing.amountPaid,
        },
        data: {
          amountPaid: { increment: input.amount },
          status: toStatus,
        },
      });
      if (updated.count !== 1) {
        throw new AppError(409, "REQUISITION_STATE_CHANGED", "Payment state changed; refresh and try again");
      }

      await transaction.requisitionPayment.create({
        data: {
          requisitionId: id,
          amount: input.amount,
          method: input.method,
          reference: input.reference || null,
          notes: input.notes || null,
          paidAt: input.paidAt,
          recordedById: actorId,
          receiptOriginalName: receipt.originalname,
          receiptStorageKey: stored.storageKey,
          receiptMimeType: stored.mimeType,
          receiptSizeBytes: stored.fileSize,
        },
      });
      await createAuditLog(transaction, {
        requisitionId: id,
        actorId,
        actorRole,
        action: "PAYMENT_RECORDED",
        fromStatus: existing.status,
        toStatus,
        note: input.reference ? `External transfer reference: ${input.reference}` : undefined,
      });
      await notifyUsers(transaction, [existing.requestedById], {
        title: toStatus === "PAID" ? "Requisition payment completed" : "Requisition payment recorded",
        message: existing.title,
        type: "WORKFLOW",
        entityType: "requisition",
        entityId: id,
        href: "/portal/requisitions",
      });
    });
  } catch (error) {
    await Promise.allSettled([localStorageService.deleteFile(stored.storageKey)]);
    throw error;
  }
  return findRequisition(id);
}

export async function listRequisitions(
  query: {
    status?: RequisitionStatus;
    search?: string;
    page: number;
    limit: number;
  },
  actorRole: Role,
) {
  const where: Prisma.RequisitionWhereInput = {};
  if (query.status) where.status = query.status;
  if (actorRole === "FINANCE") {
    where.requiresPayment = true;
  }
  if (query.search) {
    where.OR = [
      { requestNumber: { contains: query.search } },
      { title: { contains: query.search } },
      { beneficiaryName: { contains: query.search } },
    ];
  }
  const [items, total] = await prisma.$transaction([
    prisma.requisition.findMany({
      where,
      include: requisitionInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.requisition.count({ where }),
  ]);
  return { items, total, page: query.page, limit: query.limit };
}

export async function listRequisitionPayments(category?: RequisitionInput["category"]) {
  return prisma.requisitionPayment.findMany({
    where: {
      requisition: {
        is: {
          requiresPayment: true,
          ...(category ? { category } : {}),
        },
      },
    },
    select: {
      id: true,
      amount: true,
      method: true,
      reference: true,
      notes: true,
      paidAt: true,
      receiptOriginalName: true,
      receiptMimeType: true,
      receiptSizeBytes: true,
      recordedBy: {
        select: { id: true, firstName: true, surname: true, role: true },
      },
      requisition: {
        select: {
          id: true,
          requestNumber: true,
          title: true,
          category: true,
          amount: true,
          amountPaid: true,
          status: true,
          beneficiaryName: true,
          requestedBy: {
            select: { firstName: true, surname: true },
          },
        },
      },
    },
    orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
  });
}

export async function getRequisition(id: string, actorRole: Role) {
  const requisition = await findRequisition(id);
  if (actorRole === "FINANCE" && !requisition.requiresPayment) {
    throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
  }
  return requisition;
}
