import { isIP } from "node:net";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { isEmailEnabled, verifyEmailTransport } from "../../integrations/email/mailer.js";
import { settingsService } from "./settings.service.js";
import { storageService } from "../../integrations/storage/storage.service.js";

// ---------------------------------------------------------------- settings

const settingsUpdateSchema = z.object({
  body: z.object({ values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])) }).strict(),
});
const settingKeySchema = z.object({ params: z.object({ key: z.string().min(3).max(80) }) });

export const settingsRouter = Router();
settingsRouter.use(authenticate, authorize("SYSTEM_ADMIN"));
settingsRouter.get("/", async (_req, res) => {
  sendSuccess(res, await settingsService.list());
});
settingsRouter.put("/", validate(settingsUpdateSchema), async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof settingsUpdateSchema>;
  if (!Object.keys(body.values).length) throw new AppError(400, "NO_CHANGES", "Provide at least one setting");
  sendSuccess(res, await settingsService.update(body.values, req.user!.id));
});
settingsRouter.delete("/:key", validate(settingKeySchema), async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof settingKeySchema>;
  await settingsService.reset(params.key);
  sendSuccess(res, await settingsService.list());
});

// ------------------------------------------------------------ integrations

const category = z.enum(["EMAIL", "PAYMENTS", "VIDEO", "STORAGE", "SMS", "IDENTITY", "OTHER"]);
const status = z.enum(["PLANNED", "CONFIGURED", "CONNECTED", "DISABLED", "ERROR"]);
const optionalText = (max: number) => z.string().trim().max(max).optional().nullable().transform((value) => value || null);
const httpsUrl = z
  .string()
  .trim()
  .max(255)
  .refine((value) => /^https:\/\/\S+$/i.test(value), "Use an https:// address")
  .optional()
  .nullable()
  .transform((value) => value || null);

const integrationFields = {
  key: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,58}$/, "Use lowercase letters, numbers and dashes"),
  name: z.string().trim().min(2).max(120),
  category,
  provider: optionalText(120),
  status: status.optional(),
  endpointUrl: httpsUrl,
  owner: optionalText(120),
  notes: optionalText(2000),
};
// Credentials belong in server environment variables, never in this register.
const SECRET_HINT = /(secret|password|passwd|api[_-]?key|token|private[_-]?key)\s*[:=]/i;

