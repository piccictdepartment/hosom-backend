import { detailsBlock, joinUrl, paragraphBlock, renderEmailLayout, renderText, SCHOOL } from "./layout.js";

export type PasswordResetData = {
  firstName: string;
  surname: string;
  email: string;
  token: string;
  expiresInMinutes: number;
  siteUrl: string;
  supportEmail: string;
};

const SIGN_OFF = "ICT Support";

/** The token goes after "#" so browsers never send it to a server or log it. */
export function passwordResetUrl(siteUrl: string, token: string) {
  return `${joinUrl(siteUrl, "/login")}#reset=${encodeURIComponent(token)}`;
}

export function renderPasswordResetEmail(data: PasswordResetData) {
  const subject = `Reset your HOSOM portal password | ${SCHOOL}`;
  const url = passwordResetUrl(data.siteUrl, data.token);
  const validity = `This link works once and expires in ${data.expiresInMinutes} minutes.`;
  const ignore = "If you did not ask for this, ignore this email. Your password stays the same.";

  const html = renderEmailLayout({
    subject,
    preheader: `Choose a new password. ${validity}`,
    badge: { label: "Password reset", tone: "warning" },
    heading: "Reset your password",
    introHtml: `We received a request to reset the password for your ${SCHOOL} portal account. Use the button below to choose a new one.`,
    blocks: [
      detailsBlock("Account", [
        ["Name", `${data.firstName} ${data.surname}`],
        ["Email", data.email],
      ]),
      paragraphBlock(validity),
      paragraphBlock(ignore),
    ],
    cta: { label: "Choose a new password", url },
    supportEmail: data.supportEmail,
    signOff: SIGN_OFF,
    recipientEmail: data.email,
    footerReason: "because a password reset was requested for this address.",
  });

  const text = renderText(
    [
      `Dear ${data.firstName} ${data.surname},`,
      "",
      `We received a request to reset the password for your ${SCHOOL} portal account.`,
      "",
      `Choose a new password: ${url}`,
      validity,
      "",
      ignore,
    ],
    SIGN_OFF,
    data.supportEmail,
  );

  return { subject, html, text };
}
