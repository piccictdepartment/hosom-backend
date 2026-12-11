import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/AppError.js";
import { isEmailEnabled } from "../../integrations/email/mailer.js";

export type SettingType = "string" | "text" | "number" | "boolean" | "select" | "email" | "url";
export type SettingValue = string | number | boolean;

export interface SettingDefinition {
  key: string;
  label: string;
  category: "Institution" | "Regional" | "Academic" | "Security" | "Communication" | "Maintenance";
  type: SettingType;
  defaultValue: SettingValue;
  description: string;
  options?: string[];
  min?: number;
  max?: number;
}

/** Every configurable value, with its default. Stored rows only hold overrides. */
export const SETTING_DEFINITIONS: SettingDefinition[] = [
  { key: "institution.name", label: "Institution name", category: "Institution", type: "string", defaultValue: "Hope School of Ministry", description: "Shown on portals, reports and emails." },
  { key: "institution.shortName", label: "Short name", category: "Institution", type: "string", defaultValue: "HOSOM", description: "Abbreviation used in headings and reference numbers." },
  { key: "institution.organisation", label: "Parent organisation", category: "Institution", type: "string", defaultValue: "Pentecost International Christian Centre", description: "The organisation that runs the school." },
  { key: "institution.email", label: "Contact email", category: "Institution", type: "email", defaultValue: "", description: "Public contact address for students and applicants." },
  { key: "institution.phone", label: "Contact phone", category: "Institution", type: "string", defaultValue: "", description: "Main office phone number." },
  { key: "institution.address", label: "Postal address", category: "Institution", type: "text", defaultValue: "", description: "Address printed on letters and receipts." },
  { key: "institution.website", label: "Website", category: "Institution", type: "url", defaultValue: "", description: "Public website address." },

  { key: "regional.timezone", label: "Timezone", category: "Regional", type: "select", defaultValue: "Africa/Blantyre", options: ["Africa/Blantyre", "Africa/Johannesburg", "Africa/Lusaka", "Africa/Harare", "Africa/Nairobi", "UTC"], description: "Used for schedules, deadlines and reports." },
  { key: "regional.currency", label: "Currency", category: "Regional", type: "select", defaultValue: "MWK", options: ["MWK", "USD", "ZAR", "ZMW"], description: "Currency for fees and payments." },
  { key: "regional.dateFormat", label: "Date format", category: "Regional", type: "select", defaultValue: "DD MMM YYYY", options: ["DD MMM YYYY", "DD/MM/YYYY", "YYYY-MM-DD"], description: "How dates appear in documents." },

  { key: "academic.passMark", label: "Pass mark (%)", category: "Academic", type: "number", defaultValue: 50, min: 0, max: 100, description: "Reference pass mark shown with results and reports." },

  { key: "security.loginLockoutThreshold", label: "Failed sign-ins before lockout", category: "Security", type: "number", defaultValue: 5, min: 0, max: 50, description: "Temporarily blocks sign-in for an email after this many failures. 0 turns lockout off." },
  { key: "security.loginLockoutMinutes", label: "Lockout duration (minutes)", category: "Security", type: "number", defaultValue: 15, min: 1, max: 1440, description: "How long a lockout lasts, counted from the latest failure." },
  { key: "security.auditRetentionDays", label: "Audit retention (days)", category: "Security", type: "number", defaultValue: 365, min: 30, max: 3650, description: "Audit events older than this can be purged from the Audit Trail page." },

  { key: "communication.mailSignature", label: "Mailer signature", category: "Communication", type: "text", defaultValue: "Hope School of Ministry", description: "Appended to messages sent from the Mailer." },
  { key: "communication.maxRecipients", label: "Maximum recipients per message", category: "Communication", type: "number", defaultValue: 500, min: 1, max: 5000, description: "Upper limit for a single Mailer send." },

  { key: "maintenance.enabled", label: "Maintenance mode", category: "Maintenance", type: "boolean", defaultValue: false, description: "When on, only system administrators can make changes. Everyone can still sign in and view data." },
  { key: "maintenance.message", label: "Maintenance message", category: "Maintenance", type: "text", defaultValue: "The portal is undergoing maintenance. Changes are temporarily disabled.", description: "Shown to users whose changes are blocked." },
];

const definitionsByKey = new Map(SETTING_DEFINITIONS.map((item) => [item.key, item]));

let cache: { values: Map<string, string>; loadedAt: number } | null = null;
const CACHE_MS = 30_000;

