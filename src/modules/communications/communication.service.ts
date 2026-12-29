import { randomUUID } from "node:crypto";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type {
  AnnouncementCategory,
  CommunicationAudience,
  InstitutionalEventAction,
  InstitutionalEventCategory,
  InstitutionalEventStatus,
  Prisma,
  Role,
} from "../../generated/prisma/client.js";
import { storageService } from "../../integrations/storage/storage.service.js";
import { notifyRole, notifyUsers } from "../notifications/notification.service.js";

type RecipientInput = {
  audience: CommunicationAudience;
  recipientIds: string[];
};

const announcementInclude = {
  createdBy: {
    select: { id: true, firstName: true, middleName: true, surname: true, role: true },
  },
  requisition: {
    select: { id: true, requestNumber: true, title: true },
  },
  _count: { select: { recipients: true } },
} satisfies Prisma.AnnouncementInclude;

const eventInclude = {
  createdBy: {
    select: { id: true, firstName: true, middleName: true, surname: true, role: true },
  },
  recipients: {
    select: {
      user: {
        select: { id: true, firstName: true, middleName: true, surname: true, role: true },
      },
    },
  },
  approvalLogs: {
    orderBy: { createdAt: "asc" as const },
    include: {
      actor: {
        select: { id: true, firstName: true, middleName: true, surname: true, role: true },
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
        select: { id: true, firstName: true, middleName: true, surname: true, role: true },
      },
    },
  },
} satisfies Prisma.InstitutionalEventInclude;

async function resolveRecipientIds(
  transaction: Prisma.TransactionClient,
  input: RecipientInput,
) {
  const ids = [...new Set(input.recipientIds)];
  const where: Prisma.UserWhereInput = { isActive: true };
  if (input.audience === "STUDENTS") {
    where.role = "STUDENT";
    where.student = { is: { status: "ACTIVE" } };
  } else if (input.audience === "STAFF") {
    where.role = { not: "STUDENT" };
  } else if (input.audience === "SPECIFIC_USERS") {
    where.id = { in: ids };
  }
  const users = await transaction.user.findMany({
    where,
    select: { id: true },
  });
  if (
    input.audience === "SPECIFIC_USERS" &&
    (ids.length === 0 || users.length !== ids.length)
  ) {
    throw new AppError(
      400,
      "INVALID_RECIPIENTS",
      "One or more selected recipients do not exist or are inactive",
    );
  }
  return users.map((user) => user.id);
}

