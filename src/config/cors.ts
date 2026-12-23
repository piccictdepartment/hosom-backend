import { networkInterfaces } from "node:os";
import type { CorsOptions } from "cors";
import { AppError } from "../core/errors/AppError.js";
import { env } from "./env.js";

function lanHostnames() {
  const hosts = new Set(["localhost", "127.0.0.1"]);
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      const family = String(address.family);
      if ((family === "IPv4" || family === "4") && !address.internal) {
        hosts.add(address.address);
      }
    }
  }
  return hosts;
}

function isDevLanOrigin(origin: string) {
  if (env.NODE_ENV === "production") return false;
  try {
    const url = new URL(origin);
    return (url.protocol === "http:" || url.protocol === "https:") && lanHostnames().has(url.hostname);
  } catch {
    return false;
  }
}

export const corsOptions: CorsOptions = {
  origin(origin, callback) {
    if (!origin || env.CORS_ORIGINS.includes(origin) || isDevLanOrigin(origin)) {
      callback(null, true);
      return;
    }
    callback(new AppError(403, "CORS_FORBIDDEN", "Origin is not allowed"));
  },
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  exposedHeaders: ["X-Request-Id"],
  maxAge: 600,
};
