import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { recordAudit, requestContext } from "../audit-logs/audit.service.js";
import { activeSessionWhere, currentLockouts } from "./admin.overview.js";
import { settingsService } from "./settings.service.js";

const DAY = 24 * 3600_000;
const userSelect = { select: { id: true, firstName: true, surname: true, email: true, role: true, isActive: true } } as const;

const sessionsSchema = z.object({
  query: z.object({
    search: z.string().trim().max(100).optional(),
    role: z.string().trim().max(40).optional(),
  }),
});
const idSchema = z.object({ params: z.object({ id: z.uuid() }) });
const userIdSchema = z.object({ params: z.object({ userId: z.uuid() }) });
const unlockSchema = z.object({
  body: z.object({ email: z.string().trim().toLowerCase().pipe(z.email()) }).strict(),
});

const summary: RequestHandler = async (_req, res) => {
  const now = Date.now();
  const [active, idle, revoked24h, failures, lockouts, inactiveAccounts, neverSignedIn, dormantStaff, threshold, lockMinutes] =
    await Promise.all([
      prisma.userSession.count({ where: activeSessionWhere() }),
      prisma.userSession.count({
        where: { revokedAt: null, expiresAt: { gt: new Date() }, lastUsedAt: { lte: new Date(now - env.SESSION_IDLE_TIMEOUT_MS) } },
      }),
      prisma.userSession.count({ where: { revokedAt: { gte: new Date(now - DAY) } } }),
      prisma.auditLog.findMany({
        where: { action: "SIGN_IN", outcome: { in: ["FAILURE", "DENIED"] } },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { id: true, actorEmail: true, summary: true, outcome: true, ipAddress: true, userAgent: true, createdAt: true },
      }),
      currentLockouts(),
      prisma.user.findMany({
        where: { isActive: false },
        select: { id: true, firstName: true, surname: true, email: true, role: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: 50,
      }),
      prisma.user.count({ where: { loggedInAt: null, isActive: true } }),
      prisma.user.findMany({
        where: { role: { not: "STUDENT" }, isActive: true, OR: [{ loggedInAt: null }, { loggedInAt: { lt: new Date(now - 90 * DAY) } }] },
        select: { id: true, firstName: true, surname: true, email: true, role: true, loggedInAt: true, createdAt: true },
        orderBy: { loggedInAt: "asc" },
        take: 50,
      }),
      settingsService.get<number>("security.loginLockoutThreshold"),
      settingsService.get<number>("security.loginLockoutMinutes"),
    ]);
  const failures24h = failures.filter((row) => row.createdAt.getTime() >= now - DAY).length;
  sendSuccess(res, {
    stats: { activeSessions: active, idleSessions: idle, revoked24h, failures24h, lockouts: lockouts.length, neverSignedIn },
    policy: {
      idleTimeoutMinutes: Math.round(env.SESSION_IDLE_TIMEOUT_MS / 60000),
      sessionLifetime: env.JWT_EXPIRES,
      lockoutThreshold: threshold,
      lockoutMinutes: lockMinutes,
    },
    lockouts,
    recentFailures: failures,
    inactiveAccounts,
    dormantStaff,
  });
};

const listSessions: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof sessionsSchema>;
  const term = query.search?.trim();
  const sessions = await prisma.userSession.findMany({
    where: {
      ...activeSessionWhere(),
      user: {
        ...(query.role ? { role: query.role as never } : {}),
        ...(term
          ? { OR: [{ firstName: { contains: term } }, { surname: { contains: term } }, { email: { contains: term } }] }
          : {}),
      },
    },
    include: { user: userSelect },
    orderBy: { lastUsedAt: "desc" },
    take: 300,
  });
  sendSuccess(
    res,
    sessions.map((session) => ({ ...session, isCurrent: session.id === req.user!.sessionId })),
  );
};

const revokeSession: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  if (params.id === req.user!.sessionId) {
    throw new AppError(400, "CANNOT_REVOKE_CURRENT", "Use Sign out to end your own current session");
  }
  const session = await prisma.userSession.findUnique({ where: { id: params.id }, select: { id: true, revokedAt: true } });
  if (!session) throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
  if (!session.revokedAt) await prisma.userSession.update({ where: { id: params.id }, data: { revokedAt: new Date() } });
  res.status(204).end();
};

const revokeUserSessions: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof userIdSchema>;
  const { count } = await prisma.userSession.updateMany({
    where: {
      userId: params.userId,
      revokedAt: null,
      // Never sign the administrator out of the session they are using.
      ...(req.user!.sessionId ? { id: { not: req.user!.sessionId } } : {}),
    },
    data: { revokedAt: new Date() },
  });
  sendSuccess(res, { revoked: count });
};

const unlock: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof unlockSchema>;
  await recordAudit({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    actorEmail: body.email,
    action: "SIGN_IN_UNLOCK",
    resource: "auth",
    method: "POST",
    path: req.originalUrl.split("?")[0] ?? null,
    statusCode: 200,
    outcome: "SUCCESS",
    summary: `Sign-in lockout cleared for ${body.email}`,
    ...requestContext(req),
  });
  sendSuccess(res, { email: body.email, unlocked: true });
};

export const securityRouter = Router();
securityRouter.use(authenticate, authorize("SYSTEM_ADMIN"));
securityRouter.get("/", summary);
securityRouter.get("/sessions", validate(sessionsSchema), listSessions);
securityRouter.post("/sessions/:id/revoke", validate(idSchema), revokeSession);
securityRouter.post("/users/:userId/revoke-sessions", validate(userIdSchema), revokeUserSessions);
securityRouter.post("/lockouts/unlock", validate(unlockSchema), unlock);
