import type { Router } from "express";
import { ALLOWED_ROLES } from "../../middleware/authorize.js";
import { authenticate } from "../../middleware/authenticate.js";
import type { Role } from "../../generated/prisma/client.js";

export const ALL_ROLES: Role[] = [
  "STUDENT",
  "LECTURER",
  "SECRETARIAT",
  "FINANCE",
  "ADMINISTRATION",
  "HEAD_OF_PROGRAMS",
  "HEAD_OF_HOSOM",
  "DIRECTOR",
  "MEDIA",
  "SYSTEM_ADMIN",
];

export interface EndpointAccess {
  method: string;
  path: string;
  /** "public" needs no sign-in; "signed-in" accepts any role (services may narrow it further). */
  access: "public" | "signed-in" | "roles";
  roles: Role[];
}

type AnyLayer = {
  handle: unknown;
  route?: { path: string; methods: Record<string, boolean>; stack: AnyLayer[] };
};

function guardOf(handle: unknown): { authenticates: boolean; roles: Role[] | null } {
  if (handle === authenticate) return { authenticates: true, roles: null };
  if (typeof handle === "function" && ALLOWED_ROLES in handle) {
    return { authenticates: false, roles: (handle as unknown as Record<symbol, Role[]>)[ALLOWED_ROLES] ?? null };
  }
  return { authenticates: false, roles: null };
}

function intersect(current: Role[] | null, next: Role[] | null) {
  if (!next) return current;
  if (!current) return [...next];
  return current.filter((role) => next.includes(role));
}

/** Reads the guards that are really attached to each route, in registration order. */
export function collectEndpoints(mounts: ReadonlyArray<readonly [string, Router]>): EndpointAccess[] {
  const endpoints: EndpointAccess[] = [];

  for (const [mountPath, router] of mounts) {
    let authenticated = false;
    let roles: Role[] | null = null;
    const stack = (router as unknown as { stack: AnyLayer[] }).stack ?? [];

    for (const layer of stack) {
      if (!layer.route) {
        // Router-level middleware applies to every route registered after it.
        const guard = guardOf(layer.handle);
        if (guard.authenticates) authenticated = true;
        if (guard.roles) {
          authenticated = true;
          roles = intersect(roles, guard.roles);
        }
        continue;
      }

      let routeAuth = authenticated;
      let routeRoles = roles;
      for (const inner of layer.route.stack) {
        const guard = guardOf(inner.handle);
        if (guard.authenticates) routeAuth = true;
        if (guard.roles) {
          routeAuth = true;
          routeRoles = intersect(routeRoles, guard.roles);
        }
      }

      const path = `/api${mountPath}${layer.route.path === "/" ? "" : layer.route.path}`;
      for (const method of Object.keys(layer.route.methods)) {
        if (method === "_all") continue;
        endpoints.push({
          method: method.toUpperCase(),
          path,
          access: routeRoles ? "roles" : routeAuth ? "signed-in" : "public",
          roles: routeRoles ?? (routeAuth ? [...ALL_ROLES] : []),
        });
      }
    }
  }

  return endpoints;
}

export function domainOf(path: string) {
  const segment = path.replace(/^\/api\//, "").split("/")[0] ?? "";
  return segment || "api";
}
