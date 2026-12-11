import {
  credentialsBlock,
  detailsBlock,
  escapeHtml,
  humanize,
  joinUrl,
  renderEmailLayout,
  renderText,
  SCHOOL,
} from "./layout.js";

export type AdmissionConfirmedData = {
  firstName: string;
  surname: string;
  email: string;
  reference: string;
  studentNumber: string | null;
  programmeName: string;
  intakeName: string;
  learningMode?: string | null;
  /** Null when the student already had an account and keeps their password. */
  temporaryPassword: string | null;
  siteUrl: string;
  supportEmail: string;
};

const SIGN_OFF = "Admissions Office";

export function renderAdmissionConfirmedEmail(data: AdmissionConfirmedData) {
  const subject = `Offer of admission – ${data.programmeName} | ${SCHOOL}`;
  const loginUrl = joinUrl(data.siteUrl, "/login");
  const passwordNote = data.temporaryPassword
    ? "For your security, change this temporary password after your first sign-in (Account > Change password). Never share it with anyone."
    : "Sign in with the password you already use for the HOSOM portal. Use “Forgot password” on the sign-in page if you no longer remember it.";

  const html = renderEmailLayout({
    subject,
    preheader: `Congratulations! You have been admitted to ${data.programmeName}. Your student portal login is inside.`,
    badge: { label: "✓ Admission confirmed", tone: "success" },
    heading: `Congratulations, ${data.firstName}!`,
    introHtml:
      `We are delighted to inform you that you have been admitted to the ` +
      `<strong style="color:#061a38;">${escapeHtml(data.programmeName)}</strong> programme at ${SCHOOL}. ` +
      `Your student account has been created so you can access the student portal.`,
    blocks: [
      credentialsBlock(data.email, data.temporaryPassword, passwordNote),
      detailsBlock("Admission details", [
        ["Student", `${data.firstName} ${data.surname}`],
        ["Student number", data.studentNumber],
        ["Programme", data.programmeName],
        ["Intake", data.intakeName],
        ["Learning mode", humanize(data.learningMode)],
        ["Application reference", data.reference],
      ]),
    ],
    cta: { label: "Sign in to the student portal", url: loginUrl },
    supportEmail: data.supportEmail,
    signOff: SIGN_OFF,
    recipientEmail: data.email,
    footerReason: "because you applied for admission to Hope School of Ministry.",
  });

  const text = renderText(
    [
      `Dear ${data.firstName} ${data.surname},`,
      "",
      `Congratulations! You have been admitted to the ${data.programmeName} programme at ${SCHOOL}.`,
      "Your student account has been created so you can access the student portal.",
      "",
      "YOUR LOGIN DETAILS",
      `Sign-in page: ${loginUrl}`,
      `Username: ${data.email}`,
      data.temporaryPassword
        ? `Temporary password: ${data.temporaryPassword}`
        : "Password: use your existing password",
      passwordNote,
      "",
      "ADMISSION DETAILS",
      data.studentNumber && `Student number: ${data.studentNumber}`,
      `Programme: ${data.programmeName}`,
      `Intake: ${data.intakeName}`,
      data.learningMode && `Learning mode: ${humanize(data.learningMode)}`,
      `Application reference: ${data.reference}`,
    ],
    SIGN_OFF,
    data.supportEmail,
  );

  return { subject, html, text };
}