const createIntegrationSchema = z.object({
  body: z
    .object(integrationFields)
    .strict()
    .refine((value) => !SECRET_HINT.test(value.notes ?? ""), { message: "Do not store credentials in notes; use server environment variables", path: ["notes"] }),
});
const updateIntegrationSchema = z.object({
  params: z.object({ id: z.uuid() }),
  body: z
    .object({
      name: integrationFields.name.optional(),
      category: category.optional(),
      provider: optionalText(120),
      status: status.optional(),
      endpointUrl: httpsUrl,
      owner: optionalText(120),
      notes: optionalText(2000),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" })
    .refine((value) => !SECRET_HINT.test(value.notes ?? ""), { message: "Do not store credentials in notes; use server environment variables", path: ["notes"] }),
});
const integrationIdSchema = z.object({ params: z.object({ id: z.uuid() }) });

/** Services the platform itself depends on, detected from the running server. */
async function builtInServices() {
  const dbStarted = performance.now();
  let dbOk = true;
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    dbOk = false;
  }
  const [storage, bucket] = await Promise.all([storageService.usage(), storageService.ping()]);
  const megabytes = (storage.bytes / (1024 * 1024)).toFixed(1);
  return [
    {
      key: "database",
      name: "MySQL database",
      category: "STORAGE",
      status: dbOk ? "CONNECTED" : "ERROR",
      detail: dbOk ? `Responding in ${Math.round(performance.now() - dbStarted)} ms` : "Not responding",
    },
    {
      key: "file-storage",
      name: storage.driver === "s3" ? "File storage (S3 bucket)" : "File storage (local disk)",
      category: "STORAGE",
      status: bucket.ok ? "CONNECTED" : "ERROR",
      detail:
        storage.driver === "s3"
          ? bucket.ok
            ? `${storage.files} files · ${megabytes} MB in bucket "${storage.bucket}" (hosom/) · responding in ${bucket.ms} ms`
            : `Bucket "${storage.bucket}" is not reachable: ${bucket.error}`
          : `${storage.files} files · ${megabytes} MB in ${env.UPLOAD_DIR}/`,
    },
    {
      key: "smtp",
      name: "Outbound email (SMTP)",
      category: "EMAIL",
      status: isEmailEnabled() ? "CONFIGURED" : "PLANNED",
      detail: isEmailEnabled() ? `Host ${env.SYSTEM_SMTP_HOST}:${env.SYSTEM_SMTP_PORT}` : "Set SYSTEM_SMTP_HOST and related variables to enable",
    },
  ];
}

function isPrivateHost(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return true;
  if (isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (isIP(host) === 6) return host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80");
  return false;
}

async function checkIntegration(integration: { category: string; endpointUrl: string | null }) {
  if (integration.category === "EMAIL" && !integration.endpointUrl) {
    try {
      await verifyEmailTransport();
      return { ok: true, message: "SMTP server accepted the connection" };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message.slice(0, 200) : "SMTP check failed" };
    }
  }
  if (!integration.endpointUrl) return { ok: false, message: "Add an https endpoint to run a reachability check" };

  const url = new URL(integration.endpointUrl);
  if (isPrivateHost(url.hostname)) return { ok: false, message: "Checks only reach public https addresses" };
  try {
    const response = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(6000) });
    return { ok: response.status < 500, message: `Responded with HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? `Unreachable: ${error.message}`.slice(0, 200) : "Unreachable" };
  }
}

const creatorSelect = { select: { id: true, firstName: true, surname: true } } as const;

export const integrationsRouter = Router();
integrationsRouter.use(authenticate, authorize("SYSTEM_ADMIN"));
integrationsRouter.get("/", async (_req, res) => {
  const [registered, services] = await Promise.all([
    prisma.integration.findMany({ include: { createdBy: creatorSelect }, orderBy: [{ category: "asc" }, { name: "asc" }] }),
    builtInServices(),
  ]);
  sendSuccess(res, { registered, services });
});
integrationsRouter.post("/", validate(createIntegrationSchema), async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createIntegrationSchema>;
  const exists = await prisma.integration.findUnique({ where: { key: body.key }, select: { id: true } });
  if (exists) throw new AppError(409, "INTEGRATION_KEY_TAKEN", "An integration with that key already exists");
  const integration = await prisma.integration.create({
    data: { ...body, createdById: req.user!.id },
    include: { createdBy: creatorSelect },
  });
  sendSuccess(res, integration, 201);
});
integrationsRouter.patch("/:id", validate(updateIntegrationSchema), async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateIntegrationSchema>;
  const exists = await prisma.integration.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!exists) throw new AppError(404, "INTEGRATION_NOT_FOUND", "Integration not found");
  sendSuccess(res, await prisma.integration.update({ where: { id: params.id }, data: body, include: { createdBy: creatorSelect } }));
});
integrationsRouter.post("/:id/check", validate(integrationIdSchema), async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof integrationIdSchema>;
  const integration = await prisma.integration.findUnique({ where: { id: params.id } });
  if (!integration) throw new AppError(404, "INTEGRATION_NOT_FOUND", "Integration not found");
  const result = await checkIntegration(integration);
  const updated = await prisma.integration.update({
    where: { id: params.id },
    data: {
      lastCheckedAt: new Date(),
      lastCheckOk: result.ok,
      lastCheckMessage: result.message.slice(0, 255),
      // A failed check flags the integration; a passing one never changes a deliberate status.
      ...(result.ok ? {} : integration.status === "CONNECTED" ? { status: "ERROR" as const } : {}),
    },
    include: { createdBy: creatorSelect },
  });
  sendSuccess(res, updated);
});
integrationsRouter.delete("/:id", validate(integrationIdSchema), async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof integrationIdSchema>;
  const { count } = await prisma.integration.deleteMany({ where: { id: params.id } });
  if (!count) throw new AppError(404, "INTEGRATION_NOT_FOUND", "Integration not found");
  res.status(204).end();
});
