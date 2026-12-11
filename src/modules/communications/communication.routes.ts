import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { uploadSingleFile } from "../../middleware/upload.js";
import { validate } from "../../middleware/validate.js";
import { communicationController } from "./communication.controller.js";
import {
  approvedRequisitionAnnouncementSchema,
  announcementListSchema,
  createAnnouncementSchema,
  createEventSchema,
  eventFinanceReviewSchema,
  eventIdSchema,
  eventListSchema,
  eventPaymentReceiptSchema,
  eventReviewSchema,
  eventStatusSchema,
  recipientSearchSchema,
  recordEventPaymentSchema,
} from "./communication.validation.js";

export const communicationRouter = Router();

communicationRouter.use(authenticate);

communicationRouter.get(
  "/recipients",
  authorize("SECRETARIAT", "ADMINISTRATION", "FINANCE", "SYSTEM_ADMIN"),
  validate(recipientSearchSchema),
  communicationController.recipients,
);
communicationRouter.get(
  "/announcements",
  validate(announcementListSchema),
  communicationController.listAnnouncements,
);
communicationRouter.post(
  "/announcements",
  authorize("SECRETARIAT", "ADMINISTRATION", "FINANCE", "SYSTEM_ADMIN"),
  validate(createAnnouncementSchema),
  communicationController.createAnnouncement,
);
communicationRouter.post(
  "/announcements/from-requisition/:id",
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(approvedRequisitionAnnouncementSchema),
  communicationController.createFromRequisition,
);

communicationRouter.get(
  "/events",
  authorize(
    "SECRETARIAT",
    "ADMINISTRATION",
    "SYSTEM_ADMIN",
    "DIRECTOR",
    "FINANCE",
    "STUDENT",
    "LECTURER",
    "HEAD_OF_PROGRAMS",
    "HEAD_OF_HOSOM",
    "MEDIA",
  ),
  validate(eventListSchema),
  communicationController.listEvents,
);
communicationRouter.post(
  "/events",
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(createEventSchema),
  communicationController.createEvent,
);
communicationRouter.post(
  "/events/:id/submit",
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(eventIdSchema),
  communicationController.submitEvent,
);
communicationRouter.post(
  "/events/:id/director-review",
  authorize("DIRECTOR", "SYSTEM_ADMIN"),
  validate(eventReviewSchema),
  communicationController.directorReview,
);
communicationRouter.post(
  "/events/:id/finance-review",
  authorize("FINANCE", "SYSTEM_ADMIN"),
  validate(eventFinanceReviewSchema),
  communicationController.financeReview,
);
communicationRouter.post(
  "/events/:id/payments",
  authorize("FINANCE", "SYSTEM_ADMIN"),
  uploadSingleFile("receipt"),
  validate(recordEventPaymentSchema),
  communicationController.recordPayment,
);
communicationRouter.get(
  "/events/:id/payments/:paymentId/receipt",
  authorize("SECRETARIAT", "ADMINISTRATION", "DIRECTOR", "FINANCE", "SYSTEM_ADMIN"),
  validate(eventPaymentReceiptSchema),
  communicationController.downloadEventReceipt,
);
communicationRouter.post(
  "/events/:id/status",
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(eventStatusSchema),
  communicationController.updateEventStatus,
);
communicationRouter.get(
  "/dashboard",
  authorize("SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"),
  communicationController.dashboard,
);
