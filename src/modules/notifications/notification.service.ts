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

function notificationPath(href: string) {
  return href.split(/[?#]/)[0] || href;
}

/** Unread activity counts keyed by the notification destination path. */
export async function getUnreadNavBadges(userId: string) {
  // These are independent, read-only queries. Running them in a transaction
  // holds a connection while the database is under load and can exceed
  // Prisma's short transaction timeout (P2028), turning a harmless badge
  // refresh into a 500 response.
  const [rows, unreadCount] = await Promise.all([
    prisma.inAppNotification.findMany({
      where: { userId, readAt: null, href: { not: null } },
      select: { href: true },
    }),
    prisma.inAppNotification.count({ where: { userId, readAt: null } }),
  ]);
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.href) continue;
    const path = notificationPath(row.href);
    if (!path.startsWith("/")) continue;
    counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  return {
    unreadCount,
    badges: [...counts.entries()]
      .map(([href, count]) => ({ href, count }))
      .sort((a, b) => a.href.localeCompare(b.href)),
  };
}

/** Marks unread notifications for the given portal paths as read (exact path or nested under it). */
export async function markNotificationsReadForPaths(userId: string, paths: string[]) {
  const unique = [
    ...new Set(
      paths
        .map((path) => notificationPath(path.trim()))
        .filter((path) => path.startsWith("/")),
    ),
  ];
  if (!unique.length) return { updated: 0 };

  const result = await prisma.inAppNotification.updateMany({
    where: {
      userId,
      readAt: null,
      OR: unique.flatMap((path) => [
        { href: path },
        { href: { startsWith: `${path}?` } },
        { href: { startsWith: `${path}#` } },
        { href: { startsWith: `${path}/` } },
      ]),
    },
    data: { readAt: new Date() },
  });
  return { updated: result.count };
}

export const notificationService = {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  getUnreadNotificationCount,
  deleteNotification,
  clearAllNotifications,
  getUnreadNavBadges,
  markNotificationsReadForPaths,
};
// ---------------------------------------------------------------------------
// System-wide notification helpers
// ---------------------------------------------------------------------------

type Db = Prisma.TransactionClient | typeof prisma;

export type NotifyTarget = {
  /** Specific users. */
  users?: (string | null | undefined)[];
  /** Every active user holding one of these roles. */
  roles?: Role[];
  /** Students actively enrolled in these courses. */
  courseStudents?: string[];
  /** Lecturers assigned to these courses. */
  courseLecturers?: string[];
  /** Never notify these users (usually whoever performed the action). */
  except?: (string | null | undefined)[];
};

/** User ids of students actively enrolled in a course. */
export async function courseStudentUserIds(db: Db, courseIds: string[]) {
  if (!courseIds.length) return [];
  const rows = await db.enrollment.findMany({
    where: { courseId: { in: courseIds }, status: "ACTIVE", student: { user: { isActive: true } } },
    select: { student: { select: { userId: true } } },
  });
  return rows.map((row) => row.student.userId);
}

/** User ids of lecturers assigned to a course. */
export async function courseLecturerUserIds(db: Db, courseIds: string[]) {
  if (!courseIds.length) return [];
  const rows = await db.courseLecturer.findMany({
    where: { courseId: { in: courseIds } },
    select: { lecturerId: true },
  });
  return rows.map((row) => row.lecturerId);
}

export async function resolveRecipients(db: Db, target: NotifyTarget) {
  const ids = new Set<string>();
  for (const id of target.users ?? []) if (id) ids.add(id);
  if (target.roles?.length) {
    const users = await db.user.findMany({ where: { role: { in: target.roles }, isActive: true }, select: { id: true } });
    users.forEach((user) => ids.add(user.id));
  }
  if (target.courseStudents?.length) (await courseStudentUserIds(db, target.courseStudents)).forEach((id) => ids.add(id));
  if (target.courseLecturers?.length) (await courseLecturerUserIds(db, target.courseLecturers)).forEach((id) => ids.add(id));
  for (const id of target.except ?? []) if (id) ids.delete(id);
  return [...ids];
}

/**
 * Sends an in-app notification. Inside a transaction, pass `tx` so it commits with the change.
 * Outside one, failures are logged and swallowed: a notification must never block the action itself.
 */
export async function notify(
  db: Db,
  target: NotifyTarget,
  input: Omit<NotificationInput, "type"> & { type?: InAppNotificationType },
) {
  try {
    const recipients = await resolveRecipients(db, target);
    await notifyUsers(db as Prisma.TransactionClient, recipients, { type: "WORKFLOW", ...input });
    return recipients.length;
  } catch (error) {
    if (db !== prisma) throw error;
    console.error("[notifications] failed to send", input.title, error);
    return 0;
  }
}

/** Fire-and-forget variant for use after a change has been committed. */
export function notifyLater(target: NotifyTarget, input: Parameters<typeof notify>[2]) {
  void notify(prisma, target, input);
}
