import {
  detailsBlock,
  escapeHtml,
  formatDate,
  formatDateTime,
  formatMoney,
  highlightBlock,
  humanize,
  joinUrl,
  renderEmailLayout,
  renderText,
  SCHOOL,
} from "./layout.js";

export type PaymentReceivedData = {
  firstName: string;
  surname: string;
  email: string;
  studentNumber: string | null;
  receiptNumber: string;
  amount: number;
  method: string;
  paymentReference: string | null;
  paidAt: Date;
  feeName: string;
  academicPeriodName: string;
  amountDue: number;
  totalPaid: number;
  balance: number;
  dueDate: Date | null;
  siteUrl: string;
  supportEmail: string;
};

const SIGN_OFF = "Finance Office";

export function renderPaymentReceivedEmail(data: PaymentReceivedData) {
  const fullyPaid = data.balance <= 0;
  const amount = formatMoney(data.amount);
  const subject = `Payment received – ${amount} (Receipt ${data.receiptNumber}) | ${SCHOOL}`;
  const portalUrl = joinUrl(data.siteUrl, "/login");

  const balanceLine = fullyPaid
    ? `Your <strong style="color:#061a38;">${escapeHtml(data.feeName)}</strong> account is now <strong style="color:#15803d;">fully paid</strong>. Thank you.`
    : `Your outstanding balance on <strong style="color:#061a38;">${escapeHtml(data.feeName)}</strong> is now <strong style="color:#061a38;">${escapeHtml(formatMoney(data.balance))}</strong>` +
      (data.dueDate ? `, due by ${escapeHtml(formatDate(data.dueDate))}.` : ".");

  const html = renderEmailLayout({
    subject,
    preheader: `We have received your payment of ${amount}. Receipt ${data.receiptNumber}.`,
    badge: { label: fullyPaid ? "✓ Fully paid" : "✓ Payment received", tone: "success" },
    heading: `Thank you, ${data.firstName}. Payment received.`,
    introHtml:
      `We confirm receipt of your payment of <strong style="color:#061a38;">${escapeHtml(amount)}</strong>. ${balanceLine}`,
    blocks: [
      highlightBlock("Receipt number", data.receiptNumber, "Keep this receipt number as proof of payment."),
      detailsBlock("Payment details", [
        ["Student", `${data.firstName} ${data.surname}`],
        ["Student number", data.studentNumber],
        ["Amount paid", amount],
        ["Payment method", humanize(data.method)],
        ["Transaction reference", data.paymentReference],
        ["Payment date", formatDateTime(data.paidAt)],
      ]),
      detailsBlock("Account summary", [
        ["Fee", data.feeName],
        ["Academic period", data.academicPeriodName],
        ["Total due", formatMoney(data.amountDue)],
        ["Total paid", formatMoney(data.totalPaid)],
        ["Balance", fullyPaid ? "MWK 0.00 – Fully paid" : formatMoney(data.balance)],
        ["Due date", !fullyPaid && data.dueDate ? formatDate(data.dueDate) : null],
      ]),
    ],
    cta: { label: "View my fees on the portal", url: portalUrl },
    supportEmail: data.supportEmail,
    signOff: SIGN_OFF,
    recipientEmail: data.email,
    footerReason: "because a payment was recorded on your student fee account.",
  });

  const text = renderText(
    [
      `Dear ${data.firstName} ${data.surname},`,
      "",
      `We confirm receipt of your payment of ${amount}.`,
      "",
      `Receipt number: ${data.receiptNumber}`,
      "",
      "PAYMENT DETAILS",
      data.studentNumber && `Student number: ${data.studentNumber}`,
      `Amount paid: ${amount}`,
      `Payment method: ${humanize(data.method)}`,
      data.paymentReference && `Transaction reference: ${data.paymentReference}`,
      `Payment date: ${formatDateTime(data.paidAt)}`,
      "",
      "ACCOUNT SUMMARY",
      `Fee: ${data.feeName} (${data.academicPeriodName})`,
      `Total due: ${formatMoney(data.amountDue)}`,
      `Total paid: ${formatMoney(data.totalPaid)}`,
      `Balance: ${fullyPaid ? "MWK 0.00 - fully paid" : formatMoney(data.balance)}`,
      !fullyPaid && data.dueDate && `Due date: ${formatDate(data.dueDate)}`,
      "",
      `Student portal: ${portalUrl}`,
    ],
    SIGN_OFF,
    data.supportEmail,
  );

  return { subject, html, text };
}
