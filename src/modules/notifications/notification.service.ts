import { prisma } from "../../config/database.js";
import type {
  InAppNotificationType,
  Prisma,
  Role,
} from "../../generated/prisma/client.js";

type NotificationInput = {
  title: string;
  message: string;
  type: InAppNotificationType;
  entityType?: string;
  entityId?: string;
  href?: string;
};

export async function notifyUsers(
  transaction: Prisma.TransactionClient,
  userIds: string[],
  input: NotificationInput,
) {
  const uniqueIds = [...new Set(userIds)];
  if (uniqueIds.length === 0) return;
  await transaction.inAppNotification.createMany({
    data: uniqueIds.map((userId) => ({
      userId,
      title: input.title,
      message: input.message,
      type: input.type,
      entityType: input.entityType,
      entityId: input.entityId,
      href: input.href,
    })),
  });
}

export async function notifyRole(
  transaction: Prisma.TransactionClient,
  role: Role,
  input: NotificationInput,
) {
  const recipients = await transaction.user.findMany({
    where: { role, isActive: true },
    select: { id: true },
  });
  await notifyUsers(transaction, recipients.map((recipient) => recipient.id), input);
}

const notificationSelect = {
  id: true,
  title: true,
  message: true,
  type: true,
  entityType: true,
  entityId: true,
  href: true,
  readAt: true,
  createdAt: true,
} satisfies Prisma.InAppNotificationSelect;

export async function listNotifications(
  userId: string,
  query: { page: number; limit: number; unreadOnly: boolean },
) {
  const where: Prisma.InAppNotificationWhereInput = {
    userId,
    ...(query.unreadOnly ? { readAt: null } : {}),
  };
  const [items, total, unreadCount] = await prisma.$transaction([
    prisma.inAppNotification.findMany({
      where,
      select: notificationSelect,
      orderBy: [{ readAt: "asc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.inAppNotification.count({ where }),
    prisma.inAppNotification.count({ where: { userId, readAt: null } }),
  ]);
  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
    unreadCount,
  };
}

export async function markNotificationRead(id: string, userId: string) {
  const updated = await prisma.inAppNotification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  });
  if (updated.count === 0) {
    const existing = await prisma.inAppNotification.findFirst({
      where: { id, userId },
      select: notificationSelect,
    });
    if (!existing) return null;
    return existing;
  }
  return prisma.inAppNotification.findFirst({
    where: { id, userId },
    select: notificationSelect,
  });
}

export async function markAllNotificationsRead(userId: string) {
  const result = await prisma.inAppNotification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updated: result.count };
}

export async function getUnreadNotificationCount(userId: string) {
  return prisma.inAppNotification.count({ where: { userId, readAt: null } });
}

export async function deleteNotification(id: string, userId: string) {
  const result = await prisma.inAppNotification.deleteMany({
    where: { id, userId },
  });
  return result.count > 0;
}

export async function clearAllNotifications(userId: string) {
  const result = await prisma.inAppNotification.deleteMany({
    where: { userId },
  });
  return { deleted: result.count };
}

export const notificationService = {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  getUnreadNotificationCount,
  deleteNotification,
  clearAllNotifications,
};