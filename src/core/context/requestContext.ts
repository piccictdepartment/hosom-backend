import { AsyncLocalStorage } from "node:async_hooks";
import type { Request, RequestHandler } from "express";

/**
 * Per-request context, so deep helpers (such as file storage) can tell who is acting
 * without every caller passing the user along.
 */
const storage = new AsyncLocalStorage<{ req: Request }>();

export const requestContext: RequestHandler = (req, _res, next) => {
  storage.run({ req }, next);
};

/** The signed-in user of the current request, once `authenticate` has run. */
export function currentUserId(): string | null {
  return storage.getStore()?.req.user?.id ?? null;
}
