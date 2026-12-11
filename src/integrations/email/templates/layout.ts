import { LOGO_CID } from "../mailer.js";

/**
 * Shared building blocks for HOSOM transactional emails.
 * Every template renders through renderEmailLayout so all emails share
 * the same header, palette, sign-off and footer.
 */

export const SCHOOL = "Hope School of Ministry";
export const ORG = "Pentecost International Christian Centre";

//djdk

const COLORS = {
  navy: "#061a38",
  blue: "#2563eb",
  ink: "#425466",
  muted: "#5b6b80",
  faint: "#8a9ab0",
  line: "#e2e9f2",
  surface: "#f4f7fc",
};

const BADGE_TONES = {
  success: { bg: "#e7f6ee", fg: "#15803d" },
  info: { bg: "#e8f0fe", fg: "#2563eb" },
  warning: { bg: "#fff4e5", fg: "#b45309" },
} as const;

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatDateTime(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Blantyre",
  }).format(date);
}

export function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Blantyre",
  }).format(date);
}

export function formatMoney(amount: number) {
  return `MWK ${new Intl.NumberFormat("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)}`;
}

/** SYSTEM_ADMIN -> "System Admin", BANK_TRANSFER -> "Bank Transfer". */
export function humanize(value?: string | null) {
  if (!value) return "";
  return value
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function joinUrl(base: string, path: string) {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

// ---------------------------------------------------------------
// Blocks. Each returns a <tr> for the main card. Values passed in
// are plain text and are escaped here unless named *Html.
// ---------------------------------------------------------------

const sectionTitle = (title: string) =>
  `<div style="font-size:13px;font-weight:700;color:${COLORS.navy};text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">${escapeHtml(title)}</div>`;

/** Large framed value, e.g. a reference or receipt number. */
export function highlightBlock(label: string, value: string, note?: string) {
  return `
          <tr>
            <td style="background:#ffffff;padding:8px 32px 8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.surface};border:1px dashed #9fb6d6;border-radius:10px;">
                <tr>
                  <td align="center" style="padding:20px 16px;">
                    <div style="font-size:12px;color:${COLORS.muted};letter-spacing:1.2px;text-transform:uppercase;">${escapeHtml(label)}</div>
                    <div style="font-size:26px;font-weight:700;color:${COLORS.blue};letter-spacing:1.5px;margin-top:6px;font-family:Consolas,'Courier New',monospace;word-break:break-all;">${escapeHtml(value)}</div>
                    ${note ? `<div style="font-size:12px;color:${COLORS.muted};margin-top:6px;">${escapeHtml(note)}</div>` : ""}
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;
}

/** Login details box. A null password means "use your existing password". */
export function credentialsBlock(username: string, password: string | null, note: string) {
  const row = (label: string, value: string, mono: boolean, first: boolean) => `
                <tr>
                  <td style="padding:12px 16px;font-size:13px;color:#9fb6d6;width:38%;${first ? "" : "border-top:1px solid #1d3557;"}">${label}</td>
                  <td style="padding:12px 16px;font-size:15px;color:#ffffff;font-weight:700;word-break:break-all;${mono ? "font-family:Consolas,'Courier New',monospace;letter-spacing:0.5px;" : ""}${first ? "" : "border-top:1px solid #1d3557;"}">${value}</td>
                </tr>`;
  return `
          <tr>
            <td style="background:#ffffff;padding:8px 32px 8px;">
              ${sectionTitle("Your login details")}
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.navy};border-radius:10px;border-collapse:separate;">${row("Username", escapeHtml(username), false, true)}${row(
                password ? "Temporary password" : "Password",
                password ? escapeHtml(password) : `<span style="font-family:inherit;font-weight:600;color:#cfe0f5;">Use your existing password</span>`,
                Boolean(password),
                false,
              )}
              </table>
              <div style="margin-top:10px;font-size:12px;line-height:18px;color:#b45309;background:#fff4e5;border-radius:8px;padding:10px 12px;">&#128274;&nbsp; ${escapeHtml(note)}</div>
            </td>
          </tr>`;
}

/** Two-column label/value table. Values are escaped. */
export function detailsBlock(title: string, rows: Array<[string, string | null | undefined]>) {
  const visible = rows.filter((row): row is [string, string] => Boolean(row[1]));
  const rowsHtml = visible
    .map(
      ([label, value], index) => `
                <tr>
                  <td style="padding:12px 16px;font-size:13px;color:${COLORS.muted};width:38%;${index ? `border-top:1px solid ${COLORS.line};` : ""}">${escapeHtml(label)}</td>
                  <td style="padding:12px 16px;font-size:14px;color:${COLORS.navy};font-weight:600;${index ? `border-top:1px solid ${COLORS.line};` : ""}">${escapeHtml(value)}</td>
                </tr>`,
    )
    .join("");
  return `
          <tr>
            <td style="background:#ffffff;padding:24px 32px 8px;">
              ${sectionTitle(title)}
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${COLORS.line};border-radius:10px;border-collapse:separate;">${rowsHtml}
              </table>
            </td>
          </tr>`;
}

/** Simple bulleted list, e.g. enrolled courses. */
export function listBlock(title: string, items: string[]) {
  if (items.length === 0) return "";
  const itemsHtml = items
    .map(
      (item, index) => `
                <tr>
                  <td style="padding:10px 16px;font-size:14px;color:${COLORS.navy};${index ? `border-top:1px solid ${COLORS.line};` : ""}">
                    <span style="color:${COLORS.blue};font-weight:700;">&#8226;</span>&nbsp;&nbsp;${escapeHtml(item)}
                  </td>
                </tr>`,
    )
    .join("");
  return `
          <tr>
            <td style="background:#ffffff;padding:24px 32px 8px;">
              ${sectionTitle(title)}
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${COLORS.line};border-radius:10px;border-collapse:separate;">${itemsHtml}
              </table>
            </td>
          </tr>`;
}

/** Free paragraph. Text is escaped. */
export function paragraphBlock(text: string) {
  return `
          <tr>
            <td style="background:#ffffff;padding:16px 32px 0;">
              <p style="margin:0;font-size:14px;line-height:22px;color:${COLORS.ink};">${escapeHtml(text)}</p>
            </td>
          </tr>`;
}

// ---------------------------------------------------------------
// Page
// ---------------------------------------------------------------

export type EmailLayoutOptions = {
  subject: string;
  preheader: string;
  badge: { label: string; tone: keyof typeof BADGE_TONES };
  heading: string;
  /** Trusted HTML: build it with escapeHtml() around any data. */
  introHtml: string;
  blocks: string[];
  cta?: { label: string; url: string };
  supportEmail: string;
  signOff: string;
  recipientEmail: string;
  footerReason: string;
};

export function renderEmailLayout(options: EmailLayoutOptions) {
  const support = escapeHtml(options.supportEmail);
  const tone = BADGE_TONES[options.badge.tone];
  const year = new Date().getFullYear();

  const cta = options.cta
    ? `
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="border-radius:8px;background:${COLORS.blue};">
                    <a href="${escapeHtml(options.cta.url)}" target="_blank" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeHtml(options.cta.label)}</a>
                  </td>
                </tr>
              </table>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="x-apple-disable-message-reformatting">
  <title>${escapeHtml(options.subject)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.surface};font-family:'Segoe UI',Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(options.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.surface};">
    <tr>
      <td align="center" style="padding:32px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
          <tr>
            <td style="background:${COLORS.navy};border-radius:14px 14px 0 0;padding:28px 32px;" align="center">
              <img src="cid:${LOGO_CID}" width="72" height="71" alt="PICC" style="display:block;margin:0 auto 14px;border:0;">
              <div style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:0.2px;">${SCHOOL}</div>
              <div style="font-size:12px;color:#9fb6d6;margin-top:4px;letter-spacing:1.4px;text-transform:uppercase;">${ORG}</div>
            </td>
          </tr>
          <tr>
            <td style="height:4px;line-height:4px;font-size:0;background:${COLORS.blue};">&nbsp;</td>
          </tr>
          <tr>
            <td style="background:#ffffff;padding:36px 32px 12px;">
              <div style="display:inline-block;background:${tone.bg};color:${tone.fg};font-size:12px;font-weight:700;padding:6px 12px;border-radius:999px;letter-spacing:0.4px;text-transform:uppercase;">${escapeHtml(options.badge.label)}</div>
              <h1 style="margin:18px 0 12px;font-size:24px;line-height:32px;color:${COLORS.navy};font-weight:700;">${escapeHtml(options.heading)}</h1>
              <p style="margin:0 0 16px;font-size:15px;line-height:24px;color:${COLORS.ink};">${options.introHtml}</p>
            </td>
          </tr>
