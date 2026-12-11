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
  /** False when no portal account exists yet: login details follow at enrolment. */
  hasAccount: boolean;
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
    preheader: data.hasAccount
      ? `Congratulations! You have been admitted to ${data.programmeName}. Your student portal login is inside.`
      : `Congratulations! You have been admitted to ${data.programmeName}.`,
    badge: { label: "✓ Admission confirmed", tone: "success" },
    heading: `Congratulations, ${data.firstName}!`,
    introHtml:
      `We are delighted to inform you that you have been admitted to the ` +
      `<strong style="color:#061a38;">${escapeHtml(data.programmeName)}</strong> programme at ${SCHOOL}. ` +
      (data.hasAccount
        ? `Your student account has been created so you can access the student portal.`
        : `The Secretariat will complete your enrolment next. Your student portal login details will be emailed to you once you are enrolled.`),
    blocks: [
      ...(data.hasAccount ? [credentialsBlock(data.email, data.temporaryPassword, passwordNote)] : []),
      detailsBlock("Admission details", [
        ["Student", `${data.firstName} ${data.surname}`],
        ["Student number", data.studentNumber],
        ["Programme", data.programmeName],
        ["Intake", data.intakeName],
        ["Learning mode", humanize(data.learningMode)],
        ["Application reference", data.reference],
      ]),
    ],
    cta: data.hasAccount
      ? { label: "Sign in to the student portal", url: loginUrl }
      : { label: "Visit our website", url: data.siteUrl },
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
      ...(data.hasAccount
        ? [
            "Your student account has been created so you can access the student portal.",
            "",
            "YOUR LOGIN DETAILS",
            `Sign-in page: ${loginUrl}`,
            `Username: ${data.email}`,
            data.temporaryPassword
              ? `Temporary password: ${data.temporaryPassword}`
              : "Password: use your existing password",
            passwordNote,
          ]
        : [
            "The Secretariat will complete your enrolment next. Your student portal login details will be emailed to you once you are enrolled.",
          ]),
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
