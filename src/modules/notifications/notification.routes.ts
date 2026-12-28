import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.js";
import { notificationController } from "./notification.controller.js";
import {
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
notificationRouter.post("/read-all", notificationController.markAllRead);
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