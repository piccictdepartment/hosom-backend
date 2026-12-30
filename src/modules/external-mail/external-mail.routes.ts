import { Router, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { isEmailEnabled, sendEmail, supportEmail } from "../../integrations/email/mailer.js";
import { escapeHtml, SCHOOL } from "../../integrations/email/templates/layout.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";

const idSchema = z.object({ params: z.object({ id: z.uuid() }) });
const attachmentSchema = z.object({ params: z.object({ id: z.uuid(), attachmentId: z.uuid() }) });
const organisationFields = z.object({
  name: z.string().trim().min(2).max(150),
  email: z.email().max(254).transform((value) => value.toLowerCase()),
  contact: z.string().trim().max(120).default(""),
  phone: z.string().trim().max(60).default(""),
  address: z.string().trim().max(300).default(""),
  notes: z.string().trim().max(2000).default(""),
}).strict();
const createOrganisationSchema = z.object({ body: organisationFields });
const updateOrganisationSchema = z.object({ params: idSchema.shape.params, body: organisationFields });
const emailList = z.array(z.email().max(254)).max(20);
const sendFields = z.object({
  organisationIds: z.array(z.uuid()).min(1).max(100),
  cc: emailList.default([]),
  bcc: emailList.default([]),
  subject: z.string().trim().min(2).max(200),
  body: z.string().trim().min(2).max(20_000),
}).strict();

const upload = multer({ storage: multer.memoryStorage(), limits: { files: 5, fileSize: 2 * 1024 * 1024 } }).array("attachments", 5);

function parseArray(value: unknown) {
  if (typeof value !== "string") return [];
  try { return JSON.parse(value) as unknown; } catch { throw new AppError(400, "INVALID_RECIPIENTS", "Invalid recipient list"); }
}

const listOrganisations: RequestHandler = async (_req, res) => {
  const organisations = await prisma.externalOrganisation.findMany({ orderBy: { name: "asc" } });
  sendSuccess(res, organisations);
};

const createOrganisation: RequestHandler = async (_req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createOrganisationSchema>;
  const existing = await prisma.externalOrganisation.findUnique({ where: { email: body.email } });
  if (existing) throw new AppError(409, "ORGANISATION_EMAIL_EXISTS", "An organisation with this email already exists");
  sendSuccess(res, await prisma.externalOrganisation.create({ data: body }), 201);
};

const updateOrganisation: RequestHandler = async (_req, res) => {
  const { body, params } = res.locals.validated as z.infer<typeof updateOrganisationSchema>;
  const existing = await prisma.externalOrganisation.findUnique({ where: { id: params.id } });
  if (!existing) throw new AppError(404, "ORGANISATION_NOT_FOUND", "Organisation not found");
  const duplicate = await prisma.externalOrganisation.findUnique({ where: { email: body.email } });
  if (duplicate && duplicate.id !== params.id) throw new AppError(409, "ORGANISATION_EMAIL_EXISTS", "An organisation with this email already exists");
  sendSuccess(res, await prisma.externalOrganisation.update({ where: { id: params.id }, data: body }));
};

const deleteOrganisation: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const deleted = await prisma.externalOrganisation.deleteMany({ where: { id: params.id } });
  if (!deleted.count) throw new AppError(404, "ORGANISATION_NOT_FOUND", "Organisation not found");
  res.status(204).end();
};

const messageInclude = {
  createdBy: { select: { id: true, firstName: true, surname: true, role: true } },
  recipients: { select: { id: true, organisationId: true, kind: true, name: true, email: true, status: true, error: true } },
  attachments: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true } },
} as const;

const listMessages: RequestHandler = async (_req, res) => {
  const messages = await prisma.externalMailMessage.findMany({ include: messageInclude, orderBy: { createdAt: "desc" }, take: 200 });
  sendSuccess(res, messages);
};

const getMessage: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const message = await prisma.externalMailMessage.findUnique({ where: { id: params.id }, include: messageInclude });
  if (!message) throw new AppError(404, "MAIL_NOT_FOUND", "Email record not found");
  sendSuccess(res, message);
};

