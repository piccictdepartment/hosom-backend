import { prisma } from "../config/database.js";
import { env } from "../config/env.js";
import {
  SUPPORTED_NOTIFICATION_TYPES,
  dispatchApplicationNotification,
} from "../integrations/email/applicationNotification.service.js";
import { isEmailEnabled } from "../integrations/email/mailer.js";

const BATCH_SIZE = 25;
// Leave fresh notifications to the inline send that follows their creation.
const GRACE_PERIOD_MS = 60 * 1000;
// Never pick up old backlogs (e.g. admissions finalised before email was enabled).
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

let running = false;

/** Retry application emails that are still pending or that failed earlier. */
export async function processPendingEmails() {
  if (running || !isEmailEnabled()) return;
  running = true;
  try {
    const due = await prisma.applicationNotification.findMany({
      where: {
        status: { in: ["PENDING", "FAILED"] },
        notificationType: { in: SUPPORTED_NOTIFICATION_TYPES },
        attempts: { lt: env.EMAIL_MAX_ATTEMPTS },
        createdAt: {
          lt: new Date(Date.now() - GRACE_PERIOD_MS),
          gt: new Date(Date.now() - MAX_AGE_MS),
        },
      },
      orderBy: { createdAt: "asc" },
      take: BATCH_SIZE,
      select: { id: true },
    });
    for (const { id } of due) {
      await dispatchApplicationNotification(id);
    }
  } catch (error) {
    console.error("Email retry job failed", error);
  } finally {
    running = false;
  }
}

export function startEmailJob() {
  if (!isEmailEnabled()) {
    console.info("Email delivery disabled: SYSTEM_SMTP_HOST is not configured");
    return () => {};
  }
  const timer = setInterval(() => void processPendingEmails(), env.EMAIL_RETRY_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
