import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import type { Role } from "../../generated/prisma/client.js";
import { isEmailEnabled, sendEmail, supportEmail } from "../../integrations/email/mailer.js";
import { escapeHtml, renderEmailLayout, SCHOOL } from "../../integrations/email/templates/layout.js";
import { ALL_ROLES } from "./permissions.js";
import { settingsService } from "./settings.service.js";

const roleEnum = z.enum(ALL_ROLES as [Role, ...Role[]]);
const audience = {
  roles: z.array(roleEnum).max(ALL_ROLES.length).default([]),
  userIds: z.array(z.uuid()).max(500).default([]),
  activeOnly: z.boolean().default(true),
};

const draftSchema = z.object({
  body: z
    .object({
      subject: z.string().trim().min(2).max(200),
      body: z.string().trim().min(2).max(20_000),
      ...audience,
    })
    .strict(),
});
const updateSchema = z.object({
  params: z.object({ id: z.uuid() }),
  body: z
    .object({
      subject: z.string().trim().min(2).max(200).optional(),
      body: z.string().trim().min(2).max(20_000).optional(),
      roles: audience.roles.optional(),
      userIds: audience.userIds.optional(),
      activeOnly: z.boolean().optional(),
    })
    .strict(),
});
const previewSchema = z.object({ body: z.object(audience).strict() });
const idSchema = z.object({ params: z.object({ id: z.uuid() }) });
const listSchema = z.object({
  query: z.object({ status: z.enum(["DRAFT", "SENDING", "SENT", "PARTIAL", "FAILED"]).optional() }),
});

async function resolveRecipients(roles: Role[], userIds: string[], activeOnly: boolean) {
  if (!roles.length && !userIds.length) return [];
  const users = await prisma.user.findMany({
    where: {
      OR: [...(roles.length ? [{ role: { in: roles } }] : []), ...(userIds.length ? [{ id: { in: userIds } }] : [])],
      ...(activeOnly ? { isActive: true } : {}),
    },
    select: { id: true, email: true, firstName: true, surname: true, role: true },
    orderBy: [{ surname: "asc" }, { firstName: "asc" }],
  });
  const seen = new Set<string>();
  return users.filter((user) => {
    const email = user.email.toLowerCase();
    if (seen.has(email)) return false;
    seen.add(email);
    return true;
  });
}

async function assertWithinLimit(count: number) {
  const max = await settingsService.get<number>("communication.maxRecipients");
  if (count > max) throw new AppError(400, "TOO_MANY_RECIPIENTS", `This message has ${count} recipients; the limit is ${max}`);
}

const messageInclude = {
  createdBy: { select: { id: true, firstName: true, surname: true } },
  _count: { select: { recipients: true } },
} as const;

async function requireMessage(id: string) {
  const message = await prisma.mailMessage.findUnique({ where: { id }, include: messageInclude });
  if (!message) throw new AppError(404, "MAIL_NOT_FOUND", "Message not found");
  return message;
}

function rolesOf(value: string | null) {
  return value ? (value.split(",").filter(Boolean) as Role[]) : [];
}

function presentMessage<T extends { audienceRoles: string | null }>(message: T) {
  return { ...message, roles: rolesOf(message.audienceRoles) };
}

function renderMessage(subject: string, body: string, signature: string, recipient: { email: string; firstName: string }) {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((paragraph) => `<p style="margin:0 0 14px;line-height:1.6;">${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`);
  const html = renderEmailLayout({
    subject,
    preheader: body.slice(0, 120),
    badge: { label: "Message", tone: "info" },
    heading: subject,
    introHtml: `Dear ${escapeHtml(recipient.firstName)},`,
    blocks: paragraphs,
    supportEmail: supportEmail(),
    signOff: signature || SCHOOL,
    recipientEmail: recipient.email,
    footerReason: `You received this message because you have an account with ${SCHOOL}.`,
  });
  const text = `Dear ${recipient.firstName},\n\n${body}\n\n${signature || SCHOOL}`;
  return { html, text };
}

