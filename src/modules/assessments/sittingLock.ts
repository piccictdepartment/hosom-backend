/** In-memory sitting locks. Auth already loaded the session; this avoids extra reads on heartbeat and autosave. */

export type SittingBind = {
  sessionId: string | null;
  ip: string | null;
  studentId: string;
  dueAt: number;
  bindSession: boolean;
  bindIp: boolean;
};

const live = new Map<string, SittingBind>();

export function normaliseIp(value: string | null | undefined): string | null {
  if (!value) return null;
  let ip = value.trim().slice(0, 64);
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (ip === "::1") ip = "127.0.0.1";
  return ip || null;
}

export function rememberLock(attemptId: string, bind: SittingBind) {
  live.set(attemptId, bind);
}

export function forgetLock(attemptId: string) {
  live.delete(attemptId);
}

export function readLock(attemptId: string) {
  return live.get(attemptId) ?? null;
}

export function lockMatches(bind: SittingBind, sessionId: string | undefined, ip: string | null) {
  if (bind.bindSession && bind.sessionId && bind.sessionId !== (sessionId ?? null)) return "SESSION" as const;
  if (bind.bindIp && bind.ip && bind.ip !== ip) return "IP" as const;
  return null;
}