export async function searchRecipients(search: string) {
  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      ...(search
        ? {
            OR: [
              { firstName: { contains: search } },
              { middleName: { contains: search } },
              { surname: { contains: search } },
              { email: { contains: search } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      firstName: true,
      middleName: true,
      surname: true,
      email: true,
      role: true,
    },
    orderBy: [{ surname: "asc" }, { firstName: "asc" }],
    take: 25,
  });
  return users.map((user) => ({
    ...user,
    fullName: [user.firstName, user.middleName, user.surname].filter(Boolean).join(" "),
  }));
}

export async function createAnnouncement(
  input: {
    title: string;
    body: string;
    category: AnnouncementCategory;
    audience: CommunicationAudience;
    recipientIds: string[];
    expiresAt?: Date;
  },
  createdById: string,
) {
  return prisma.$transaction(async (transaction) => {
    const userIds = await resolveRecipientIds(transaction, input);
    const announcement = await transaction.announcement.create({
      data: {
        title: input.title,
        body: input.body,
        category: input.category,
        audience: input.audience,
        createdById,
        expiresAt: input.expiresAt,
        recipients: { createMany: { data: userIds.map((userId) => ({ userId })) } },
      },
      include: announcementInclude,
    });
    await notifyUsers(transaction, userIds, {
      title: input.title,
      message: input.body,
      type: "ANNOUNCEMENT",
      entityType: "announcement",
      entityId: announcement.id,
      href: "/portal/announcements",
    });
    return announcement;
  });
}

export async function createAnnouncementFromRequisition(
  requisitionId: string,
  input: {
    title: string;
    body: string;
    category: AnnouncementCategory;
    audience: CommunicationAudience;
    recipientIds: string[];
    expiresAt?: Date;
  },
  createdById: string,
) {
  return prisma.$transaction(async (transaction) => {
    const requisition = await transaction.requisition.findUnique({
      where: { id: requisitionId },
      select: { id: true, title: true, requestNumber: true, status: true, requiresPayment: true },
    });
    if (!requisition) {
      throw new AppError(404, "REQUISITION_NOT_FOUND", "Requisition not found");
    }
    if (requisition.status !== "APPROVED" || requisition.requiresPayment) {
      throw new AppError(
        409,
        "REQUISITION_NOT_ANNOUNCEABLE",
        "Only approved requisitions that do not require payment can be announced",
      );
    }
    if (
      await transaction.announcement.findUnique({
        where: { requisitionId },
        select: { id: true },
      })
    ) {
      throw new AppError(
        409,
        "REQUISITION_ALREADY_ANNOUNCED",
        "An announcement has already been created for this requisition",
      );
    }
    const userIds = await resolveRecipientIds(transaction, input);
    const announcement = await transaction.announcement.create({
      data: {
        title: input.title,
        body: input.body,
        category: input.category,
        audience: input.audience,
        createdById,
        requisitionId,
        expiresAt: input.expiresAt,
        recipients: { createMany: { data: userIds.map((userId) => ({ userId })) } },
      },
      include: announcementInclude,
    });
    await notifyUsers(transaction, userIds, {
      title: input.title,
      message: input.body,
      type: "ANNOUNCEMENT",
      entityType: "announcement",
      entityId: announcement.id,
      href: "/portal/announcements",
    });
    return announcement;
  });
}

export async function listAnnouncements(
  query: {
    category?: AnnouncementCategory;
    page: number;
    limit: number;
  },
  actorId: string,
  actorRole: Role,
) {
  const where: Prisma.AnnouncementWhereInput = {
    ...(query.category ? { category: query.category } : {}),
  };
  if (["SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"].includes(actorRole)) {
    where.status = "PUBLISHED";
  } else {
    where.status = "PUBLISHED";
    where.recipients = { some: { userId: actorId } };
  }
  where.OR = [{ expiresAt: null }, { expiresAt: { gt: new Date() } }];
  const [items, total] = await prisma.$transaction([
    prisma.announcement.findMany({
      where,
      include: announcementInclude,
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.announcement.count({ where }),
  ]);
  return { items, total, page: query.page, limit: query.limit };
}

async function findEvent(id: string) {
  const event = await prisma.institutionalEvent.findUnique({
    where: { id },
    include: eventInclude,
  });
  if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
  return event;
}

async function createEventLog(
  transaction: Prisma.TransactionClient,
  input: {
    eventId: string;
    actorId: string;
    actorRole: Role;
    action: InstitutionalEventAction;
    fromStatus: InstitutionalEventStatus;
    toStatus: InstitutionalEventStatus;
    note?: string;
  },
) {
  await transaction.institutionalEventLog.create({
    data: { ...input, note: input.note || null },
  });
}

function scheduledNotification(event: { id: string; title: string; startsAt: Date }) {
  return {
    title: `Event scheduled: ${event.title}`,
    message: `This event is scheduled for ${event.startsAt.toLocaleString()}.`,
    type: "EVENT" as const,
    entityType: "event",
    entityId: event.id,
    href: "/portal/events",
  };
}

export async function createEvent(
  input: {
    title: string;
    description: string;
    location: string;
    spoc: string;
    startsAt: Date;
    endsAt?: Date;
    category: InstitutionalEventCategory;
    audience: CommunicationAudience;
    recipientIds: string[];
    requiresDirectorApproval: boolean;
    requiresPayment: boolean;
    amount: number;
    beneficiaryName?: string;
    destinationProvider?: string;
    destinationAccount?: string;
  },
  createdById: string,
) {
  const id = randomUUID();
  return prisma.$transaction(async (transaction) => {
    const userIds = await resolveRecipientIds(transaction, input);
    return transaction.institutionalEvent.create({
      data: {
        id,
        title: input.title,
        description: input.description,
        location: input.location,
        spoc: input.spoc,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        category: input.category,
        audience: input.audience,
        requiresDirectorApproval: input.requiresDirectorApproval,
        requiresPayment: input.requiresPayment,
        amount: input.requiresPayment ? input.amount : 0,
        beneficiaryName: input.requiresPayment ? input.beneficiaryName : null,
        destinationProvider: input.requiresPayment ? input.destinationProvider : null,
        destinationAccount: input.requiresPayment ? input.destinationAccount : null,
        createdById,
        recipients: { createMany: { data: userIds.map((userId) => ({ userId })) } },
      },
      include: eventInclude,
    });
  });
}

export async function listEvents(
  query: {
    category?: InstitutionalEventCategory;
    status?: InstitutionalEventStatus;
    page: number;
    limit: number;
  },
  actorId: string,
  actorRole: Role,
) {
  const where: Prisma.InstitutionalEventWhereInput = {};
  if (query.category) where.category = query.category;
  if (["SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"].includes(actorRole)) {
    if (query.status) where.status = query.status;
  } else if (actorRole === "DIRECTOR") {
    where.status = "PENDING_DIRECTOR";
    if (query.status && query.status !== "PENDING_DIRECTOR") where.id = "no-matching-event";
  } else if (actorRole === "FINANCE") {
    where.requiresPayment = true;
    const financeStatuses: InstitutionalEventStatus[] = [
      "PENDING_FINANCE",
      "FINANCE_REVIEWED",
      "PARTIALLY_PAID",
    ];
    if (query.status && !financeStatuses.includes(query.status)) {
      where.id = "no-matching-event";
    } else {
      where.status = query.status ?? { in: financeStatuses };
    }
  } else {
    where.recipients = { some: { userId: actorId } };
    where.status = query.status
      ? query.status
      : { in: ["SCHEDULED", "COMPLETED", "CANCELLED"] };
    if (query.status && !["SCHEDULED", "COMPLETED", "CANCELLED"].includes(query.status)) {
      where.id = "no-matching-event";
    }
  }
  const [items, total] = await prisma.$transaction([
    prisma.institutionalEvent.findMany({
      where,
      include: eventInclude,
      orderBy: [{ startsAt: "asc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.institutionalEvent.count({ where }),
  ]);
  return { items, total, page: query.page, limit: query.limit };
}

export async function submitEvent(id: string, actorId: string, actorRole: Role) {
  const event = await prisma.institutionalEvent.findUnique({ where: { id } });
  if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
  if (event.createdById !== actorId && actorRole !== "SYSTEM_ADMIN") {
    throw new AppError(403, "EVENT_SUBMIT_FORBIDDEN", "Only the event creator can submit it");
  }
  if (!["DRAFT", "DIRECTOR_RETURNED", "FINANCE_RETURNED"].includes(event.status)) {
    throw new AppError(409, "EVENT_NOT_SUBMITTABLE", "This event cannot be submitted in its current state");
  }
  const toStatus: InstitutionalEventStatus = event.requiresDirectorApproval
    ? "PENDING_DIRECTOR"
    : event.requiresPayment
      ? "PENDING_FINANCE"
      : "SCHEDULED";
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.institutionalEvent.updateMany({
      where: { id, status: event.status },
      data: { status: toStatus, submittedAt: new Date() },
    });
    if (updated.count !== 1) {
      throw new AppError(409, "EVENT_STATE_CHANGED", "The event changed during submission; refresh and try again");
    }
    await createEventLog(transaction, {
      eventId: id,
      actorId,
      actorRole,
      action: "SUBMITTED",
      fromStatus: event.status,
      toStatus,
    });
    if (toStatus === "PENDING_DIRECTOR") {
      await notifyRole(transaction, "DIRECTOR", {
        title: "Event awaiting approval",
        message: event.title,
        type: "WORKFLOW",
        entityType: "event",
        entityId: id,
        href: "/portal/events",
      });
    } else if (toStatus === "PENDING_FINANCE") {
      await notifyRole(transaction, "FINANCE", {
        title: "Event awaiting Finance review",
        message: event.title,
        type: "WORKFLOW",
        entityType: "event",
        entityId: id,
        href: "/portal/events",
      });
    } else {
      const recipients = await transaction.eventRecipient.findMany({
        where: { eventId: id },
        select: { userId: true },
      });
      await notifyUsers(transaction, recipients.map((recipient) => recipient.userId), scheduledNotification(event));
    }
  });
  return findEvent(id);
}

export async function reviewEventByDirector(
  id: string,
  actorId: string,
  actorRole: Role,
  action: "APPROVE" | "RETURN" | "REJECT",
  note?: string,
) {
  const event = await prisma.institutionalEvent.findUnique({ where: { id } });
  if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
  if (event.status !== "PENDING_DIRECTOR") {
    throw new AppError(409, "EVENT_NOT_AWAITING_DIRECTOR", "This event is not awaiting Director review");
  }
  const toStatus: InstitutionalEventStatus = action === "APPROVE"
    ? event.requiresPayment ? "PENDING_FINANCE" : "SCHEDULED"
    : action === "RETURN" ? "DIRECTOR_RETURNED" : "REJECTED";
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.institutionalEvent.updateMany({
      where: { id, status: "PENDING_DIRECTOR" },
      data: { status: toStatus },
    });
    if (updated.count !== 1) {
      throw new AppError(409, "EVENT_STATE_CHANGED", "The event changed during review; refresh and try again");
    }
    await createEventLog(transaction, {
      eventId: id,
      actorId,
      actorRole,
      action: action === "APPROVE" ? "APPROVED" : action === "RETURN" ? "RETURNED" : "REJECTED",
      fromStatus: "PENDING_DIRECTOR",
      toStatus,
      note,
    });
    await notifyUsers(transaction, [event.createdById], {
      title: action === "APPROVE" ? "Event approved by Director" : `Event ${action.toLowerCase()}ed`,
      message: note || event.title,
      type: "WORKFLOW",
      entityType: "event",
      entityId: id,
      href: "/portal/events",
    });
    if (toStatus === "PENDING_FINANCE") {
      await notifyRole(transaction, "FINANCE", {
        title: "Event awaiting Finance review",
        message: event.title,
        type: "WORKFLOW",
        entityType: "event",
        entityId: id,
        href: "/portal/events",
      });
    } else if (toStatus === "SCHEDULED") {
      const recipients = await transaction.eventRecipient.findMany({
        where: { eventId: id },
        select: { userId: true },
      });
      await notifyUsers(transaction, recipients.map((recipient) => recipient.userId), scheduledNotification(event));
    }
  });
  return findEvent(id);
}

export async function reviewEventByFinance(
  id: string,
  actorId: string,
  actorRole: Role,
  action: "APPROVE_PAYMENT" | "RETURN",
  note?: string,
) {
  const event = await prisma.institutionalEvent.findUnique({ where: { id } });
  if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
  if (event.status !== "PENDING_FINANCE") {
    throw new AppError(409, "EVENT_NOT_AWAITING_FINANCE", "This event is not awaiting Finance review");
  }
  const toStatus: InstitutionalEventStatus =
    action === "APPROVE_PAYMENT" ? "FINANCE_REVIEWED" : "FINANCE_RETURNED";
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.institutionalEvent.updateMany({
      where: { id, status: "PENDING_FINANCE" },
      data: { status: toStatus },
    });
    if (updated.count !== 1) {
      throw new AppError(409, "EVENT_STATE_CHANGED", "The event changed during review; refresh and try again");
    }
    await createEventLog(transaction, {
      eventId: id,
      actorId,
      actorRole,
      action: action === "APPROVE_PAYMENT" ? "FINANCE_APPROVED" : "RETURNED",
      fromStatus: "PENDING_FINANCE",
      toStatus,
      note,
    });
    await notifyUsers(transaction, [event.createdById], {
      title: action === "APPROVE_PAYMENT" ? "Event payment approved" : "Event returned by Finance",
      message: note || event.title,
      type: "WORKFLOW",
      entityType: "event",
      entityId: id,
      href: "/portal/events",
    });
  });
  return findEvent(id);
}

export async function recordEventPayment(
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
    throw new AppError(400, "EVENT_RECEIPT_REQUIRED", "Upload the transfer receipt to record payment");
  }
  const event = await prisma.institutionalEvent.findUnique({ where: { id } });
  if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
  if (!["FINANCE_REVIEWED", "PARTIALLY_PAID"].includes(event.status)) {
    throw new AppError(409, "EVENT_NOT_PAYABLE", "Finance must review this event before recording payment");
  }
  if (input.amount > Number(event.amount) - Number(event.amountPaid)) {
    throw new AppError(400, "PAYMENT_EXCEEDS_BALANCE", "Payment cannot exceed the remaining approved amount");
  }
  const stored = await storageService.saveFile(receipt, "general");
  const amountPaid = Number(event.amountPaid) + input.amount;
  const toStatus: InstitutionalEventStatus =
    amountPaid >= Number(event.amount) ? "SCHEDULED" : "PARTIALLY_PAID";
  try {
    await prisma.$transaction(async (transaction) => {
      const updated = await transaction.institutionalEvent.updateMany({
        where: { id, status: event.status, amountPaid: event.amountPaid },
        data: { amountPaid: { increment: input.amount }, status: toStatus },
      });
      if (updated.count !== 1) {
        throw new AppError(409, "EVENT_STATE_CHANGED", "Payment state changed; refresh and try again");
      }
      await transaction.institutionalEventPayment.create({
        data: {
          eventId: id,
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
      await createEventLog(transaction, {
        eventId: id,
        actorId,
        actorRole,
        action: "PAYMENT_RECORDED",
        fromStatus: event.status,
        toStatus,
        note: input.reference ? `External transfer reference: ${input.reference}` : undefined,
      });
      await notifyUsers(transaction, [event.createdById], {
        title: toStatus === "SCHEDULED" ? "Event payment completed" : "Event payment recorded",
        message: event.title,
        type: "WORKFLOW",
        entityType: "event",
        entityId: id,
        href: "/portal/events",
      });
      if (toStatus === "SCHEDULED") {
        const recipients = await transaction.eventRecipient.findMany({
          where: { eventId: id },
          select: { userId: true },
        });
        await notifyUsers(transaction, recipients.map((recipient) => recipient.userId), scheduledNotification(event));
      }
    });
  } catch (error) {
    await storageService.deleteFile(stored.storageKey);
    throw error;
  }
  return findEvent(id);
}

export async function getEventPaymentReceipt(eventId: string, paymentId: string) {
  const payment = await prisma.institutionalEventPayment.findFirst({
    where: { id: paymentId, eventId },
    select: { receiptOriginalName: true, receiptStorageKey: true },
  });
  if (!payment) {
    throw new AppError(404, "EVENT_RECEIPT_NOT_FOUND", "Event payment receipt not found");
  }
  const stored = await storageService.open(payment.receiptStorageKey);
  return { stored, originalName: payment.receiptOriginalName };
}

export async function changeEventStatus(
  id: string,
  actorId: string,
  actorRole: Role,
  status: "COMPLETED" | "CANCELLED",
  note?: string,
) {
  const event = await prisma.institutionalEvent.findUnique({ where: { id } });
  if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
  if (
    event.createdById !== actorId &&
    !["SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"].includes(actorRole)
  ) {
    throw new AppError(403, "EVENT_UPDATE_FORBIDDEN", "Only Secretariat can update this event");
  }
  if (event.status !== "SCHEDULED") {
    throw new AppError(409, "EVENT_NOT_SCHEDULED", "Only scheduled events can be completed or cancelled");
  }
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.institutionalEvent.updateMany({
      where: { id, status: "SCHEDULED" },
      data: { status },
    });
    if (updated.count !== 1) {
      throw new AppError(409, "EVENT_STATE_CHANGED", "The event changed; refresh and try again");
    }
    await createEventLog(transaction, {
      eventId: id,
      actorId,
      actorRole,
      action: status,
      fromStatus: "SCHEDULED",
      toStatus: status,
      note,
    });
    const recipients = await transaction.eventRecipient.findMany({
      where: { eventId: id },
      select: { userId: true },
    });
    await notifyUsers(transaction, recipients.map((recipient) => recipient.userId), {
      title: status === "COMPLETED" ? `Event completed: ${event.title}` : `Event cancelled: ${event.title}`,
      message: note || event.title,
      type: "EVENT",
      entityType: "event",
      entityId: id,
      href: "/portal/events",
    });
  });
  return findEvent(id);
}

export async function getDashboard(actorId: string) {
  const [
    applications,
    applicationsAwaitingReview,
    applicationsProcessed,
    qualifiedCandidates,
    nextEvent,
    batchesAwaitingApproval,
    approvedBatches,
    finalizedBatches,
    admittedCandidates,
    enrolledCandidates,
    activeStudents,
    totalStudents,
    pendingRequisitions,
    completedRequisitions,
    pendingEvents,
    completedEvents,
    announcements,
    unreadNotifications,
    applicationDocuments,
    recordDocuments,
    requisitionDocuments,
    requisitionReceipts,
    eventReceipts,
  ] =
    await Promise.all([
      prisma.application.count(),
      prisma.application.count({ where: { status: { in: ["SUBMITTED", "UNDER_REVIEW"] } } }),
      prisma.application.count({
        where: {
          status: {
            in: [
              "RETURNED_FOR_CORRECTION",
              "VERIFIED",
              "NOT_QUALIFIED",
              "SELECTED",
              "AWAITING_APPROVAL",
              "APPROVED",
              "ADMITTED",
              "REJECTED",
              "WITHDRAWN",
              "READY_FOR_ENROLMENT",
              "ENROLLED",
            ],
          },
        },
      }),
      prisma.application.count({ where: { status: "VERIFIED" } }),
      prisma.institutionalEvent.findFirst({
        where: { status: "SCHEDULED", startsAt: { gte: new Date() } },
        orderBy: { startsAt: "asc" },
        select: { title: true, startsAt: true, location: true },
      }),
      prisma.admissionSelectionBatch.count({ where: { status: "SUBMITTED_FOR_APPROVAL" } }),
      prisma.admissionSelectionBatch.count({ where: { status: "APPROVED" } }),
      prisma.admissionSelectionBatch.count({ where: { status: "FINALIZED" } }),
      prisma.application.count({
        where: { status: { in: ["ADMITTED", "READY_FOR_ENROLMENT"] } },
      }),
      prisma.application.count({ where: { status: "ENROLLED" } }),
      prisma.student.count({ where: { status: "ACTIVE" } }),
      prisma.student.count(),
      prisma.requisition.count({
        where: { status: { in: ["PENDING_DIRECTOR", "PENDING_FINANCE"] } },
      }),
      prisma.requisition.count({ where: { status: { in: ["APPROVED", "PAID", "REJECTED"] } } }),
      prisma.institutionalEvent.count({
        where: { status: { in: ["PENDING_DIRECTOR", "PENDING_FINANCE"] } },
      }),
      prisma.institutionalEvent.count({ where: { status: "COMPLETED" } }),
      prisma.announcement.count({
        where: { createdById: actorId, status: "PUBLISHED" },
      }),
      prisma.inAppNotification.count({ where: { userId: actorId, readAt: null } }),
      prisma.applicationDocument.count(),
      prisma.recordDocument.count(),
      prisma.requisitionDocument.count(),
      prisma.requisitionPayment.count({ where: { receiptStorageKey: { not: null } } }),
      prisma.institutionalEventPayment.count(),
    ]);
  return {
    applications,
    applicationsAwaitingReview,
    applicationsProcessed,
    qualifiedCandidates,
    nextEvent,
    batchesAwaitingApproval,
    approvedBatches,
    finalizedBatches,
    admittedCandidates,
    enrolledCandidates,
    activeStudents,
    totalStudents,
    pendingRequisitions,
    completedRequisitions,
    pendingEvents,
    completedEvents,
    announcements,
    unreadNotifications,
    archivedDocuments:
      applicationDocuments + recordDocuments + requisitionDocuments + requisitionReceipts + eventReceipts,
  };
}

export const communicationService = {
  searchRecipients,
  createAnnouncement,
  createAnnouncementFromRequisition,
  listAnnouncements,
  createEvent,
  listEvents,
  submitEvent,
  reviewEventByDirector,
  reviewEventByFinance,
  recordEventPayment,
  getEventPaymentReceipt,
  changeEventStatus,
  getDashboard,
};
