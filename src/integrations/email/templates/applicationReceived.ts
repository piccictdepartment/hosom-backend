import { LOGO_CID } from "../mailer.js";

export type ApplicationReceivedData = {
  firstName: string;
  surname: string;
  reference: string;
  email: string;
  programmeName: string;
  intakeName: string;
  learningMode?: string | null;
  submittedAt: Date;
  siteUrl: string;
  supportEmail: string;
};

const SCHOOL = "Hope School of Ministry";
const ORG = "Pentecost International Christian Centre";

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Blantyre",
  }).format(date);
}

function formatLearningMode(mode?: string | null) {
  if (!mode) return null;
  return mode
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function renderApplicationReceivedEmail(data: ApplicationReceivedData) {
  const name = escapeHtml(`${data.firstName} ${data.surname}`.trim());
  const firstName = escapeHtml(data.firstName);
  const reference = escapeHtml(data.reference);
  const programme = escapeHtml(data.programmeName);
  const intake = escapeHtml(data.intakeName);
  // Avoid "January Intake intake" when the intake name already says so.
  const intakeSuffix = /\bintake$/i.test(data.intakeName.trim()) ? "" : " intake";
  const learningMode = formatLearningMode(data.learningMode);
  const submitted = formatDate(data.submittedAt);
  const siteUrl = data.siteUrl.replace(/\/+$/, "");
  const admissionsUrl = `${siteUrl}/admissions`;
  const support = escapeHtml(data.supportEmail);
  const year = new Date().getFullYear();

  const detailRows: Array<[string, string]> = [
    ["Applicant", name],
    ["Programme", programme],
    ["Intake", intake],
    ...(learningMode ? ([["Learning mode", escapeHtml(learningMode)]] as Array<[string, string]>) : []),
    ["Submitted", escapeHtml(submitted)],
    ["Status", "Submitted &middot; Awaiting review"],
  ];

  const rowsHtml = detailRows
    .map(
      ([label, value], index) => `
              <tr>
                <td style="padding:12px 16px;font-size:13px;color:#5b6b80;width:38%;${index ? "border-top:1px solid #e2e9f2;" : ""}">${label}</td>
                <td style="padding:12px 16px;font-size:14px;color:#061a38;font-weight:600;${index ? "border-top:1px solid #e2e9f2;" : ""}">${value}</td>
              </tr>`,
    )
    .join("");

  const steps = [
    ["Review", "The Admissions Secretariat will review your application and any supporting documents."],
    ["Selection", "Shortlisted applications are presented to the Head of Programmes for approval."],
    ["Decision", "We will email you the outcome of your application at this address."],
  ];

  const stepsHtml = steps
    .map(
      ([title, body], index) => `
              <tr>
                <td valign="top" style="padding:0 14px 16px 0;width:32px;">
                  <div style="width:28px;height:28px;line-height:28px;border-radius:14px;background:#e8f0fe;color:#2563eb;font-weight:700;font-size:13px;text-align:center;">${index + 1}</div>
                </td>
                <td valign="top" style="padding:0 0 16px 0;">
                  <div style="font-size:14px;font-weight:700;color:#061a38;margin:4px 0 2px;">${title}</div>
                  <div style="font-size:14px;line-height:21px;color:#425466;">${body}</div>
                </td>
              </tr>`,
    )
    .join("");

  const subject = `Application received – ${data.reference} | ${SCHOOL}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="x-apple-disable-message-reformatting">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f7fc;font-family:'Segoe UI',Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
    We have received your application to ${programme}. Your reference is ${reference}.
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f7fc;">
    <tr>
      <td align="center" style="padding:32px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">

          <!-- Header -->
          <tr>
            <td style="background:#061a38;border-radius:14px 14px 0 0;padding:28px 32px;" align="center">
              <img src="cid:${LOGO_CID}" width="72" height="71" alt="PICC" style="display:block;margin:0 auto 14px;border:0;">
              <div style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:0.2px;">${SCHOOL}</div>
              <div style="font-size:12px;color:#9fb6d6;margin-top:4px;letter-spacing:1.4px;text-transform:uppercase;">${ORG}</div>
            </td>
          </tr>
          <tr>
            <td style="height:4px;line-height:4px;font-size:0;background:#2563eb;">&nbsp;</td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="background:#ffffff;padding:36px 32px 12px;">
              <div style="display:inline-block;background:#e7f6ee;color:#15803d;font-size:12px;font-weight:700;padding:6px 12px;border-radius:999px;letter-spacing:0.4px;">&#10003;&nbsp; APPLICATION RECEIVED</div>
              <h1 style="margin:18px 0 12px;font-size:24px;line-height:32px;color:#061a38;font-weight:700;">Thank you for applying, ${firstName}.</h1>
              <p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#425466;">
                We are pleased to confirm that your application to the <strong style="color:#061a38;">${programme}</strong>
                programme for the <strong style="color:#061a38;">${intake}</strong>${intakeSuffix} has been received
                by the ${SCHOOL} admissions office.
              </p>
            </td>
          </tr>

          <!-- Reference -->
          <tr>
            <td style="background:#ffffff;padding:8px 32px 8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f7fc;border:1px dashed #9fb6d6;border-radius:10px;">
                <tr>
                  <td align="center" style="padding:20px 16px;">
                    <div style="font-size:12px;color:#5b6b80;letter-spacing:1.2px;text-transform:uppercase;">Your application reference</div>
                    <div style="font-size:26px;font-weight:700;color:#2563eb;letter-spacing:1.5px;margin-top:6px;font-family:Consolas,'Courier New',monospace;">${reference}</div>
                    <div style="font-size:12px;color:#5b6b80;margin-top:6px;">Please keep this reference safe and quote it in all correspondence.</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Details -->
          <tr>
            <td style="background:#ffffff;padding:24px 32px 8px;">
              <div style="font-size:13px;font-weight:700;color:#061a38;text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">Application summary</div>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e9f2;border-radius:10px;border-collapse:separate;">${rowsHtml}
              </table>
            </td>
          </tr>

          <!-- Next steps -->
          

          <!-- CTA -->
          <tr>
            <td style="background:#ffffff;padding:8px 32px 32px;" align="center">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="border-radius:8px;background:#2563eb;">
                    <a href="${admissionsUrl}" target="_blank" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">Visit the admissions page</a>
                  </td>
                </tr>
              </table>
              <p style="margin:22px 0 0;font-size:13px;line-height:20px;color:#5b6b80;">
                Questions about your application? Reply to this email or write to
                <a href="mailto:${support}" style="color:#2563eb;text-decoration:none;">${support}</a>.
              </p>
            </td>
          </tr>

          <!-- Sign-off -->
          <tr>
            <td style="background:#ffffff;padding:0 32px 32px;border-radius:0 0 14px 14px;">
              <div style="border-top:1px solid #e2e9f2;padding-top:20px;font-size:14px;line-height:22px;color:#425466;">
                Warm regards,<br>
                <strong style="color:#061a38;">Admissions Office</strong><br>
                ${SCHOOL}
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="padding:24px 24px 0;font-size:12px;line-height:18px;color:#8a9ab0;">
              &copy; ${year} ${ORG}. All rights reserved.<br>
              This message was sent to ${escapeHtml(data.email)} because an application was submitted with this address.
              If you did not apply, please let us know at ${support}.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `${SCHOOL} – ${ORG}`,
    "",
    `Dear ${data.firstName} ${data.surname},`,
    "",
    `Thank you for applying. We have received your application to the ${data.programmeName} programme for the ${data.intakeName}${intakeSuffix}.`,
    "",
    `Application reference: ${data.reference}`,
    "Please keep this reference safe and quote it in all correspondence.",
    "",
    "APPLICATION SUMMARY",
    `Programme: ${data.programmeName}`,
    `Intake: ${data.intakeName}`,
    ...(learningMode ? [`Learning mode: ${learningMode}`] : []),
    `Submitted: ${submitted}`,
    "Status: Submitted - awaiting review",
    "",
    "WHAT HAPPENS NEXT",
    ...steps.map(([title, body], index) => `${index + 1}. ${title}: ${body}`),
    "",
    `Admissions page: ${admissionsUrl}`,
    `Questions? Reply to this email or write to ${data.supportEmail}.`,
    "",
    "Warm regards,",
    "Admissions Office",
    SCHOOL,
  ].join("\n");

  return { subject, html, text };
}
