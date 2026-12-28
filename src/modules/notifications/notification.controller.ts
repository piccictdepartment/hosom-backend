import type { RequestHandler } from "express";
import type { z } from "zod";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { notificationService } from "./notification.service.js";
import type {
  markNotificationsForPathsSchema,
  notificationIdSchema,
  notificationListSchema,
} from "./notification.validation.js";

const list: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof notificationListSchema>;
  sendSuccess(res, await notificationService.listNotifications(req.user!.id, query));
};

const markRead: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof notificationIdSchema>;
  const result = await notificationService.markNotificationRead(params.id, req.user!.id);
  if (!result) {
    throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
  }
  sendSuccess(res, result);
};

const markAllRead: RequestHandler = async (req, res) => {
  sendSuccess(
    res,
    await notificationService.markAllNotificationsRead(req.user!.id),
  );
};

const unreadCount: RequestHandler = async (req, res) => {
  sendSuccess(res, { unreadCount: await notificationService.getUnreadNotificationCount(req.user!.id) });
};

const remove: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof notificationIdSchema>;
  const deleted = await notificationService.deleteNotification(params.id, req.user!.id);
  if (!deleted) {
    throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
  }
  sendSuccess(res, { deleted: true });
};

const clearAll: RequestHandler = async (req, res) => {
  sendSuccess(res, await notificationService.clearAllNotifications(req.user!.id));
};

const navBadges: RequestHandler = async (req, res) => {
  sendSuccess(res, await notificationService.getUnreadNavBadges(req.user!.id));
};

const markReadForPaths: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof markNotificationsForPathsSchema>;
  sendSuccess(res, await notificationService.markNotificationsReadForPaths(req.user!.id, body.paths));
};

export const notificationController = {
  list,
  markRead,
  markAllRead,
  unreadCount,
  remove,
  clearAll,
  navBadges,
  markReadForPaths,
};