const downloadAttachment: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof attachmentSchema>;
  const file = await prisma.externalMailAttachment.findFirst({ where: { id: params.attachmentId, messageId: params.id } });
  if (!file) throw new AppError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found");
  const safeName = file.fileName.replace(/[\r\n"\\]/g, "_");
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Content-Disposition", `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
  res.setHeader("Content-Length", file.sizeBytes);
  res.send(Buffer.from(file.content));
};

const sendMessage: RequestHandler = async (req, res) => {
  if (!isEmailEnabled() || !supportEmail()) throw new AppError(409, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured on the server");
  const body = req.body ?? {};
  const input = sendFields.parse({
    organisationIds: parseArray(body.organisationIds),
    cc: parseArray(body.cc),
    bcc: parseArray(body.bcc),
    subject: body.subject,
    body: body.body,
  });
  const files = (req.files ?? []) as Express.Multer.File[];
  if (files.reduce((total, file) => total + file.size, 0) > 2 * 1024 * 1024) {
    throw new AppError(400, "ATTACHMENTS_TOO_LARGE", "Attachments must total 2 MB or less");
  }
  const ids = [...new Set(input.organisationIds)];
  const organisations = await prisma.externalOrganisation.findMany({ where: { id: { in: ids } } });
  if (organisations.length !== ids.length) throw new AppError(400, "ORGANISATION_NOT_FOUND", "One or more selected organisations no longer exist");
  const byId = new Map(organisations.map((organisation) => [organisation.id, organisation]));
  const seen = new Set<string>();
  const recipients: { organisationId?: string; name?: string; email: string; kind: "TO" | "CC" | "BCC" }[] = [];
  for (const id of ids) {
    const organisation = byId.get(id)!;
    const key = organisation.email.toLowerCase();
    if (!seen.has(key)) { recipients.push({ organisationId: id, name: organisation.name, email: organisation.email, kind: "TO" }); seen.add(key); }
  }
  for (const [kind, addresses] of [["CC", input.cc], ["BCC", input.bcc]] as const) {
    for (const email of addresses) {
      const key = email.toLowerCase();
      if (!seen.has(key)) { recipients.push({ email, kind }); seen.add(key); }
    }
  }

  const message = await prisma.externalMailMessage.create({
    data: {
      subject: input.subject,
      body: input.body,
      createdById: req.user!.id,
      recipients: { create: recipients },
      attachments: { create: files.map((file) => ({ fileName: file.originalname.slice(0, 255), mimeType: file.mimetype.slice(0, 120), sizeBytes: file.size, content: Uint8Array.from(file.buffer) })) },
    },
  });

  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#183555"><p style="font-size:13px;color:#667f9b">${escapeHtml(SCHOOL)}</p><h2>${escapeHtml(input.subject)}</h2><div style="white-space:pre-wrap;line-height:1.7">${escapeHtml(input.body)}</div><p style="margin-top:32px;color:#667f9b">${escapeHtml(SCHOOL)}</p></div>`;
  let result: Awaited<ReturnType<typeof sendEmail>>;
  try {
    result = await sendEmail({
      to: recipients.filter((row) => row.kind === "TO").map((row) => row.email),
      cc: recipients.filter((row) => row.kind === "CC").map((row) => row.email),
      bcc: recipients.filter((row) => row.kind === "BCC").map((row) => row.email),
      subject: input.subject,
      html,
      text: `${input.body}\n\n${SCHOOL}`,
      attachments: files.map((file) => ({ filename: file.originalname, content: file.buffer, contentType: file.mimetype })),
    });
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 255);
    await prisma.$transaction([
      prisma.externalMailRecipient.updateMany({ where: { messageId: message.id }, data: { status: "FAILED", error: reason } }),
      prisma.externalMailMessage.update({ where: { id: message.id }, data: { status: "FAILED", error: reason } }),
    ]);
    const saved = await prisma.externalMailMessage.findUniqueOrThrow({ where: { id: message.id }, include: messageInclude });
    sendSuccess(res, saved, 201);
    return;
  }
  // Keep persistence errors outside the SMTP catch: a successful handoff must
  // never be rewritten as a failed delivery if recording its result fails.
  const accepted = new Set(((result.accepted ?? []) as (string | { address: string })[]).map((entry) => (typeof entry === "string" ? entry : entry.address).toLowerCase()));
  const acceptedCount = recipients.filter((row) => accepted.has(row.email.toLowerCase())).length;
  await prisma.$transaction([
    ...recipients.map((row) => prisma.externalMailRecipient.updateMany({ where: { messageId: message.id, email: row.email, kind: row.kind }, data: { status: accepted.has(row.email.toLowerCase()) ? "SENT" : "FAILED", error: accepted.has(row.email.toLowerCase()) ? null : "Rejected by mail server" } })),
    prisma.externalMailMessage.update({ where: { id: message.id }, data: { status: acceptedCount === recipients.length ? "SENT" : acceptedCount ? "PARTIAL" : "FAILED", sentAt: acceptedCount ? new Date() : null } }),
  ]);
  const saved = await prisma.externalMailMessage.findUniqueOrThrow({ where: { id: message.id }, include: messageInclude });
  sendSuccess(res, saved, 201);
};

export const externalMailRouter = Router();
externalMailRouter.use(authenticate, authorize("LECTURER", "SECRETARIAT", "FINANCE", "ADMINISTRATION", "HEAD_OF_PROGRAMS", "HEAD_OF_HOSOM", "DIRECTOR", "MEDIA", "SYSTEM_ADMIN"));
externalMailRouter.get("/status", (_req, res) => sendSuccess(res, { emailConfigured: isEmailEnabled() && Boolean(supportEmail()) }));
externalMailRouter.get("/organisations", listOrganisations);
externalMailRouter.post("/organisations", validate(createOrganisationSchema), createOrganisation);
externalMailRouter.patch("/organisations/:id", validate(updateOrganisationSchema), updateOrganisation);
externalMailRouter.delete("/organisations/:id", validate(idSchema), deleteOrganisation);
externalMailRouter.get("/messages", listMessages);
externalMailRouter.post("/messages", upload, sendMessage);
externalMailRouter.get("/messages/:id", validate(idSchema), getMessage);
externalMailRouter.get("/messages/:id/attachments/:attachmentId", validate(attachmentSchema), downloadAttachment);