${options.blocks.join("\n")}
          <tr>
            <td style="background:#ffffff;padding:24px 32px 32px;" align="center">${cta}
              <p style="margin:22px 0 0;font-size:13px;line-height:20px;color:${COLORS.muted};">
                Need help? Reply to this email or write to
                <a href="mailto:${support}" style="color:${COLORS.blue};text-decoration:none;">${support}</a>.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background:#ffffff;padding:0 32px 32px;border-radius:0 0 14px 14px;">
              <div style="border-top:1px solid ${COLORS.line};padding-top:20px;font-size:14px;line-height:22px;color:${COLORS.ink};">
                Warm regards,<br>
                <strong style="color:${COLORS.navy};">${escapeHtml(options.signOff)}</strong><br>
                ${SCHOOL}
              </div>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px 24px 0;font-size:12px;line-height:18px;color:${COLORS.faint};">
              &copy; ${year} ${ORG}. All rights reserved.<br>
              This message was sent to ${escapeHtml(options.recipientEmail)} ${escapeHtml(options.footerReason)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** Plain-text counterpart: lines joined, with a standard sign-off. */
export function renderText(lines: Array<string | null | undefined | false>, signOff: string, supportEmail: string) {
  return [
    `${SCHOOL} – ${ORG}`,
    "",
    ...lines.filter((line): line is string => typeof line === "string"),
    "",
    `Need help? Reply to this email or write to ${supportEmail}.`,
    "",
    "Warm regards,",
    signOff,
    SCHOOL,
  ].join("\n");
}
