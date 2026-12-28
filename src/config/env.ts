import "dotenv/config";
import { z } from "zod";
import { parseDatabaseUrl } from "./databaseUrl.js";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().refine((value) => {
    try {
      parseDatabaseUrl(value);
      return true;
    } catch {
      return false;
    }
  }, "Use mysql://user:password@host:3306/database"),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://localhost:3000")
    .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean))
    .pipe(z.array(z.url())),
  BODY_LIMIT: z.string().regex(/^\d+(b|kb|mb)$/i).default("100kb"),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(2000),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900_000),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES: z.string().default("7d"),
  SESSION_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(30 * 60 * 1000),
  UPLOAD_DIR: z.string().min(1).default("uploads"),
  UPLOAD_MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().max(100 * 1024 * 1024).default(10 * 1024 * 1024),
  // File storage. "s3" sends every upload to the S3-compatible bucket (Supabase Storage);
  // "local" writes to UPLOAD_DIR and is meant for offline development only.
  STORAGE_DRIVER: z.enum(["s3", "local"]).default("s3"),
  S3_ENDPOINT: z.preprocess((value) => (value === "" ? undefined : value), z.url().optional()),
  S3_REGION: z.string().trim().default("us-east-1"),
  S3_BUCKET: z.string().trim().optional(),
  S3_ACCESS_KEY_ID: z.string().trim().optional(),
  S3_SECRET_ACCESS_KEY: z.string().trim().optional(),
  // Outbound email (SMTP). When SYSTEM_SMTP_HOST is unset, email delivery is disabled
  // and notifications stay PENDING until it is configured.
  SYSTEM_SMTP_HOST: z.string().trim().optional().transform((value) => value || undefined),
  SYSTEM_SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  SYSTEM_SMTP_SECURE: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  SYSTEM_SMTP_USER: z.string().trim().optional(),
  SYSTEM_SMTP_PASS: z.string().optional(),
  SYSTEM_SMTP_FROM: z.string().trim().optional(),
  SYSTEM_SMTP_FROM_NAME: z.string().trim().default("PICC"),
  // Public website used for links inside emails.
  PUBLIC_SITE_URL: z.url().default("http://localhost:3000"),
  EMAIL_RETRY_INTERVAL_MS: z.coerce.number().int().min(10000).default(5 * 60 * 1000),
  EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
});

const result = schema
  .superRefine((value, ctx) => {
    if (value.STORAGE_DRIVER !== "s3") return;
    for (const key of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
      if (!value[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when STORAGE_DRIVER is "s3"` });
    }
  })
  .safeParse(process.env);
if (!result.success) {
  const fields = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid environment configuration:\n${fields.join("\n")}`);
}

export const env = result.data;
