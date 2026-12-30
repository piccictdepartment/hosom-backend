import type { RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import {
  createMailerContact,
  deleteMailerContact,
  listMailerContacts,
  listMailerMessages,
  sendMailerMessage,
} from "./mailer.service.js";

const contactSchema = z.object({
  name: z.string().trim().min(2).max(180),
  email: z.string().trim().email().max(180),
  contactName: z.string().trim().max(160).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(255).optional(),
});

const messageSchema = z.object({
  subject: z.string().trim().min(2).max(220),
  body: z.string().trim().min(2),
  recipientEmails: z.array(z.string().trim().email()).min(1),
  recipientNames: z.array(z.string().trim()).min(1),
  attachmentName: z.string().trim().max(255).optional(),
});

const getContacts: RequestHandler = async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search : undefined;
  const contacts = await listMailerContacts(search);
  sendSuccess(res, contacts);
};

const addContact: RequestHandler = async (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid contact data");
  }
  const created = await createMailerContact(parsed.data, req.user!.id);
  sendSuccess(res, created, 201);
};

const removeContact: RequestHandler = async (req, res) => {
  const id = String(req.params.id || "");
  if (!id) throw new AppError(400, "VALIDATION_ERROR", "Contact id is required");
  await deleteMailerContact(id);
  sendSuccess(res, { deleted: true });
};

const getMessages: RequestHandler = async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search : undefined;
  const messages = await listMailerMessages(search);
  sendSuccess(res, messages);
};

const createMessage: RequestHandler = async (req, res) => {
  const parsed = messageSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Invalid message data");
  }
  const created = await sendMailerMessage(parsed.data, req.user!.id, req.user!.role);
  sendSuccess(res, created, 201);
};

export const mailerController = {
  getContacts,
  addContact,
  removeContact,
  getMessages,
  createMessage,
};
