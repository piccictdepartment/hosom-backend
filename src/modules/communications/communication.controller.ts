import type { RequestHandler } from "express";
import type { z } from "zod";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { communicationService } from "./communication.service.js";
import type {
  approvedRequisitionAnnouncementSchema,
  announcementListSchema,
  createAnnouncementSchema,
  createEventSchema,
  updateEventSchema,
  eventAttachmentSchema,
  eventIdSchema,
  eventListSchema,
  eventStatusSchema,
  eventPaymentReceiptSchema,
  recipientSearchSchema,
  recordEventPaymentSchema,
} from "./communication.validation.js";
import { storageService } from "../../integrations/storage/storage.service.js";

const recipients: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof recipientSearchSchema>;
  sendSuccess(res, await communicationService.searchRecipients(query.search));
};

const listAnnouncements: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof announcementListSchema>;
  sendSuccess(
    res,
    await communicationService.listAnnouncements(query, req.user!.id, req.user!.role),
  );
};

const createAnnouncement: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createAnnouncementSchema>;
  if (body.category === "FINANCE" && !["FINANCE", "SYSTEM_ADMIN"].includes(req.user!.role)) {
    throw new AppError(403, "FINANCE_ANNOUNCEMENT_FORBIDDEN", "Only Finance can publish Finance announcements");
  }
  if (
    req.user!.role === "FINANCE" &&
    !["FINANCE", "GENERAL"].includes(body.category)
  ) {
    throw new AppError(400, "INVALID_FINANCE_ANNOUNCEMENT_CATEGORY", "Finance announcements must use the Finance or General category");
  }
  sendSuccess(res, await communicationService.createAnnouncement(body, req.user!.id), 201);
};

const createFromRequisition: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<
    typeof approvedRequisitionAnnouncementSchema
  >;
  sendSuccess(
    res,
    await communicationService.createAnnouncementFromRequisition(
      params.id,
      body,
      req.user!.id,
    ),
    201,
  );
};

const listEvents: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof eventListSchema>;
  sendSuccess(
    res,
    await communicationService.listEvents(query, req.user!.id, req.user!.role),
  );
};

const createEvent: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createEventSchema>;
  sendSuccess(res, await communicationService.createEvent(body, req.user!.id), 201);
};

const updateEvent: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateEventSchema>;
  sendSuccess(res, await communicationService.updateEvent(params.id, body, req.user!.id, req.user!.role));
};

const addEventAttachment: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof eventIdSchema>;
  sendSuccess(res, await communicationService.addEventAttachment(params.id, req.user!.id, req.user!.role, req.file), 201);
};

const downloadEventAttachment: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof eventAttachmentSchema>;
  const file = await communicationService.getEventAttachment(params.id, params.attachmentId, req.user!.id, req.user!.role);
  const safeName = file.originalName.replace(/["\r\n]/g, "");
  res.setHeader("Content-Disposition", `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
  await storageService.send(res, file.stored);
};

const scheduleEvent: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof eventIdSchema>;
  sendSuccess(
    res,
    await communicationService.scheduleEvent(params.id, req.user!.id, req.user!.role),
  );
};

const recordPayment: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof recordEventPaymentSchema>;
  sendSuccess(
    res,
    await communicationService.recordEventPayment(
      params.id,
      req.user!.id,
      req.user!.role,
      body,
      req.file,
    ),
    201,
  );
};

const downloadEventReceipt: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof eventPaymentReceiptSchema>;
  const file = await communicationService.getEventPaymentReceipt(params.id, params.paymentId);
  const safeName = file.originalName.replace(/["\r\n]/g, "");
  res.setHeader("Content-Disposition", `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
  await storageService.send(res, file.stored);
};

const updateEventStatus: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof eventStatusSchema>;
  sendSuccess(
    res,
    await communicationService.changeEventStatus(
      params.id,
      req.user!.id,
      req.user!.role,
      body.status,
      body.note,
    ),
  );
};

const dashboard: RequestHandler = async (req, res) => {
  sendSuccess(res, await communicationService.getDashboard(req.user!.id));
};

export const communicationController = {
  recipients,
  listAnnouncements,
  createAnnouncement,
  createFromRequisition,
  listEvents,
  createEvent,
  updateEvent,
  addEventAttachment,
  downloadEventAttachment,
  scheduleEvent,
  recordPayment,
  downloadEventReceipt,
  updateEventStatus,
  dashboard,
};
