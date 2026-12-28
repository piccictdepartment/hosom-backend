import type { Request } from "express";
import { normaliseIp } from "./sittingLock.js";

export type SittingContext = {
  sessionId?: string;
  ipAddress: string | null;
  userAgent: string | null;
};

export function sittingContextOf(req: Request): SittingContext {
  return {
    sessionId: req.user?.sessionId,
    ipAddress: normaliseIp(req.ip ?? null),
    userAgent: req.get("user-agent")?.slice(0, 255) ?? null,
  };
}