/** Sends one at a time and records each result, so a partial failure is visible and retryable. */
async function deliver(messageId: string) {
  const message = await prisma.mailMessage.findUnique({
    where: { id: messageId },
    include: { recipients: { where: { status: { not: "SENT" } }, include: { user: { select: { firstName: true } } } } },
  });
  if (!message) return;
  const signature = await settingsService.get<string>("communication.mailSignature");

  for (const recipient of message.recipients) {
    try {
      const firstName = recipient.user?.firstName ?? recipient.name?.split(" ")[0] ?? "colleague";
      await sendEmail({ to: recipient.email, subject: message.subject, ...renderMessage(message.subject, message.body, signature, { email: recipient.email, firstName }) });
      await prisma.mailRecipient.update({ where: { id: recipient.id }, data: { status: "SENT", sentAt: new Date(), error: null } });
    } catch (error) {
      await prisma.mailRecipient.update({
        where: { id: recipient.id },
        data: { status: "FAILED", error: (error instanceof Error ? error.message : String(error)).slice(0, 255) },
      });
    }
  }

  const [sent, failed] = await Promise.all([
    prisma.mailRecipient.count({ where: { messageId, status: "SENT" } }),
    prisma.mailRecipient.count({ where: { messageId, status: "FAILED" } }),
  ]);
  await prisma.mailMessage.update({
    where: { id: messageId },
    data: { sentCount: sent, failedCount: failed, sentAt: new Date(), status: failed === 0 ? "SENT" : sent === 0 ? "FAILED" : "PARTIAL" },
  });
}

const status: RequestHandler = async (_req, res) => {
  sendSuccess(res, {
    emailConfigured: isEmailEnabled(),
    fromAddress: isEmailEnabled() ? (env.SYSTEM_SMTP_FROM ?? env.SYSTEM_SMTP_USER ?? null) : null,
    fromName: env.SYSTEM_SMTP_FROM_NAME,
    maxRecipients: await settingsService.get<number>("communication.maxRecipients"),
    signature: await settingsService.get<string>("communication.mailSignature"),
  });
};

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listSchema>;
  const [messages, counts] = await Promise.all([
    prisma.mailMessage.findMany({
      where: query.status ? { status: query.status } : {},
      include: messageInclude,
      orderBy: { updatedAt: "desc" },
      take: 200,
    }),
    prisma.mailMessage.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  sendSuccess(res, {
    messages: messages.map(presentMessage),
    counts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])),
  });
};

const getOne: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const message = await requireMessage(params.id);
  const recipients = await prisma.mailRecipient.findMany({
    where: { messageId: params.id },
    include: { user: { select: { role: true } } },
    orderBy: [{ status: "asc" }, { email: "asc" }],
  });
  // People whose role is not one of the chosen roles were added individually.
  const roles = rolesOf(message.audienceRoles);
  const individuals = recipients
    .filter((row) => row.userId && row.user && !roles.includes(row.user.role))
    .map((row) => ({ id: row.userId!, name: row.name ?? row.email, email: row.email }));
  sendSuccess(res, {
    ...presentMessage(message),
    individuals,
    recipients: recipients.map(({ user: _user, ...row }) => row),
  });
};

const preview: RequestHandler = async (_req, res) => {
  const { body } = res.locals.validated as z.infer<typeof previewSchema>;
  const recipients = await resolveRecipients(body.roles, body.userIds, body.activeOnly);
  sendSuccess(res, { count: recipients.length, sample: recipients.slice(0, 8) });
};

async function writeRecipients(messageId: string, recipients: Awaited<ReturnType<typeof resolveRecipients>>) {
  await prisma.mailRecipient.deleteMany({ where: { messageId } });
  if (recipients.length) {
    await prisma.mailRecipient.createMany({
      data: recipients.map((user) => ({ messageId, userId: user.id, email: user.email, name: `${user.firstName} ${user.surname}` })),
    });
  }
}

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof draftSchema>;
  const recipients = await resolveRecipients(body.roles, body.userIds, body.activeOnly);
  await assertWithinLimit(recipients.length);
  const message = await prisma.mailMessage.create({
    data: { subject: body.subject, body: body.body, audienceRoles: body.roles.join(",") || null, createdById: req.user!.id },
  });
  await writeRecipients(message.id, recipients);
  sendSuccess(res, presentMessage(await requireMessage(message.id)), 201);
};

