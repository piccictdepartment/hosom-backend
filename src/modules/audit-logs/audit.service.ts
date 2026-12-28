import type { Request, RequestHandler } from "express";
import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/AppError.js";
import type { AuditOutcome, Prisma, Role } from "../../generated/prisma/client.js";
import { settingsService } from "../system-admin/settings.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** Logged explicitly by the auth service, with the email that was tried. */
const SELF_LOGGED = new Set(["/api/auth/login"]);

const VERBS: Record<string, string> = { POST: "Created", PUT: "Saved", PATCH: "Updated", DELETE: "Deleted" };

export interface AuditEntry {
  actorId?: string | null;
  actorEmail?: string | null;
  actorRole?: Role | null;
  action: string;
  resource: string;
  resourceId?: string | null;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  outcome?: AuditOutcome;
  summary?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

function clip(value: string | null | undefined, max: number) {
  return value ? value.slice(0, max) : null;
}

/** Writes an audit event without ever failing the request that caused it. Await it only when ordering matters. */
export function recordAudit(entry: AuditEntry): Promise<void> {
  return prisma.auditLog
    .create({
      data: {
        actorId: entry.actorId ?? null,
        actorEmail: clip(entry.actorEmail, 255),
        actorRole: entry.actorRole ?? null,
        action: clip(entry.action, 120) ?? "unknown",
        resource: clip(entry.resource, 80) ?? "unknown",
        resourceId: clip(entry.resourceId, 64),
        method: entry.method ?? null,
        path: clip(entry.path, 255),
        statusCode: entry.statusCode ?? null,
        outcome: entry.outcome ?? "SUCCESS",
        summary: clip(entry.summary, 255),
        ipAddress: clip(entry.ipAddress, 64),
        userAgent: clip(entry.userAgent, 255),
      },
    })
    .then(() => undefined)
    .catch((error: unknown) => {
      if (env.NODE_ENV !== "test") console.error("[audit] could not record event", error);
    });
}

export function outcomeFor(status: number): AuditOutcome {
  if (status === 401 || status === 403) return "DENIED";
  return status >= 400 ? "FAILURE" : "SUCCESS";
}

/** Turns "/api/live-classes/<uuid>/cancel" into a readable action and resource. */
export function describeRequest(method: string, path: string) {
  const segments = path.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const resourceId = segments.find((segment) => UUID.test(segment)) ?? null;
  let named = segments.filter((segment) => !UUID.test(segment) && !/^\d+$/.test(segment));
  // "/admin/backups/..." reads better as "backups".
  if (named[0] === "admin" && named.length > 1) named = named.slice(1);
  const resource = named[0] ?? "api";
  const pattern = segments.map((segment) => (UUID.test(segment) ? ":id" : segment)).join("/");
  const sub = named.length > 1 ? named[named.length - 1]! : null;
  const readable = (value: string) => value.replaceAll("-", " ");
  const summary = sub
    ? `${readable(sub).replace(/^\w/, (c) => c.toUpperCase())} · ${readable(resource)}`
    : `${VERBS[method] ?? method} ${readable(resource)}`;
  return { action: `${method} /${pattern}`, resource, resourceId, summary };
}

export function requestContext(req: Request) {
  return { ipAddress: req.ip ?? null, userAgent: req.get("user-agent") ?? null };
}

/**
 * Records every state-changing API request once the response is sent:
 * who made it, what it touched and whether it succeeded. Bodies are never stored.
 */
export const auditTrail: RequestHandler = (req, res, next) => {
  if (!MUTATING.has(req.method)) return next();
  const path = req.originalUrl.split("?")[0] ?? req.originalUrl;
  // Read-only POSTs (previews) are not changes.
  if (SELF_LOGGED.has(path) || path.endsWith("/preview")) return next();

  res.on("finish", () => {
    // Requests rejected before sign-in are noise, not activity.
    if (!req.user && res.statusCode === 401) return;
    const described = describeRequest(req.method, path);
    void recordAudit({
      ...described,
      actorId: req.user?.id ?? null,
      actorRole: req.user?.role ?? null,
      method: req.method,
      path,
      statusCode: res.statusCode,
      outcome: outcomeFor(res.statusCode),
      ...requestContext(req),
    });
  });
  next();
};

/** Throws while an email is locked out after repeated failed sign-ins. */
export async function assertNotLockedOut(email: string) {
  const threshold = await settingsService.get<number>("security.loginLockoutThreshold");
  if (!threshold) return;
  const minutes = await settingsService.get<number>("security.loginLockoutMinutes");
  const windowStart = new Date(Date.now() - minutes * 60_000);
  // An administrator's unlock resets the count without deleting history.
  const unlock = await prisma.auditLog.findFirst({
    where: { action: "SIGN_IN_UNLOCK", actorEmail: email.toLowerCase(), createdAt: { gte: windowStart } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const since = unlock && unlock.createdAt > windowStart ? unlock.createdAt : windowStart;
  const failures = await prisma.auditLog.findMany({
    where: { action: "SIGN_IN", outcome: "FAILURE", actorEmail: email.toLowerCase(), createdAt: { gt: since } },
    orderBy: { createdAt: "desc" },
    take: threshold,
    select: { createdAt: true },
  });
  if (failures.length >= threshold) {
    const unlockAt = new Date(failures[0]!.createdAt.getTime() + minutes * 60_000);
    const wait = Math.max(1, Math.ceil((unlockAt.getTime() - Date.now()) / 60_000));
    throw new AppError(
      429,
      "ACCOUNT_TEMPORARILY_LOCKED",
      `Too many failed sign-in attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`,
    );
  }
}

export function recordSignIn(
  outcome: AuditOutcome,
  email: string,
  ctx: { ipAddress?: string | null; userAgent?: string | null } | undefined,
  user?: { id: string; role: Role } | null,
  summary?: string,
) {
  void recordAudit({
    actorId: user?.id ?? null,
    actorRole: user?.role ?? null,
    actorEmail: email.toLowerCase(),
    action: "SIGN_IN",
    resource: "auth",
    resourceId: user?.id ?? null,
    method: "POST",
    path: "/api/auth/login",
    statusCode: outcome === "SUCCESS" ? 200 : outcome === "DENIED" ? 403 : 401,
    outcome,
    summary: summary ?? (outcome === "SUCCESS" ? "Signed in" : "Failed sign-in"),
    ipAddress: ctx?.ipAddress ?? null,
    userAgent: ctx?.userAgent ?? null,
  });
}

export interface AuditFilters {
  search?: string | undefined;
  resource?: string | undefined;
  outcome?: AuditOutcome | undefined;
  actorId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

export function auditWhere(filters: AuditFilters): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};
  if (filters.resource) where.resource = filters.resource;
  if (filters.outcome) where.outcome = filters.outcome;
  if (filters.actorId) where.actorId = filters.actorId;
  if (filters.from || filters.to) {
    where.createdAt = {
      ...(filters.from ? { gte: filters.from } : {}),
      ...(filters.to ? { lte: filters.to } : {}),
    };
  }
  if (filters.search) {
    const term = filters.search.trim();
    where.OR = [
      { summary: { contains: term } },
      { action: { contains: term } },
      { actorEmail: { contains: term } },
      { path: { contains: term } },
      { ipAddress: { contains: term } },
      { actor: { OR: [{ firstName: { contains: term } }, { surname: { contains: term } }, { email: { contains: term } }] } },
    ];
  }
  return where;
}
