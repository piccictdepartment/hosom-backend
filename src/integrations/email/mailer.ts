import path from "node:path";
import nodemailer, { type Transporter } from "nodemailer";
import type Mail from "nodemailer/lib/mailer/index.js";

import { env } from "../../config/env.js";

export type OutgoingEmail = {
  to: string | string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html: string;
  text: string;
  attachments?: Mail.Attachment[];
};

/** Content ID used by templates to reference the inline HOSOM logo (`cid:hosom-logo`). */
export const LOGO_CID = "hosom-logo";
const LOGO_PATH = path.resolve(process.cwd(), "assets/email/hosom-logo.png");

let transporter: Transporter | null = null;

/** Sending is off in tests and whenever SMTP is not configured. */
export function isEmailEnabled() {
  return env.NODE_ENV !== "test" && Boolean(env.SYSTEM_SMTP_HOST);
}

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SYSTEM_SMTP_HOST,
      port: env.SYSTEM_SMTP_PORT,
      secure: env.SYSTEM_SMTP_SECURE,
      auth: env.SYSTEM_SMTP_USER
        ? { user: env.SYSTEM_SMTP_USER, pass: env.SYSTEM_SMTP_PASS }
        : undefined,
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
  }
  return transporter;
}

/** Address shown to recipients for help; the sending mailbox. */
export function supportEmail() {
  return env.SYSTEM_SMTP_FROM ?? env.SYSTEM_SMTP_USER ?? "";
}

const RETRY_DELAYS_MS = [0, 30_000, 120_000];

/**
 * Sends without blocking the caller, retrying a few times in-process.
 * `build` runs once, so a message is never rebuilt with different content.
 * Never throws; a final failure is logged.
 */
export function sendEmailInBackground(label: string, build: () => Promise<OutgoingEmail | null>) {
  if (!isEmailEnabled()) return;

  void (async () => {
    let message: OutgoingEmail | null;
    try {
      message = await build();
    } catch (error) {
      console.error(`[email] ${label}: could not prepare message`, error);
      return;
    }
    if (!message) return;

    for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt += 1) {
      if (RETRY_DELAYS_MS[attempt]) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]).unref());
      }
      try {
        await sendEmail(message);
        return;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const final = attempt === RETRY_DELAYS_MS.length - 1;
        console.error(`[email] ${label} to ${message.to}: attempt ${attempt + 1} failed: ${reason}${final ? " (giving up)" : ""}`);
      }
    }
  })();
}

export async function sendEmail(message: OutgoingEmail) {
  if (!isEmailEnabled()) {
    throw new Error("Email delivery is not configured");
  }

  const fromAddress = env.SYSTEM_SMTP_FROM ?? env.SYSTEM_SMTP_USER;
  if (!fromAddress) {
    throw new Error("SYSTEM_SMTP_FROM is not configured");
  }

  return getTransporter().sendMail({
    from: { name: env.SYSTEM_SMTP_FROM_NAME, address: fromAddress },
    replyTo: fromAddress,
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    html: message.html,
    text: message.text,
    attachments: [
      { filename: "hosom-logo.png", path: LOGO_PATH, cid: LOGO_CID },
      ...(message.attachments ?? []),
    ],
  });
}

/** Opens and closes an SMTP connection to confirm the settings work. Sends nothing. */
export async function verifyEmailTransport() {
  if (!isEmailEnabled()) throw new Error("Email delivery is not configured");
  await getTransporter().verify();
}
