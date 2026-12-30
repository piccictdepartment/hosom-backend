import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";

import { sendEmailInBackground, supportEmail } from "./mailer.js";
import { renderAccountCreatedEmail } from "./templates/accountCreated.js";
import { renderEnrolmentConfirmedEmail } from "./templates/enrolmentConfirmed.js";
import { renderPasswordResetEmail } from "./templates/passwordReset.js";
import { renderPaymentReceivedEmail } from "./templates/paymentReceived.js";

/**
 * Fire-and-forget notification emails. Call these only after the database
 * transaction has committed. They never throw and never delay the response.
 */

/** Issue portal credentials to a user created by an administrator. */
export function notifyAccountCreated(input: {
  email: string;
  firstName: string;
  surname: string;
  role: string;
  password: string;
  studentNumber?: string | null;
}) {
  sendEmailInBackground("account-created", async () => ({
    to: input.email,
    ...renderAccountCreatedEmail({
      ...input,
      siteUrl: env.PUBLIC_SITE_URL,
      supportEmail: supportEmail(),
    }),
  }));
}

/** Send the one-time link for choosing a new password. */
export function notifyPasswordReset(input: {
  email: string;
  firstName: string;
  surname: string;
  token: string;
  expiresInMinutes: number;
}) {
  sendEmailInBackground("password-reset", async () => ({
    to: input.email,
    ...renderPasswordResetEmail({
      ...input,
      siteUrl: env.PUBLIC_SITE_URL,
      supportEmail: supportEmail(),
    }),
  }));
}

/** Confirm a student's enrolment for an academic period (and programme, when known). */
export function notifyEnrolment(input: { studentId: string; academicPeriodId: string; programId?: string | null }) {
  sendEmailInBackground("enrolment-confirmed", async () => {
    const [student, period, program, enrollments] = await Promise.all([
      prisma.student.findUnique({
        where: { id: input.studentId },
        select: { studentNumber: true, user: { select: { email: true, firstName: true, surname: true } } },
      }),
      prisma.academicPeriod.findUnique({ where: { id: input.academicPeriodId }, select: { name: true } }),
      input.programId
        ? prisma.program.findUnique({ where: { id: input.programId }, select: { name: true } })
        : Promise.resolve(null),
      prisma.enrollment.findMany({
        where: {
          studentId: input.studentId,
          academicPeriodId: input.academicPeriodId,
          status: "ACTIVE",
          ...(input.programId ? { course: { programId: input.programId } } : {}),
        },
        select: { course: { select: { code: true, title: true } } },
        orderBy: { course: { code: "asc" } },
      }),
    ]);
    if (!student || !period) return null;

    return {
      to: student.user.email,
      ...renderEnrolmentConfirmedEmail({
        firstName: student.user.firstName,
        surname: student.user.surname,
        email: student.user.email,
        studentNumber: student.studentNumber,
        programmeName: program?.name ?? null,
        academicPeriodName: period.name,
        courses: enrollments.map(({ course }) => `${course.code} – ${course.title}`),
        siteUrl: env.PUBLIC_SITE_URL,
        supportEmail: supportEmail(),
      }),
    };
  });
}

/** Send a payment receipt to the student who owns the fee account. */
export function notifyPaymentReceived(paymentId: string) {
  sendEmailInBackground("payment-received", async () => {
    const payment = await prisma.feePayment.findUnique({
      where: { id: paymentId },
      include: {
        receipt: true,
        studentFeeAccount: {
          include: {
            feeStructure: { include: { academicPeriod: { select: { name: true } } } },
            student: {
              select: { studentNumber: true, user: { select: { email: true, firstName: true, surname: true } } },
            },
          },
        },
      },
    });
    if (!payment || !payment.receipt) return null;

    const account = payment.studentFeeAccount;
    const { user } = account.student;
    return {
      to: user.email,
      ...renderPaymentReceivedEmail({
        firstName: user.firstName,
        surname: user.surname,
        email: user.email,
        studentNumber: account.student.studentNumber,
        receiptNumber: payment.receipt.receiptNumber,
        amount: Number(payment.amount),
        method: payment.method,
        paymentReference: payment.reference,
        paidAt: payment.paidAt,
        feeName: account.feeStructure.name,
        academicPeriodName: account.feeStructure.academicPeriod.name,
        amountDue: Number(account.amountDue),
        totalPaid: Number(account.amountPaid),
        balance: Number(account.balance),
        dueDate: account.feeStructure.dueDate,
        siteUrl: env.PUBLIC_SITE_URL,
        supportEmail: supportEmail(),
      }),
    };
  });
}
