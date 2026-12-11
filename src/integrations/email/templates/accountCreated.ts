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

export type AccountCreatedData = {
  firstName: string;
  surname: string;
  email: string;
  role: string;
  password: string;
  studentNumber?: string | null;
  siteUrl: string;
  supportEmail: string;
};

const SIGN_OFF = "ICT Support";

export function renderAccountCreatedEmail(data: AccountCreatedData) {
  const roleName = humanize(data.role);
  const subject = `Your HOSOM portal account is ready | ${SCHOOL}`;
  const loginUrl = joinUrl(data.siteUrl, "/login");
  const passwordNote =
    "This is a temporary password. Change it after your first sign-in (Account > Change password) and never share it with anyone.";

  const html = renderEmailLayout({
    subject,
    preheader: `An account has been created for you on the HOSOM portal. Your login details are inside.`,
    badge: { label: "New account", tone: "info" },
    heading: `Welcome, ${data.firstName}.`,
    introHtml:
      `An account has been created for you on the ${SCHOOL} portal with the ` +
      `<strong style="color:#061a38;">${escapeHtml(roleName)}</strong> role. ` +
      `Use the details below to sign in.`,
    blocks: [
      credentialsBlock(data.email, data.password, passwordNote),
      detailsBlock("Account details", [
        ["Name", `${data.firstName} ${data.surname}`],
        ["Role", roleName],
        ["Student number", data.studentNumber],
        ["Email", data.email],
      ]),
    ],
    cta: { label: "Sign in to the portal", url: loginUrl },
    supportEmail: data.supportEmail,
    signOff: SIGN_OFF,
    recipientEmail: data.email,
    footerReason: "because a system administrator created a portal account with this address. If you were not expecting it, please let us know.",
  });

  const text = renderText(
    [
      `Dear ${data.firstName} ${data.surname},`,
      "",
      `An account has been created for you on the ${SCHOOL} portal with the ${roleName} role.`,
      "",
      "YOUR LOGIN DETAILS",
      `Sign-in page: ${loginUrl}`,
      `Username: ${data.email}`,
      `Temporary password: ${data.password}`,
      passwordNote,
      data.studentNumber && "",
      data.studentNumber && `Student number: ${data.studentNumber}`,
    ],
    SIGN_OFF,
    data.supportEmail,
  );

  return { subject, html, text };
}
