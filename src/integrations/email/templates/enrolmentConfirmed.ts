import {
  detailsBlock,
  escapeHtml,
  joinUrl,
  listBlock,
  paragraphBlock,
  renderEmailLayout,
  renderText,
  SCHOOL,
} from "./layout.js";

export type EnrolmentConfirmedData = {
  firstName: string;
  surname: string;
  email: string;
  studentNumber: string | null;
  programmeName: string | null;
  academicPeriodName: string;
  courses: string[];
  siteUrl: string;
  supportEmail: string;
};

const SIGN_OFF = "Academic Secretariat";

export function renderEnrolmentConfirmedEmail(data: EnrolmentConfirmedData) {
  const scope = data.programmeName ?? "your courses";
  const subject = `Enrolment confirmed – ${data.academicPeriodName} | ${SCHOOL}`;
  const portalUrl = joinUrl(data.siteUrl, "/login");

  const introTarget = data.programmeName
    ? `the <strong style="color:#061a38;">${escapeHtml(data.programmeName)}</strong> programme`
    : "your courses";

  const html = renderEmailLayout({
    subject,
    preheader: `You are enrolled for ${data.academicPeriodName}. Your courses are listed inside.`,
    badge: { label: "✓ Enrolment confirmed", tone: "success" },
    heading: `You're enrolled, ${data.firstName}.`,
    introHtml:
      `Your enrolment in ${introTarget} for ` +
      `<strong style="color:#061a38;">${escapeHtml(data.academicPeriodName)}</strong> has been confirmed. ` +
      `Your courses and learning materials are now available on the student portal.`,
    blocks: [
      detailsBlock("Enrolment details", [
        ["Student", `${data.firstName} ${data.surname}`],
        ["Student number", data.studentNumber],
        ["Programme", data.programmeName],
        ["Academic period", data.academicPeriodName],
        ["Courses", data.courses.length ? String(data.courses.length) : null],
      ]),
      listBlock("Your courses", data.courses),
      data.courses.length === 0
        ? paragraphBlock("Your courses for this period will appear on the student portal once they are published.")
        : "",
      paragraphBlock("Any fees for this period are shown under Fees on the student portal."),
    ],
    cta: { label: "Open the student portal", url: portalUrl },
    supportEmail: data.supportEmail,
    signOff: SIGN_OFF,
    recipientEmail: data.email,
    footerReason: `because you are a registered student of ${SCHOOL}.`,
  });

  const text = renderText(
    [
      `Dear ${data.firstName} ${data.surname},`,
      "",
      `Your enrolment in ${scope} for ${data.academicPeriodName} has been confirmed.`,
      "",
      "ENROLMENT DETAILS",
      data.studentNumber && `Student number: ${data.studentNumber}`,
      data.programmeName && `Programme: ${data.programmeName}`,
      `Academic period: ${data.academicPeriodName}`,
      "",
      ...(data.courses.length
        ? ["YOUR COURSES", ...data.courses.map((course) => `- ${course}`)]
        : ["Your courses for this period will appear on the student portal once they are published."]),
      "",
      "Any fees for this period are shown under Fees on the student portal.",
      `Student portal: ${portalUrl}`,
    ],
    SIGN_OFF,
    data.supportEmail,
  );

  return { subject, html, text };
}