async function storedValues() {
  if (cache && Date.now() - cache.loadedAt < CACHE_MS) return cache.values;
  const rows = await prisma.systemSetting.findMany({ select: { key: true, value: true } });
  cache = { values: new Map(rows.map((row) => [row.key, row.value])), loadedAt: Date.now() };
  return cache.values;
}

function decode(definition: SettingDefinition, raw: string | undefined): SettingValue {
  if (raw === undefined) return definition.defaultValue;
  if (definition.type === "number") {
    const value = Number(raw);
    return Number.isFinite(value) ? value : definition.defaultValue;
  }
  if (definition.type === "boolean") return raw === "true";
  return raw;
}

export function coerceSetting(key: string, value: unknown): string {
  const definition = definitionsByKey.get(key);
  if (!definition) throw new AppError(400, "UNKNOWN_SETTING", `Unknown setting: ${key}`);
  const fail = (message: string) => {
    throw new AppError(400, "INVALID_SETTING", `${definition.label}: ${message}`);
  };

  switch (definition.type) {
    case "number": {
      const number = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(number)) fail("enter a number");
      if (definition.min !== undefined && number < definition.min) fail(`must be at least ${definition.min}`);
      if (definition.max !== undefined && number > definition.max) fail(`must be at most ${definition.max}`);
      return String(number);
    }
    case "boolean":
      if (typeof value !== "boolean") fail("must be true or false");
      return String(value);
    case "select":
      if (typeof value !== "string" || !definition.options?.includes(value)) fail(`choose one of ${definition.options?.join(", ")}`);
      return value as string;
    default: {
      if (typeof value !== "string") fail("must be text");
      const text = (value as string).trim();
      if (text.length > 2000) fail("is too long");
      if (definition.type === "email" && text && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) fail("enter a valid email address");
      if (definition.type === "url" && text && !/^https?:\/\/\S+$/i.test(text)) fail("enter a web address starting with http:// or https://");
      return text;
    }
  }
}

export const settingsService = {
  async get<T extends SettingValue>(key: string): Promise<T> {
    const definition = definitionsByKey.get(key);
    if (!definition) throw new Error(`Unknown setting ${key}`);
    const values = await storedValues();
    return decode(definition, values.get(key)) as T;
  },

  async list() {
    const rows = await prisma.systemSetting.findMany({
      include: { updatedBy: { select: { id: true, firstName: true, surname: true } } },
    });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const settings = SETTING_DEFINITIONS.map((definition) => {
      const row = byKey.get(definition.key);
      return {
        ...definition,
        value: decode(definition, row?.value),
        isDefault: !row,
        updatedAt: row?.updatedAt ?? null,
        updatedBy: row?.updatedBy ?? null,
      };
    });

    // Values that come from the server environment and can only change on deploy.
    const environment = [
      { key: "env.nodeEnv", label: "Environment", value: env.NODE_ENV },
      { key: "env.sessionIdleTimeout", label: "Session idle timeout", value: `${Math.round(env.SESSION_IDLE_TIMEOUT_MS / 60000)} minutes` },
      { key: "env.jwtExpires", label: "Session lifetime", value: env.JWT_EXPIRES },
      { key: "env.uploadLimit", label: "Upload size limit", value: `${Math.round(env.UPLOAD_MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB` },
      { key: "env.bodyLimit", label: "Request body limit", value: env.BODY_LIMIT },
      { key: "env.email", label: "Email delivery", value: isEmailEnabled() ? "Configured" : "Not configured" },
      { key: "env.rateLimit", label: "API rate limit", value: `${env.RATE_LIMIT_MAX} requests / ${Math.round(env.RATE_LIMIT_WINDOW_MS / 60000)} min` },
    ];
    return { settings, environment };
  },

  async update(values: Record<string, unknown>, userId: string) {
    const entries = Object.entries(values).map(([key, value]) => [key, coerceSetting(key, value)] as const);
    await prisma.$transaction(
      entries.map(([key, value]) =>
        prisma.systemSetting.upsert({
          where: { key },
          create: { key, value, updatedById: userId },
          update: { value, updatedById: userId },
        }),
      ),
    );
    cache = null;
    return this.list();
  },

  async reset(key: string) {
    if (!definitionsByKey.has(key)) throw new AppError(404, "UNKNOWN_SETTING", `Unknown setting: ${key}`);
    await prisma.systemSetting.deleteMany({ where: { key } });
    cache = null;
  },
};