const update: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateSchema>;
  const message = await requireMessage(params.id);
  if (message.status !== "DRAFT") throw new AppError(409, "MAIL_NOT_DRAFT", "Only drafts can be edited");

  // A changed audience replaces the recipient list; send roles and userIds together.
  if (body.roles || body.userIds || body.activeOnly !== undefined) {
    const recipients = await resolveRecipients(body.roles ?? rolesOf(message.audienceRoles), body.userIds ?? [], body.activeOnly ?? true);
    await assertWithinLimit(recipients.length);
    await writeRecipients(params.id, recipients);
  }
  await prisma.mailMessage.update({
    where: { id: params.id },
    data: {
      ...(body.subject ? { subject: body.subject } : {}),
      ...(body.body ? { body: body.body } : {}),
      ...(body.roles ? { audienceRoles: body.roles.join(",") || null } : {}),
    },
  });
  sendSuccess(res, presentMessage(await requireMessage(params.id)));
};

const send: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const message = await requireMessage(params.id);
  if (!["DRAFT", "PARTIAL", "FAILED"].includes(message.status)) throw new AppError(409, "MAIL_ALREADY_SENT", "This message has already been sent");
  if (!message._count.recipients) throw new AppError(400, "NO_RECIPIENTS", "Choose at least one recipient");
  if (!isEmailEnabled()) throw new AppError(409, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured on the server");
  await assertWithinLimit(message._count.recipients);

  // Claim the message so a double click cannot send it twice.
  const { count } = await prisma.mailMessage.updateMany({
    where: { id: params.id, status: message.status },
    data: { status: "SENDING" },
  });
  if (!count) throw new AppError(409, "MAIL_ALREADY_SENDING", "This message is already being sent");
  void deliver(params.id).catch(async () => {
    await prisma.mailMessage.update({ where: { id: params.id }, data: { status: "FAILED" } }).catch(() => undefined);
  });
  sendSuccess(res, presentMessage(await requireMessage(params.id)), 202);
};

const duplicate: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const message = await requireMessage(params.id);
  const recipients = await prisma.mailRecipient.findMany({ where: { messageId: params.id } });
  const copy = await prisma.mailMessage.create({
    data: { subject: message.subject, body: message.body, audienceRoles: message.audienceRoles, createdById: req.user!.id },
  });
  if (recipients.length) {
    await prisma.mailRecipient.createMany({
      data: recipients.map((row) => ({ messageId: copy.id, userId: row.userId, email: row.email, name: row.name })),
    });
  }
  sendSuccess(res, presentMessage(await requireMessage(copy.id)), 201);
};

const remove: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const message = await requireMessage(params.id);
  if (message.status === "SENDING") throw new AppError(409, "MAIL_SENDING", "Wait until sending finishes");
  await prisma.mailMessage.delete({ where: { id: params.id } });
  res.status(204).end();
};

export const mailerRouter = Router();
mailerRouter.use(authenticate, authorize("SYSTEM_ADMIN", "ADMINISTRATION"));
mailerRouter.get("/status", status);
mailerRouter.get("/", validate(listSchema), list);
mailerRouter.post("/preview", validate(previewSchema), preview);
mailerRouter.post("/", validate(draftSchema), create);
mailerRouter.get("/:id", validate(idSchema), getOne);
mailerRouter.patch("/:id", validate(updateSchema), update);
mailerRouter.post("/:id/send", validate(idSchema), send);
mailerRouter.post("/:id/duplicate", validate(idSchema), duplicate);
mailerRouter.delete("/:id", validate(idSchema), remove);
