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
import { notifyUsers } from "../notifications/notification.service.js";

type RecipientInput = {
  audience: CommunicationAudience;
  recipientIds: string[];
};

const legacyEventStatuses: InstitutionalEventStatus[] = [
  "DRAFT", "PENDING_DIRECTOR", "DIRECTOR_RETURNED", "PENDING_FINANCE", "FINANCE_RETURNED", "FINANCE_REVIEWED",
];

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
  spocUser: { select: { id: true, firstName: true, middleName: true, surname: true, email: true, role: true } },
  attachments: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true } },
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
  allowEmptySpecific = false,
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
    ((!allowEmptySpecific && ids.length === 0) || users.length !== ids.length)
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
  const terms = search.trim().split(/\s+/).filter(Boolean);
  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      ...(terms.length
        ? {
            AND: terms.map((term) => ({ OR: [
              { firstName: { contains: term } },
              { middleName: { contains: term } },
              { surname: { contains: term } },
              { email: { contains: term } },
            ] })),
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
    recipientRoles?: Role[];
    expiresAt?: Date;
  },
  createdById: string,
) {
  return prisma.$transaction(async (transaction) => {
    const userIds = await resolveRecipientIds(transaction, input, Boolean(input.recipientRoles?.length));
    if (input.recipientRoles?.length) {
      const roleUsers = await transaction.user.findMany({ where: { isActive: true, role: { in: input.recipientRoles } }, select: { id: true } });
      userIds.push(...roleUsers.map((recipient) => recipient.id));
    }
    const uniqueUserIds = [...new Set(userIds)];
    const announcement = await transaction.announcement.create({
      data: {
        title: input.title,
        body: input.body,
        category: input.category,
        audience: input.recipientRoles?.length ? "SPECIFIC_USERS" : input.audience,
        createdById,
        expiresAt: input.expiresAt,
        recipients: { createMany: { data: uniqueUserIds.map((userId) => ({ userId })) } },
      },
      include: announcementInclude,
    });
    await notifyUsers(transaction, uniqueUserIds, {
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
    spocUserId?: string;
    startsAt: Date;
    endsAt?: Date;
    category: InstitutionalEventCategory;
    audience: CommunicationAudience;
    recipientIds: string[];
    recipientRoles: Role[];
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
    const userIds = await resolveRecipientIds(transaction, input, input.recipientRoles.length > 0);
    if (input.recipientRoles.length) {
      const roleUsers = await transaction.user.findMany({ where: { isActive: true, role: { in: input.recipientRoles } }, select: { id: true } });
      roleUsers.forEach((user) => userIds.push(user.id));
    }
    const spocUser = input.spocUserId ? await transaction.user.findFirst({ where: { id: input.spocUserId, isActive: true }, select: { id: true, firstName: true, middleName: true, surname: true } }) : null;
    if (input.spocUserId && !spocUser) throw new AppError(400, "INVALID_SPOC", "Select an active user as the SPOC");
    if (spocUser) userIds.push(spocUser.id);
    const event = await transaction.institutionalEvent.create({
      data: {
        id,
        title: input.title,
        description: input.description,
        location: input.location,
        spoc: spocUser ? [spocUser.firstName, spocUser.middleName, spocUser.surname].filter(Boolean).join(" ") : input.spoc,
        spocUserId: spocUser?.id,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        category: input.category,
        audience: input.audience,
        requiresDirectorApproval: false,
        requiresPayment: input.requiresPayment,
        amount: input.requiresPayment ? input.amount : 0,
        beneficiaryName: input.requiresPayment ? input.beneficiaryName : null,
        destinationProvider: input.requiresPayment ? input.destinationProvider : null,
        destinationAccount: input.requiresPayment ? input.destinationAccount : null,
        createdById,
        status: "SCHEDULED",
        submittedAt: new Date(),
        recipients: { createMany: { data: [...new Set(userIds)].map((userId) => ({ userId })) } },
      },
      include: eventInclude,
    });
    await notifyUsers(transaction, [...new Set(userIds)], scheduledNotification(event));
    return event;
  });
}

export async function updateEvent(
  id: string,
  input: {
    title: string;
    description: string;
    location: string;
    spoc: string;
    spocUserId: string;
    startsAt: Date;
    endsAt: Date | null;
    category: InstitutionalEventCategory;
    expectedUpdatedAt: Date;
    audience?: "SPECIFIC_USERS";
    recipientIds?: string[];
    recipientRoles?: Role[];
  },
  actorId: string,
  actorRole: Role,
) {
  return prisma.$transaction(async (transaction) => {
    const event = await transaction.institutionalEvent.findUnique({ where: { id }, select: { createdById: true, updatedAt: true } });
    if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
    if (event.createdById !== actorId && !["SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"].includes(actorRole)) {
      throw new AppError(403, "EVENT_EDIT_FORBIDDEN", "Only the event creator or event administrators can edit it");
    }
    if (event.updatedAt.getTime() !== input.expectedUpdatedAt.getTime()) {
      throw new AppError(409, "EVENT_STATE_CHANGED", "The event changed; refresh and try again");
    }
    const spocUser = await transaction.user.findFirst({ where: { id: input.spocUserId, isActive: true }, select: { id: true, firstName: true, middleName: true, surname: true } });
    if (!spocUser) throw new AppError(400, "INVALID_SPOC", "Select an active user as the person in charge");

    const replacingRecipients = input.audience === "SPECIFIC_USERS";
    let userIds: string[];
    if (replacingRecipients) {
      userIds = await resolveRecipientIds(transaction, { audience: "SPECIFIC_USERS", recipientIds: input.recipientIds ?? [] }, Boolean(input.recipientRoles?.length));
      if (input.recipientRoles?.length) {
        const roleUsers = await transaction.user.findMany({ where: { isActive: true, role: { in: input.recipientRoles } }, select: { id: true } });
        userIds.push(...roleUsers.map((user) => user.id));
      }
    } else {
      const recipients = await transaction.eventRecipient.findMany({ where: { eventId: id }, select: { userId: true } });
      userIds = recipients.map((recipient) => recipient.userId);
    }
    userIds = [...new Set([...userIds, spocUser.id])];
    const editTime = new Date(Math.max(Date.now(), input.expectedUpdatedAt.getTime() + 1));

    const updated = await transaction.institutionalEvent.updateMany({
      where: { id, updatedAt: input.expectedUpdatedAt },
      data: {
        title: input.title,
        description: input.description,
        location: input.location,
        spoc: [spocUser.firstName, spocUser.middleName, spocUser.surname].filter(Boolean).join(" "),
        spocUserId: spocUser.id,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        category: input.category,
        editedAt: editTime,
        updatedAt: editTime,
        ...(replacingRecipients ? { audience: "SPECIFIC_USERS" as const } : {}),
      },
    });
    if (updated.count !== 1) throw new AppError(409, "EVENT_STATE_CHANGED", "The event changed; refresh and try again");
    if (replacingRecipients) {
      await transaction.eventRecipient.deleteMany({ where: { eventId: id } });
      await transaction.eventRecipient.createMany({ data: userIds.map((userId) => ({ eventId: id, userId })) });
    } else {
      await transaction.eventRecipient.createMany({ data: [{ eventId: id, userId: spocUser.id }], skipDuplicates: true });
    }
    await notifyUsers(transaction, userIds, {
      title: `Event updated: ${input.title}`,
      message: "Event details have changed. Check the event for the latest date, time, and location.",
      type: "EVENT",
      entityType: "event",
      entityId: id,
      href: "/portal/events",
    });
    return transaction.institutionalEvent.findUniqueOrThrow({ where: { id }, include: eventInclude });
  });
}

export async function addEventAttachment(eventId: string, actorId: string, actorRole: Role, file?: Express.Multer.File) {
  if (!file) throw new AppError(400, "FILE_REQUIRED", "Select a document to attach");
  const allowed = new Set(["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "image/jpeg", "image/png", "image/webp"]);
  if (!allowed.has(file.mimetype)) throw new AppError(400, "UNSUPPORTED_FILE_TYPE", "Attach a document or image");
  const event = await prisma.institutionalEvent.findUnique({ where: { id: eventId }, select: { createdById: true } });
  if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
  if (event.createdById !== actorId && !["SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"].includes(actorRole)) throw new AppError(403, "EVENT_ATTACHMENT_FORBIDDEN", "Only the event creator or event administrators can attach documents");
  const stored = await storageService.saveFile(file, "general");
  try {
    return await prisma.eventAttachment.create({ data: { eventId, storageKey: stored.storageKey, originalName: file.originalname, mimeType: file.mimetype, sizeBytes: file.size } });
  } catch (error) {
    await storageService.deleteFile(stored.storageKey);
    throw error;
  }
}

export async function getEventAttachment(eventId: string, attachmentId: string, actorId: string, actorRole: Role) {
  const attachment = await prisma.eventAttachment.findFirst({ where: { id: attachmentId, eventId }, include: { event: { select: { createdById: true, status: true, requiresPayment: true, recipients: { where: { userId: actorId }, select: { id: true } } } } } });
  if (!attachment) throw new AppError(404, "EVENT_ATTACHMENT_NOT_FOUND", "Event attachment not found");
  const canReview = actorRole === "SYSTEM_ADMIN" || ((actorRole === "SECRETARIAT" || actorRole === "ADMINISTRATION") && attachment.event.status !== "DRAFT") || (actorRole === "FINANCE" && attachment.event.requiresPayment);
  if (attachment.event.createdById !== actorId && !attachment.event.recipients.length && !canReview) throw new AppError(403, "EVENT_ATTACHMENT_FORBIDDEN", "You cannot access this attachment");
  return { originalName: attachment.originalName, stored: await storageService.open(attachment.storageKey) };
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
  } else if (actorRole === "FINANCE") {
    where.OR = [{ requiresPayment: true }, { createdById: actorId }, { recipients: { some: { userId: actorId } }, status: { in: ["SCHEDULED", "COMPLETED", "CANCELLED"] } }];
    if (query.status) where.status = query.status;
  } else {
    where.OR = [
      { createdById: actorId },
      { recipients: { some: { userId: actorId } }, status: { in: ["SCHEDULED", "COMPLETED", "CANCELLED"] } },
    ];
    if (query.status) where.status = query.status;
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

export async function scheduleEvent(id: string, actorId: string, actorRole: Role) {
  const event = await prisma.institutionalEvent.findUnique({ where: { id } });
  if (!event) throw new AppError(404, "EVENT_NOT_FOUND", "Event not found");
  if (event.createdById !== actorId && !["SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"].includes(actorRole)) {
    throw new AppError(403, "EVENT_SCHEDULE_FORBIDDEN", "Only the event creator or event administrators can schedule it");
  }
  if (!legacyEventStatuses.includes(event.status)) {
    throw new AppError(409, "EVENT_NOT_SCHEDULABLE", "This event cannot be scheduled in its current state");
  }
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.institutionalEvent.updateMany({
      where: { id, status: event.status },
      data: { status: "SCHEDULED", submittedAt: new Date(), requiresDirectorApproval: false },
    });
    if (updated.count !== 1) {
      throw new AppError(409, "EVENT_STATE_CHANGED", "The event changed; refresh and try again");
    }
    await createEventLog(transaction, {
      eventId: id,
      actorId,
      actorRole,
      action: "SUBMITTED",
      fromStatus: event.status,
      toStatus: "SCHEDULED",
    });
    const recipients = await transaction.eventRecipient.findMany({
      where: { eventId: id },
      select: { userId: true },
    });
    await notifyUsers(transaction, recipients.map((recipient) => recipient.userId), scheduledNotification(event));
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
  if (!event.requiresPayment || !["SCHEDULED", "PARTIALLY_PAID"].includes(event.status)) {
    throw new AppError(409, "EVENT_NOT_PAYABLE", "Only scheduled events with a remaining budget can receive payment");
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
        where: { status: { in: legacyEventStatuses } },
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
  updateEvent,
  addEventAttachment,
  getEventAttachment,
  listEvents,
  scheduleEvent,
  recordEventPayment,
  getEventPaymentReceipt,
  changeEventStatus,
  getDashboard,
};
