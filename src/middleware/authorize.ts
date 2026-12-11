import type { RequestHandler } from "express";
import type { Role } from "../generated/prisma/client.js";
import { AppError } from "../core/errors/AppError.js";

/** Tag read by the permission matrix to report which roles a route allows. */
export const ALLOWED_ROLES = Symbol.for("hosom.allowedRoles");

export function authorize(...roles: Role[]): RequestHandler {
  const handler: RequestHandler = (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, "MISSING_TOKEN", "Authentication required"));
    }
    if (!roles.includes(req.user.role)) {
      return next(new AppError(403, "FORBIDDEN", "You do not have permission to perform this action"));
    }
    next();
  };
  Object.defineProperty(handler, ALLOWED_ROLES, { value: roles });
  return handler;
}
