import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";
import { hashPassword } from "../../core/security/password.js";
import { generateTemporaryPassword } from "../../core/security/temporaryPassword.js";
import type { ApplicationNotificationType } from "../../generated/prisma/client.js";

import { isEmailEnabled, sendEmail, supportEmail, type OutgoingEmail } from "./mailer.js";
import { renderAdmissionConfirmedEmail } from "./templates/admissionConfirmed.js";
import { renderApplicationReceivedEmail } from "./templates/applicationReceived.js";

/**
 * Application emails are tracked in `application_notifications`, so failures are
 * retried by the email job. Types without a template stay PENDING untouched.
 */
export const SUPPORTED_NOTIFICATION_TYPES: ApplicationNotificationType[] = [
  "APPLICATION_RECEIVED",
  "ADMISSION_CONFIRMED",
];

function loadNotification(notificationId: string) {
  return prisma.applicationNotification.findUnique({
    where: { id: notificationId },
    include: {
      application: {
        include: {
          intakeProgram: { include: { intake: true, program: true } },
          student: { include: { user: true } },
        },
      },
    },
  });
}

type LoadedNotification = NonNullable<Awaited<ReturnType<typeof loadNotification>>>;

/**
 * Builds the email. For an admission it issues the student's login: a fresh
 * temporary password is set at send time, but only while the account has never
 * been used, so retries never lock a student out of a password they chose.
 */
async function buildMessage(notification: LoadedNotification): Promise<OutgoingEmail | null> {
  const { application } = notification;
  const programmeName = application.intakeProgram.program.name;
  const intakeName = application.intakeProgram.intake.name;

  switch (notification.notificationType) {
    case "APPLICATION_RECEIVED":
      return {
        to: notification.recipientEmail,
        ...renderApplicationReceivedEmail({
          firstName: application.firstName,
          surname: application.surname,
          reference: application.reference,
          email: notification.recipientEmail,
          programmeName,
          intakeName,
          learningMode: application.learningMode,
          submittedAt: application.submittedAt,
          siteUrl: env.PUBLIC_SITE_URL,
          supportEmail: supportEmail(),
        }),
      };

    case "ADMISSION_CONFIRMED": {
      // Under the admit-then-enrol flow the portal account is created at enrolment,
      // so an admission email may go out before the student record exists.
      const student = application.student;
      if (!student) {
        return {
          to: notification.recipientEmail,
          ...renderAdmissionConfirmedEmail({
            firstName: application.firstName,
            surname: application.surname,
            email: notification.recipientEmail,
            reference: application.reference,
            studentNumber: null,
            programmeName,
            intakeName,
            learningMode: application.learningMode,
            temporaryPassword: null,
            hasAccount: false,
            siteUrl: env.PUBLIC_SITE_URL,
            supportEmail: supportEmail(),
          }),
        };
      }

      let temporaryPassword: string | null = null;
      if (student.user.loggedInAt === null) {
        temporaryPassword = generateTemporaryPassword();
        await prisma.user.update({
          where: { id: student.user.id },
          data: { passwordHash: await hashPassword(temporaryPassword) },
        });
      }

      return {
        to: student.user.email,
        ...renderAdmissionConfirmedEmail({
          firstName: application.firstName,
          surname: application.surname,
          email: student.user.email,
          reference: application.reference,
          studentNumber: student.studentNumber,
          programmeName,
          intakeName,
          learningMode: application.learningMode,
          temporaryPassword,
          hasAccount: true,
          siteUrl: env.PUBLIC_SITE_URL,
          supportEmail: supportEmail(),
        }),
      };
    }

    default:
      return null;
  }
}

/**
 * Sends one notification email and records the outcome.
 * Never throws: failures are stored on the notification for the retry job.
 */
export async function dispatchApplicationNotification(notificationId: string) {
  if (!isEmailEnabled()) return;

  try {
    const notification = await loadNotification(notificationId);
    if (!notification) return;
    if (!SUPPORTED_NOTIFICATION_TYPES.includes(notification.notificationType)) return;
    if (notification.status === "SENT" || notification.attempts >= env.EMAIL_MAX_ATTEMPTS) return;

    // Claim the notification so the retry job and an inline send never both deliver it.
    const claimed = await prisma.applicationNotification.updateMany({
      where: { id: notification.id, attempts: notification.attempts, status: { not: "SENT" } },
      data: { attempts: { increment: 1 } },
    });
    if (claimed.count === 0) return;

    try {
      const message = await buildMessage(notification);
      if (!message) return;
      await sendEmail(message);
      await prisma.applicationNotification.update({
        where: { id: notification.id },
        data: { status: "SENT", sentAt: new Date(), failureReason: null },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`[email] notification ${notification.id} (${notification.notificationType}) failed: ${reason}`);
      await prisma.applicationNotification.update({
        where: { id: notification.id },
        data: { status: "FAILED", failureReason: reason.slice(0, 2000) },
      });
    }
  } catch (error) {
    console.error(`[email] notification ${notificationId} could not be processed`, error);
  }
}

/** Send already-created notifications in the background, one after another. */
export function dispatchApplicationNotificationsInBackground(notificationIds: string[]) {
  if (!isEmailEnabled() || notificationIds.length === 0) return;
  void (async () => {
    for (const id of notificationIds) {
      await dispatchApplicationNotification(id);
    }
  })();
}

/** Queue an APPLICATION_RECEIVED email and try to send it right away without blocking the caller. */
export async function queueApplicationReceivedEmail(applicationId: string, recipientEmail: string) {
  const notification = await prisma.applicationNotification.create({
    data: {
      applicationId,
      recipientEmail,
      notificationType: "APPLICATION_RECEIVED",
      status: "PENDING",
    },
  });
  void dispatchApplicationNotification(notification.id);
  return notification;
}
