import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { settingsService } from "../system-admin/settings.service.js";
import { auditWhere } from "./audit.service.js";

const outcome = z.enum(["SUCCESS", "FAILURE", "DENIED"]);
const optionalDate = z.string().pipe(z.coerce.date()).optional();

const filterQuery = z.object({
  search: z.string().trim().max(100).optional(),
  resource: z.string().trim().max(80).optional(),
  outcome: outcome.optional(),
  actorId: z.uuid().optional(),
  from: optionalDate,
  to: optionalDate,
});

const listSchema = z.object({
  query: filterQuery.extend({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  }),
});
const exportSchema = z.object({ query: filterQuery });
const purgeSchema = z.object({
  body: z.object({ olderThanDays: z.number().int().min(30).max(3650).optional() }).strict(),
});

const actorSelect = { select: { id: true, firstName: true, surname: true, email: true, role: true } } as const;

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listSchema>;
  const where = auditWhere(query);
  const [total, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      include: { actor: actorSelect },
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  sendSuccess(res, rows, 200, {
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  });
};

const stats: RequestHandler = async (_req, res) => {
  const now = Date.now();
  const day = new Date(now - 24 * 3600_000);
  const week = new Date(now - 7 * 24 * 3600_000);
  const [total, last24h, failures24h, denied24h, byResource, byOutcome, oldest, resources] = await Promise.all([
    prisma.auditLog.count(),
    prisma.auditLog.count({ where: { createdAt: { gte: day } } }),
    prisma.auditLog.count({ where: { createdAt: { gte: day }, outcome: "FAILURE" } }),
    prisma.auditLog.count({ where: { createdAt: { gte: day }, outcome: "DENIED" } }),
    prisma.auditLog.groupBy({ by: ["resource"], where: { createdAt: { gte: week } }, _count: { _all: true } }),
    prisma.auditLog.groupBy({ by: ["outcome"], where: { createdAt: { gte: week } }, _count: { _all: true } }),
    prisma.auditLog.findFirst({ orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    prisma.auditLog.findMany({ distinct: ["resource"], select: { resource: true }, orderBy: { resource: "asc" } }),
  ]);
  sendSuccess(res, {
    total,
    last24h,
    failures24h,
    denied24h,
    oldestAt: oldest?.createdAt ?? null,
    retentionDays: await settingsService.get<number>("security.auditRetentionDays"),
    resources: resources.map((row) => row.resource),
    week: {
      byResource: byResource
        .map((row) => ({ resource: row.resource, count: row._count._all }))
        .sort((a, b) => b.count - a.count),
      byOutcome: byOutcome.map((row) => ({ outcome: row.outcome, count: row._count._all })),
    },
  });
};

function csvCell(value: unknown) {
  const text = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  // Neutralise spreadsheet formulas as well as quoting.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const exportCsv: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof exportSchema>;
  const rows = await prisma.auditLog.findMany({
    where: auditWhere(query),
    include: { actor: actorSelect },
    orderBy: { createdAt: "desc" },
    take: 10_000,
  });
  const header = ["Time", "Actor", "Email", "Role", "Action", "Summary", "Resource", "Resource ID", "Status", "Outcome", "IP address"];
  const lines = rows.map((row) =>
    [
      row.createdAt,
      row.actor ? `${row.actor.firstName} ${row.actor.surname}` : "",
      row.actor?.email ?? row.actorEmail ?? "",
      row.actorRole ?? "",
      row.action,
      row.summary,
      row.resource,
      row.resourceId,
      row.statusCode,
      row.outcome,
      row.ipAddress,
    ]
      .map(csvCell)
      .join(","),
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="audit-trail-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader("Cache-Control", "no-store");
  res.send([header.join(","), ...lines].join("\r\n"));
};

/** Removes events older than the retention period. Recent history can never be purged. */
const purge: RequestHandler = async (_req, res) => {
  const { body } = res.locals.validated as z.infer<typeof purgeSchema>;
  const days = body.olderThanDays ?? (await settingsService.get<number>("security.auditRetentionDays"));
  if (days < 30) throw new AppError(400, "RETENTION_TOO_SHORT", "Audit events from the last 30 days cannot be purged");
  const cutoff = new Date(Date.now() - days * 24 * 3600_000);
  const { count } = await prisma.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
  sendSuccess(res, { deleted: count, cutoff });
};

export const auditRouter = Router();
auditRouter.use(authenticate, authorize("SYSTEM_ADMIN"));
auditRouter.get("/", validate(listSchema), list);
auditRouter.get("/stats", stats);
auditRouter.get("/export.csv", validate(exportSchema), exportCsv);
auditRouter.post("/purge", validate(purgeSchema), purge);
