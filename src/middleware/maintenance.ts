import type { RequestHandler } from "express";
import { prisma } from "../config/database.js";
import { AppError } from "../core/errors/AppError.js";
import { verifyToken } from "../core/security/jwt.js";
import { settingsService } from "../modules/system-admin/settings.service.js";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * While maintenance mode is on, only system administrators may change data.
 * Signing in and out keeps working so administrators can reach the switch.
 */
export const maintenanceGuard: RequestHandler = async (req, _res, next) => {
  if (!MUTATING.has(req.method) || req.path.startsWith("/auth/")) return next();
  if (!(await settingsService.get<boolean>("maintenance.enabled"))) return next();

  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    try {
      const payload = await verifyToken(header.slice(7).trim());
      // Check the stored role: a token can outlive a role change.
      const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { role: true, isActive: true } });
      if (user?.isActive && user.role === "SYSTEM_ADMIN") return next();
    } catch {
      // Fall through to the maintenance response.
    }
  }

  const message = await settingsService.get<string>("maintenance.message");
  next(new AppError(503, "MAINTENANCE_MODE", message || "The portal is undergoing maintenance."));
};
