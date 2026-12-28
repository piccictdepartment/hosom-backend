import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.js";
import { notificationController } from "./notification.controller.js";
import {
  markNotificationsForPathsSchema,
  notificationIdSchema,
  notificationListSchema,
} from "./notification.validation.js";

export const notificationRouter = Router();

notificationRouter.use(authenticate);
notificationRouter.get(
  "/",
  validate(notificationListSchema),
  notificationController.list,
);
notificationRouter.get("/unread-count", notificationController.unreadCount);
notificationRouter.get("/nav-badges", notificationController.navBadges);
notificationRouter.post("/read-all", notificationController.markAllRead);
notificationRouter.post(
  "/read-for-paths",
  validate(markNotificationsForPathsSchema),
  notificationController.markReadForPaths,
);
notificationRouter.patch(
  "/:id/read",
  validate(notificationIdSchema),
  notificationController.markRead,
);
notificationRouter.delete("/", notificationController.clearAll);
notificationRouter.delete(
  "/:id",
  validate(notificationIdSchema),
  notificationController.remove,
);