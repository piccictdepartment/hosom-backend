
import { randomBytes, randomUUID } from "node:crypto";

import { env } from "../../config/env.js";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { feeService } from "../payments/fee.service.js";
import { hashPassword } from "../../core/security/password.js";

import type {
  ApplicationDocumentType,
  ApplicationStatus,
  AdmissionBatchStatus,
  AdmissionSelectionDecision,
  AdmissionApprovalDecision,
  IntakeStatus,
} from "../../generated/prisma/client.js";
import { storageService } from "../../integrations/storage/storage.service.js";
import {
  dispatchApplicationNotification,
  dispatchApplicationNotificationsInBackground,
  queueApplicationReceivedEmail,
} from "../../integrations/email/applicationNotification.service.js";
import { isEmailEnabled } from "../../integrations/email/mailer.js";
import { notifyAccountCreated, notifyEnrolment } from "../../integrations/email/notifications.js";
import { generateTemporaryPassword } from "../../core/security/temporaryPassword.js";
import { notifyLater } from "../notifications/notification.service.js";

import type {
  CreateIntakeInput,
  UpdateIntakeInput,
  ListIntakesQuery,
  SubmitApplicationInput,
  ListApplicationsQuery,
  ReviewApplicationInput,
  CreateSelectionBatchInput,
  UpdateSelectionInput,
  ListSelectionBatchesQuery,
  ApproveSelectionBatchInput,
} from "./admission.types.js";

import { admissionRepository } from "./admission.repository.js";

function makeReference(prefix: string) {
  return `${prefix}-${new Date().getFullYear()}-${randomUUID()
    .replace(/-/g, "")
    .slice(0, 8)
    .toUpperCase()}`;
}

function makeStudentNumber() {
  return `HOSOM-${new Date().getFullYear()}-${randomUUID()
    .replace(/-/g, "")
    .slice(0, 8)
    .toUpperCase()}`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character]!;
  });
}

export const admissionService = {
  // --------------------------------------------------
  // INTAKES
  // Administration manages intake setup.
  // --------------------------------------------------

  async createIntake(input: CreateIntakeInput, userId: string) {
    return admissionRepository.createIntake({
      name: input.name,
      code: input.code,
      description: input.description ?? null,
      applicationOpensAt: input.applicationOpensAt ?? null,
      applicationClosesAt: input.applicationClosesAt ?? null,
      status: "DRAFT",
      createdBy: {
        connect: { id: userId },
      },
      programs: {
        create: input.programIds.map((programId) => ({
          program: {
            connect: { id: programId },
          },
        })),
      },
    });
  },

  async listIntakes(query: ListIntakesQuery) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const options = {
      status: query.status as IntakeStatus | undefined,
      search: query.search,
      skip: (page - 1) * limit,
      take: limit,
    };

    const [data, total] = await Promise.all([
      admissionRepository.listIntakes(options),
      admissionRepository.countIntakes({
        status: options.status,
        search: options.search,
      }),
    ]);

    return {
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  },

  async getIntake(id: string) {
    const intake = await admissionRepository.findIntakeById(id);

    if (!intake) {
      throw new AppError(
        404,
        "INTAKE_NOT_FOUND",
        "Admission intake not found",
      );
    }

    return intake;
  },

  async updateIntake(id: string, input: UpdateIntakeInput) {
    await this.getIntake(id);

    return admissionRepository.updateIntake(id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      ...(input.applicationOpensAt !== undefined
        ? { applicationOpensAt: input.applicationOpensAt }
        : {}),
      ...(input.applicationClosesAt !== undefined
        ? { applicationClosesAt: input.applicationClosesAt }
        : {}),
      ...(input.programIds !== undefined
        ? {
            programs: {
              deleteMany: {},
              create: input.programIds.map((programId) => ({
                program: {
                  connect: { id: programId },
                },
              })),
            },
          }
        : {}),
    });
  },

  async updateIntakeStatus(id: string, status: IntakeStatus) {
    const intake = await this.getIntake(id);

    if (intake.status === "ARCHIVED") {
      throw new AppError(
        400,
        "INTAKE_ARCHIVED",
        "An archived intake cannot be changed",
      );
    }

    if (status === "PUBLISHED" && intake.programs.length === 0) {
      throw new AppError(
        400,
        "INTAKE_HAS_NO_PROGRAMMES",
        "Add at least one programme before publishing this intake",
      );
    }

    if (
      status === "PUBLISHED" &&
      intake.applicationOpensAt &&
      intake.applicationClosesAt &&
      intake.applicationClosesAt <= intake.applicationOpensAt
    ) {
      throw new AppError(
        400,
        "INVALID_APPLICATION_PERIOD",
        "The application closing date must be after the opening date",
      );
    }

    const updatedIntake = await admissionRepository.updateIntake(id, {
      status,
      ...(status === "PUBLISHED" ? { publishedAt: new Date() } : {}),
    });
    if (status !== intake.status && (status === "PUBLISHED" || status === "CLOSED")) {
      const note = {
        title: status === "PUBLISHED" ? "Intake open for applications" : "Intake closed",
        message: status === "PUBLISHED" ? `"${intake.name}" is now published and accepting applications.` : `"${intake.name}" is closed to new applications.`,
        entityType: "intake",
        entityId: id,
      };
      notifyLater({ roles: ["SECRETARIAT"] }, { ...note, href: "/portal/secretariat/applications" });
      notifyLater({ roles: ["HEAD_OF_PROGRAMS"] }, { ...note, href: "/portal/head-of-programs/intake-management" });
    }
    return updatedIntake;
  },

  async listPublicIntakes() {
    const now = new Date();

    return prisma.intake.findMany({
      where: {
        status: "PUBLISHED",
        AND: [
          {
            OR: [
              { applicationOpensAt: null },
              { applicationOpensAt: { lte: now } },
            ],
          },
          {
            OR: [
              { applicationClosesAt: null },
              { applicationClosesAt: { gte: now } },
            ],
          },
        ],
      },
      include: {
        programs: {
          where: {
            isOpen: true,
          },
          include: {
            program: true,
          },
        },
      },
      orderBy: {
        applicationClosesAt: "asc",
      },
    });
  },

  // --------------------------------------------------
  // APPLICATIONS
  // Candidates apply publicly.
  // Secretariat manages submitted applications.
  // --------------------------------------------------

  async submitApplication(input: SubmitApplicationInput) {
    const intakeProgram = await prisma.intakeProgram.findUnique({
      where: { id: input.intakeProgramId },
      include: {
        intake: true,
        program: true,
      },
    });

    if (
      !intakeProgram ||
      !intakeProgram.isOpen ||
      intakeProgram.intake.status !== "PUBLISHED"
    ) {
      throw new AppError(
        400,
        "INTAKE_UNAVAILABLE",
        "The selected admission intake or programme is not available",
      );
    }

    const now = new Date();
    const opensAt = intakeProgram.intake.applicationOpensAt;
    const closesAt = intakeProgram.intake.applicationClosesAt;

    if (
      (opensAt && now < opensAt) ||
      (closesAt && now > closesAt)
    ) {
      throw new AppError(
        400,
        "APPLICATION_PERIOD_CLOSED",
        "Applications are not currently being accepted for this intake",
      );
    }

    const email = input.email.trim().toLowerCase();

    const existing = await prisma.application.findFirst({
      where: {
        intakeProgramId: input.intakeProgramId,
        email,
      },
    });

    if (existing) {
      throw new AppError(
        409,
        "DUPLICATE_APPLICATION",
        "An application with this email already exists for this programme and intake",
      );
    }

    const application = await admissionRepository.createApplication({
      reference: makeReference("HOSOM"),
      intakeProgram: {
        connect: { id: input.intakeProgramId },
      },
      firstName: input.firstName,
      middleName: input.middleName ?? null,
      surname: input.surname,
      gender: input.gender ?? null,
      age: input.age ?? null,
      maritalStatus: input.maritalStatus ?? null,
      phone: input.phone,
      email,
      qualification: input.qualification ?? null,
      residentialAddress: input.residentialAddress ?? null,
      permanentAddress: input.permanentAddress ?? null,
      village: input.village ?? null,
      traditionalAuthority: input.traditionalAuthority ?? null,
      district: input.district ?? null,
      country: input.country ?? null,
      piccStatus: input.piccStatus ?? null,
      serviceGroup: input.serviceGroup ?? null,
      denomination: input.denomination ?? null,
      learningMode: input.learningMode ?? null,
      status: "SUBMITTED",
    });

    await admissionRepository.createApplicationActivity({
      applicationId: application.id,
      action: "APPLICATION_SUBMITTED",
      notes: "Candidate submitted an admission application",
    });

    notifyLater(
      { roles: ["SECRETARIAT"] },
      { title: "New application received", message: `${application.firstName} ${application.surname} submitted application ${application.reference}.`, entityType: "application", entityId: application.id, href: "/portal/secretariat/applications" },
    );

    // Confirmation email is sent in the background; a mail failure never fails the submission.
    try {
      await queueApplicationReceivedEmail(application.id, application.email);
    } catch (error) {
      console.error(`Could not queue confirmation email for application ${application.id}`, error);
    }

    return application;
  },

  async listApplications(query: ListApplicationsQuery) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const options = {
      intakeId: query.intakeId,
      intakeProgramId: query.intakeProgramId,
      status: query.status as ApplicationStatus | undefined,
      search: query.search,
      skip: (page - 1) * limit,
      take: limit,
    };

    const [applications, total] = await Promise.all([
      admissionRepository.listApplications(options),
      admissionRepository.countApplications({
        intakeId: options.intakeId,
        intakeProgramId: options.intakeProgramId,
        status: options.status,
        search: options.search,
      }),
    ]);

    return {
      data: applications,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  },

  async getApplication(id: string) {
    const application = await admissionRepository.findApplicationById(id);

    if (!application) {
      throw new AppError(
        404,
        "APPLICATION_NOT_FOUND",
        "Admission application not found",
      );
    }

    return application;
  },

  async reviewApplication(
    applicationId: string,
    reviewerId: string,
    input: ReviewApplicationInput,
  ) {
    const application = await this.getApplication(applicationId);

    if (
      application.status === "AWAITING_APPROVAL" ||
      application.status === "SELECTED" ||
      application.status === "ADMITTED" ||
      application.status === "APPROVED" ||
      application.status === "READY_FOR_ENROLMENT" ||
      application.status === "ENROLLED" ||
      application.status === "REJECTED" ||
      application.status === "WITHDRAWN"
    ) {
      throw new AppError(
        400,
        "APPLICATION_ALREADY_FINALISED",
        "This application can no longer be reviewed",
      );
    }

    const nextStatus: ApplicationStatus = input.decision;

    return admissionRepository.transaction(async (tx) => {
      const review = await tx.applicationReview.create({
        data: {
          application: {
            connect: { id: applicationId },
          },
          reviewer: {
            connect: { id: reviewerId },
          },
          decision: input.decision,
          comments: input.comments ?? null,
        },
      });

      const updated = await tx.application.update({
        where: { id: applicationId },
        data: {
          status: nextStatus,
        },
      });

      await tx.applicationActivity.create({
        data: {
          application: {
            connect: { id: applicationId },
          },
          actor: {
            connect: { id: reviewerId },
          },
          action: "APPLICATION_REVIEWED",
          previousStatus: application.status,
          newStatus: nextStatus,
          notes: `Application review decision: ${input.decision}. ${
            input.comments ?? ""
          }`,
        },
      });

      return {
        application: updated,
        review,
      };
    });
  },

  async trackApplication(reference: string, email: string) {
    const application = await prisma.application.findFirst({
      where: {
        reference,
        email: email.trim().toLowerCase(),
      },
      select: {
        reference: true,
        firstName: true,
        middleName: true,
        surname: true,
        status: true,
        submittedAt: true,
        updatedAt: true,
        intakeProgram: {
          select: {
            intake: {
              select: {
                name: true,
              },
            },
            program: {
              select: {
                name: true,
              },
            },
          },
        },
      },
    });

    if (!application) {
      throw new AppError(
        404,
        "APPLICATION_NOT_FOUND",
        "No application was found using those details",
      );
    }

    return application;
  },

  // --------------------------------------------------
  // SELECTION BATCHES
  // Secretariat prepares selection batches.
  // Head of Programs approves or returns them.
  // --------------------------------------------------

  async createSelectionBatch(
    input: CreateSelectionBatchInput,
    userId: string,
  ) {
    const intake = await this.getIntake(input.intakeId);

    if (intake.status === "ARCHIVED") {
      throw new AppError(
        400,
        "INTAKE_ARCHIVED",
        "A selection batch cannot be created for an archived intake",
      );
    }

    const uniqueApplicationIds = [...new Set(input.applicationIds)];

    if (uniqueApplicationIds.length !== input.applicationIds.length) {
      throw new AppError(
        400,
        "DUPLICATE_APPLICATION_SELECTION",
        "An application cannot be added to the same selection batch more than once",
      );
    }

    const applications =
      await admissionRepository.findApplicationsByIds(
        uniqueApplicationIds,
      );

    if (applications.length !== uniqueApplicationIds.length) {
      throw new AppError(
        400,
        "APPLICATION_NOT_FOUND",
        "One or more selected applications could not be found",
      );
    }

    const invalidApplication = applications.find(
      (application) =>
        application.intakeProgram.intakeId !== input.intakeId ||
        application.status !== "VERIFIED",
    );

    if (invalidApplication) {
      throw new AppError(
        400,
        "APPLICATION_NOT_ELIGIBLE",
        "Every application in a new selection batch must belong to the selected intake and have VERIFIED status",
      );
    }

    const existingSelections = await prisma.admissionSelection.findMany({
      where: {
        applicationId: { in: uniqueApplicationIds },
        batch: {
          status: {
            notIn: ["REJECTED", "RETURNED"],
          },
        },
      },
      include: {
        application: {
          select: { reference: true, firstName: true, surname: true },
        },
        batch: {
          select: { name: true, status: true },
        },
      },
    });

    if (existingSelections.length > 0) {
      const conflicts = existingSelections
        .map(
          (item) =>
            `${item.application.reference} (${item.application.firstName} ${item.application.surname} in "${item.batch.name}" [${item.batch.status}])`,
        )
        .join(", ");

      throw new AppError(
        409,
        "APPLICATION_ALREADY_IN_BATCH",
        `One or more applicants are already in an active or passed selection batch: ${conflicts}`,
      );
    }

    return admissionRepository.createSelectionBatch({
      name: input.name,
      intake: {
        connect: { id: input.intakeId },
      },
      createdBy: {
        connect: { id: userId },
      },
      status: "DRAFT",
      selections: {
        create: uniqueApplicationIds.map((applicationId) => ({
          application: {
            connect: { id: applicationId },
          },
          decision: "SELECTED",
        })),
      },
    });
  },

  async listSelectionBatches(query: ListSelectionBatchesQuery) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const options = {
      intakeId: query.intakeId,
      status: query.status as AdmissionBatchStatus | undefined,
      skip: (page - 1) * limit,
      take: limit,
    };

    const [data, total] = await Promise.all([
      admissionRepository.listSelectionBatches(options),
      admissionRepository.countSelectionBatches({
        intakeId: options.intakeId,
        status: options.status,
      }),
    ]);

    return {
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  },

  async getSelectionBatch(id: string) {
    const batch = await admissionRepository.findSelectionBatchById(id);

    if (!batch) {
      throw new AppError(
        404,
        "SELECTION_BATCH_NOT_FOUND",
        "Admission selection batch not found",
      );
    }

    return batch;
  },

  async updateSelection(
    batchId: string,
    selectionId: string,
    input: UpdateSelectionInput,
  ) {
    const batch = await this.getSelectionBatch(batchId);

    if (batch.status !== "DRAFT" && batch.status !== "RETURNED") {
      throw new AppError(
        400,
        "SELECTION_BATCH_LOCKED",
        "Only draft or returned selection batches can be edited",
      );
    }

    const selection = batch.selections.find(
      (item) => item.id === selectionId,
    );

    if (!selection) {
      throw new AppError(
        404,
        "SELECTION_NOT_FOUND",
        "The selection was not found in this batch",
      );
    }

    return admissionRepository.updateSelection(selectionId, {
      decision: input.decision as AdmissionSelectionDecision,
      remarks: input.remarks,
    });
  },

  async submitSelectionBatch(batchId: string) {
    const batch = await this.getSelectionBatch(batchId);

    if (batch.status !== "DRAFT" && batch.status !== "RETURNED") {
      throw new AppError(
        400,
        "INVALID_BATCH_STATUS",
        "This selection batch cannot be submitted",
      );
    }

    if (batch.selections.length === 0) {
      throw new AppError(
        400,
        "EMPTY_SELECTION_BATCH",
        "Add at least one application before submitting the selection batch",
      );
    }

    const invalidApplication = batch.selections.find(
      (selection) => selection.application.status !== "VERIFIED",
    );
    if (invalidApplication) {
      throw new AppError(
        400,
        "APPLICATION_NOT_ELIGIBLE",
        `Application ${invalidApplication.application.reference} is no longer qualified`,
      );
    }

    return admissionRepository.transaction(async (tx) => {
      const updatedBatch = await tx.admissionSelectionBatch.update({
        where: { id: batchId },
        data: {
          status: "SUBMITTED_FOR_APPROVAL",
          submittedAt: new Date(),
        },
      });

      notifyLater(
        { roles: ["HEAD_OF_PROGRAMS"] },
        { title: "Admissions awaiting approval", message: `Selection batch "${batch.name}" (${batch.selections.length} applicant${batch.selections.length === 1 ? "" : "s"}) was submitted for your approval.`, entityType: "admission-batch", entityId: batchId, href: "/portal/head-of-programs/admission-approvals" },
      );

      for (const selection of batch.selections) {
        await tx.application.update({
          where: { id: selection.applicationId },
          data: { status: "AWAITING_APPROVAL" },
        });
        await tx.applicationActivity.create({
          data: {
            application: { connect: { id: selection.applicationId } },
            action: "APPLICATION_SUBMITTED_FOR_APPROVAL",
            previousStatus: "VERIFIED",
            newStatus: "AWAITING_APPROVAL",
            notes: `Application included in selection batch "${batch.name}"`,
          },
        });
      }

      return updatedBatch;
    });
  },

  async approveSelectionBatch(
    batchId: string,
    approverId: string,
    input: ApproveSelectionBatchInput,
  ) {
    const batch = await this.getSelectionBatch(batchId);

    if (batch.status !== "SUBMITTED_FOR_APPROVAL") {
      throw new AppError(
        400,
        "BATCH_NOT_PENDING_APPROVAL",
        "This selection batch is not awaiting approval",
      );
    }

    const nextStatus: AdmissionBatchStatus =
      input.decision === "APPROVED"
        ? "APPROVED"
        : input.decision === "RETURNED"
          ? "RETURNED"
          : "REJECTED";

    return admissionRepository.transaction(async (tx) => {
      const approval = await tx.admissionApproval.create({
        data: {
          batch: {
            connect: { id: batchId },
          },
          approver: {
            connect: { id: approverId },
          },
          decision: input.decision as AdmissionApprovalDecision,
          comments: input.comments ?? null,
        },
      });

      const updatedBatch = await tx.admissionSelectionBatch.update({
        where: { id: batchId },
        data: {
          status: nextStatus,
        },
      });

      for (const selection of batch.selections) {
        const nextApplicationStatus: ApplicationStatus =
          input.decision === "REJECTED"
            ? "REJECTED"
            : input.decision === "APPROVED" &&
                selection.decision === "SELECTED"
              ? "APPROVED"
              : "VERIFIED";
        await tx.application.update({
          where: { id: selection.applicationId },
          data: { status: nextApplicationStatus },
        });
        await tx.applicationActivity.create({
          data: {
            application: { connect: { id: selection.applicationId } },
            actor: { connect: { id: approverId } },
            action: `SELECTION_BATCH_${input.decision}`,
            previousStatus: "AWAITING_APPROVAL",
            newStatus: nextApplicationStatus,
            notes: input.comments ?? `Selection batch ${input.decision.toLowerCase()}`,
          },
        });
      }

      const verb = input.decision === "APPROVED" ? "approved" : input.decision === "RETURNED" ? "returned for changes" : "rejected";
      notifyLater(
        { roles: ["SECRETARIAT"], users: [batch.createdById], except: [approverId] },
        {
          title: `Admissions ${verb}`,
          message: `Head of Programs ${verb} selection batch "${batch.name}".${input.comments ? ` Comment: ${input.comments}` : ""}${input.decision === "APPROVED" ? " You can now finalise admissions." : ""}`,
          entityType: "admission-batch",
          entityId: batchId,
          href: "/portal/secretariat/admissions",
        },
      );

      return {
        batch: updatedBatch,
        approval,
      };
    });
  },

  // --------------------------------------------------
  // FINALISE ADMISSIONS
  // Secretariat finalises an approved selection batch.
  // Confirms admission records and queues candidate notifications.
  // --------------------------------------------------

  async finaliseAdmissions(batchId: string) {
    const batch = await this.getSelectionBatch(batchId);
    const selected = batch.selections.filter(
      (selection) => selection.decision === "SELECTED",
    );

    if (selected.length === 0) {
      throw new AppError(
        400,
        "NO_SELECTED_CANDIDATES",
        "There are no selected candidates to admit",
      );
    }

    return this.admitApplications(
      batchId,
      selected.map((selection) => selection.applicationId),
    );
  },

  async admitApplications(batchId: string, applicationIds: string[]) {
    const batch = await this.getSelectionBatch(batchId);
    if (batch.status !== "APPROVED" && batch.status !== "FINALIZED") {
      throw new AppError(
        400,
        "BATCH_NOT_APPROVED",
        "Candidates can only be admitted after Head of Programs approval",
      );
    }

    const uniqueIds = [...new Set(applicationIds)];
    if (uniqueIds.length !== applicationIds.length) {
      throw new AppError(
        400,
        "DUPLICATE_APPLICATION_SELECTION",
        "An application can only be admitted once per request",
      );
    }

    const selectedIds = new Set(
      batch.selections
        .filter((selection) => selection.decision === "SELECTED")
        .map((selection) => selection.applicationId),
    );
    const invalidSelection = uniqueIds.find((id) => !selectedIds.has(id));
    if (invalidSelection) {
      throw new AppError(
        400,
        "APPLICATION_NOT_SELECTED",
        "Only candidates selected in this approved batch can be admitted",
      );
    }

    const admissionNotificationIds: string[] = [];

    const result = await admissionRepository.transaction(async (tx) => {
      const admissions: Array<{ applicationId: string }> = [];
      const applications = await tx.application.findMany({
        where: { id: { in: uniqueIds } },
      });
      if (applications.length !== uniqueIds.length) {
        const foundIds = new Set(applications.map((application) => application.id));
        const missingId = uniqueIds.find((id) => !foundIds.has(id));
        throw new AppError(
          404,
          "APPLICATION_NOT_FOUND",
          `Application ${missingId} was not found`,
        );
      }

      for (const application of applications) {
        const isReadyToAdmit =
          application.status === "APPROVED" ||
          application.status === "VERIFIED";
        const isAlreadyAdmitted = [
          "ADMITTED",
          "READY_FOR_ENROLMENT",
          "ENROLLED",
        ].includes(application.status);
        if (batch.status === "FINALIZED" && isReadyToAdmit) {
          throw new AppError(
            409,
            "BATCH_ALREADY_FINALIZED",
            `Application ${application.reference} cannot be admitted after the batch is finalized`,
          );
        }
        if (!isReadyToAdmit && !isAlreadyAdmitted) {
          throw new AppError(
            409,
            "APPLICATION_NOT_APPROVED",
            `Application ${application.reference} is not in an approvable status`,
          );
        }

        if (!isReadyToAdmit) continue;

        await tx.application.update({
          where: {
            id: application.id,
          },
          data: {
            status: "ADMITTED",
          },
        });

        await tx.applicationActivity.create({
          data: {
            application: {
              connect: {
                id: application.id,
              },
            },
            action: "APPLICATION_ADMITTED",
            previousStatus: application.status,
            newStatus: "ADMITTED",
            notes: "Candidate was admitted following selection batch approval",
          },
        });

        const existingNotification = await tx.applicationNotification.findFirst({
          where: {
            applicationId: application.id,
            notificationType: "ADMISSION_CONFIRMED",
          },
        });
        if (!existingNotification) {
          const admissionNotification = await tx.applicationNotification.create({
            data: {
              application: { connect: { id: application.id } },
              recipientEmail: application.email,
              notificationType: "ADMISSION_CONFIRMED",
              status: "PENDING",
            },
          });
          admissionNotificationIds.push(admissionNotification.id);
        }

        admissions.push({ applicationId: application.id });
      }

      const batchCandidates = await tx.application.findMany({
        where: {
          id: { in: [...selectedIds] },
        },
        select: { id: true, status: true },
      });
      const batchIsComplete =
        batchCandidates.length === selectedIds.size &&
        batchCandidates.every((application) =>
          ["ADMITTED", "READY_FOR_ENROLMENT", "ENROLLED"].includes(
            application.status,
          ),
        );

      if (batchIsComplete) {
        for (const selection of batch.selections.filter(
          (item) => item.decision === "NOT_SELECTED",
        )) {
          const application = await tx.application.findUnique({
            where: { id: selection.applicationId },
            select: { status: true },
          });
          if (!application || application.status === "REJECTED") continue;

          await tx.application.update({
            where: { id: selection.applicationId },
            data: { status: "REJECTED" },
          });
          await tx.applicationActivity.create({
            data: {
              application: { connect: { id: selection.applicationId } },
              action: "APPLICATION_NOT_SELECTED",
              previousStatus: application.status,
              newStatus: "REJECTED",
              notes: "Application was not selected in the approved admission batch",
            },
          });
        }

        await tx.admissionSelectionBatch.update({
          where: { id: batchId },
          data: { status: "FINALIZED" },
        });
      }

      return {
        batchId,
        admittedCount: admissions.length,
        admissions,
      };
    });

    // Emailed over SMTP once the transaction has committed; failures are retried by the email job.
    dispatchApplicationNotificationsInBackground(admissionNotificationIds);
    if (result.admittedCount) {
      const note = { title: "Applicants admitted", message: `${result.admittedCount} applicant${result.admittedCount === 1 ? " was" : "s were"} admitted from "${batch.name}".`, entityType: "admission-batch", entityId: batchId };
      notifyLater({ roles: ["SECRETARIAT"] }, { ...note, href: "/portal/secretariat/admissions" });
      notifyLater({ roles: ["HEAD_OF_PROGRAMS"] }, { ...note, href: "/portal/head-of-programs/admission-approvals" });
    }

    return result;
  },

  async sendAdmissionNotifications(batchId: string) {
    const batch = await this.getSelectionBatch(batchId);
    if (batch.status !== "APPROVED" && batch.status !== "FINALIZED") {
      throw new AppError(
        400,
        "BATCH_NOT_FINALIZED",
        "Admission notifications can only be sent for an approved batch",
      );
    }

    if (!isEmailEnabled()) {
      throw new AppError(
        503,
        "EMAIL_PROVIDER_NOT_CONFIGURED",
        "Configure SYSTEM_SMTP_HOST before sending admission notifications",
      );
    }

    const where = {
      notificationType: "ADMISSION_CONFIRMED" as const,
      application: {
        is: {
          status: { in: ["ADMITTED", "READY_FOR_ENROLMENT", "ENROLLED"] as ApplicationStatus[] },
          selections: { some: { batchId } },
        },
      },
    };

    const notifications = await prisma.applicationNotification.findMany({
      where: { ...where, status: { in: ["PENDING", "FAILED"] } },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });

    for (const notification of notifications) {
      await dispatchApplicationNotification(notification.id);
    }

    const outcomes = await prisma.applicationNotification.findMany({
      where: { id: { in: notifications.map((notification) => notification.id) } },
      select: {
        status: true,
        failureReason: true,
        application: { select: { reference: true } },
      },
    });
    const failures = outcomes
      .filter((outcome) => outcome.status !== "SENT")
      .map((outcome) => ({
        applicationReference: outcome.application.reference,
        reason: outcome.failureReason ?? "Email delivery failed",
      }));

    return {
      sentCount: outcomes.length - failures.length,
      failedCount: failures.length,
      failures,
    };
  },

  async forwardToEnrolment(batchId: string) {
    const batch = await this.getSelectionBatch(batchId);
    if (batch.status !== "APPROVED" && batch.status !== "FINALIZED") {
      throw new AppError(
        400,
        "BATCH_NOT_FINALIZED",
        "Only approved admissions can be forwarded to Enrolment",
      );
    }

    const selectedIds = batch.selections
      .filter((selection) => selection.decision === "SELECTED")
      .map((selection) => selection.applicationId);

    return admissionRepository.transaction(async (tx) => {
      const applications = await tx.application.findMany({
        where: { id: { in: selectedIds } },
        select: { id: true, reference: true, status: true },
      });
      const invalid = applications.find(
        (application) =>
          ![
            "APPROVED",
            "ADMITTED",
            "READY_FOR_ENROLMENT",
            "ENROLLED",
          ].includes(application.status),
      );
      if (invalid) {
        throw new AppError(
          409,
          "APPLICATION_NOT_READY_TO_FORWARD",
          `Application ${invalid.reference} is not ready to be forwarded`,
        );
      }

      const toForward = applications.filter(
        (application) => application.status === "ADMITTED",
      );
      for (const application of toForward) {
        await tx.application.update({
          where: { id: application.id },
          data: { status: "READY_FOR_ENROLMENT" },
        });
        await tx.applicationActivity.create({
          data: {
            application: { connect: { id: application.id } },
            action: "APPLICATION_FORWARDED_TO_ENROLMENT",
            previousStatus: "ADMITTED",
            newStatus: "READY_FOR_ENROLMENT",
            notes: "Confirmed admission forwarded to Secretariat Enrolment",
          },
        });
      }
      if (toForward.length) {
        notifyLater(
          { roles: ["SECRETARIAT"] },
          { title: "Ready for enrolment", message: `${toForward.length} admitted applicant${toForward.length === 1 ? " is" : "s are"} ready to be enrolled from "${batch.name}".`, entityType: "admission-batch", entityId: batchId, href: "/portal/secretariat/enrolment" },
        );
      }
      return { forwardedCount: toForward.length };
    });
  },

  // --------------------------------------------------
  // SECRETARIAT ENROLMENT
  // Creates student records and enrols forwarded applications.
  // --------------------------------------------------

  async enrolApplications(applicationIds: string[], actorId: string) {
    const uniqueIds = [...new Set(applicationIds)];
    const enrolmentEmails: Array<{ studentId: string; academicPeriodId: string; programId: string }> = [];
    const newAccounts: Array<{ userId: string; password: string }> = [];

    const result = await admissionRepository.transaction(async (tx) => {
      const applications = await tx.application.findMany({
        where: {
          id: {
            in: uniqueIds,
          },
        },
        include: {
          student: true,
          intakeProgram: {
            include: {
              intake: {
                select: {
                  name: true,
                },
              },
              program: {
                select: {
                  name: true,
                  referenceProgramId: true,
                },
              },
            },
          },
        },
      });

      const targetPeriod =
        (await tx.academicPeriod.findFirst({
          where: { isCurrent: true },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        })) ??
        (await tx.academicPeriod.findFirst({
          orderBy: { createdAt: "desc" },
          select: { id: true },
        }));

      if (applications.length !== uniqueIds.length) {
        const foundIds = new Set(applications.map((item) => item.id));
        const missingId = uniqueIds.find((id) => !foundIds.has(id));
        throw new AppError(
          404,
          "APPLICATION_NOT_FOUND",
          `Application ${missingId} was not found`,
        );
      }

      const enrolled: Array<{
        applicationId: string;
        studentId: string;
        studentNumber: string;
      }> = [];

      for (const application of applications) {
        if (application.status !== "READY_FOR_ENROLMENT") {
          throw new AppError(
            400,
            "APPLICATION_NOT_ELIGIBLE_FOR_ENROLMENT",
            `Application ${application.reference} cannot be enrolled because its status is ${application.status}`,
          );
        }

        let student = application.student;
        if (!student) {
          let user = await tx.user.findUnique({
            where: { email: application.email },
          });
          if (user && user.role !== "STUDENT") {
            throw new AppError(
              409,
              "EMAIL_ALREADY_REGISTERED",
              "The applicant's email is already registered to a non-student account. Resolve the account conflict before enrolment.",
            );
          }
          if (!user) {
            // Emailed to the student (with their student number) once the transaction commits.
            const temporaryPassword = generateTemporaryPassword();
            const passwordHash = await hashPassword(temporaryPassword);
            user = await tx.user.create({
              data: {
                email: application.email,
                passwordHash,
                firstName: application.firstName,
                middleName: application.middleName,
                surname: application.surname,
                phone: application.phone,
                role: "STUDENT",
                isActive: true,
              },
            });
            newAccounts.push({ userId: user.id, password: temporaryPassword });
          }

          const existingStudentForUser = await tx.student.findUnique({
            where: { userId: user.id },
          });
          if (existingStudentForUser) {
            throw new AppError(
              409,
              "USER_ALREADY_LINKED_TO_STUDENT",
              "This user account is already linked to another student record",
            );
          }

          student = await tx.student.create({
            data: {
              user: { connect: { id: user.id } },
              application: { connect: { id: application.id } },
              studentNumber: makeStudentNumber(),
              gender: application.gender,
              address: application.residentialAddress,
              district: application.district,
              program: application.intakeProgram.program.name,
              intake: application.intakeProgram.intake.name,
              modeOfLearning: application.learningMode,
              status: "ACTIVE",
            },
          });
        } else if (!student.studentNumber) {
          student = await tx.student.update({
            where: { id: student.id },
            data: { studentNumber: makeStudentNumber() },
          });
        }

        await tx.application.update({
          where: {
            id: application.id,
          },
          data: {
            status: "ENROLLED",
          },
        });

        const programId = application.intakeProgram?.program?.referenceProgramId;
        if (targetPeriod && programId) {
          const programEnrollment = await tx.programEnrollment.upsert({
            where: {
              studentId_programId_academicPeriodId: {
                studentId: student.id,
                programId,
                academicPeriodId: targetPeriod.id,
              },
            },
            update: { status: "ACTIVE" },
            create: {
              studentId: student.id,
              programId,
              academicPeriodId: targetPeriod.id,
              status: "ACTIVE",
            },
          });

          await feeService.assignFeesForProgramEnrollment(tx, {
            studentId: student.id,
            programId,
            academicPeriodId: targetPeriod.id,
          });

          enrolmentEmails.push({
            studentId: student.id,
            programId,
            academicPeriodId: targetPeriod.id,
          });

          const periodCourses = await tx.course.findMany({
            where: {
              programId,
              academicPeriodId: targetPeriod.id,
              status: "ACTIVE",
            },
            select: { id: true },
          });

          if (periodCourses.length > 0) {
            const existingEnrollments = await tx.enrollment.findMany({
              where: {
                studentId: student.id,
                academicPeriodId: targetPeriod.id,
                courseId: { in: periodCourses.map((c) => c.id) },
              },
              select: { courseId: true },
            });
            const existingCourseIds = new Set(
              existingEnrollments.map((e) => e.courseId),
            );
            const toCreate = periodCourses.filter(
              (c) => !existingCourseIds.has(c.id),
            );

            if (toCreate.length > 0) {
              await tx.enrollment.createMany({
                data: toCreate.map((c) => ({
                  studentId: student.id,
                  courseId: c.id,
                  academicPeriodId: targetPeriod.id,
                  programEnrollmentId: programEnrollment.id,
                })),
              });
            }
          }
        }

        await tx.applicationActivity.create({
          data: {
            application: {
              connect: {
                id: application.id,
              },
            },
            actor: {
              connect: {
                id: actorId,
              },
            },
            action: "APPLICATION_ENROLLED",
            previousStatus: application.status,
            newStatus: "ENROLLED",
            notes: "Student enrolled by Secretariat",
          },
        });

        enrolled.push({
          applicationId: application.id,
          studentId: student.id,
          studentNumber: student.studentNumber ?? "",
        });
      }

      return {
        enrolledCount: enrolled.length,
        applications: enrolled,
      };
    });

    if (newAccounts.length > 0) {
      const students = await prisma.student.findMany({
        where: { userId: { in: newAccounts.map((account) => account.userId) } },
        select: {
          userId: true,
          studentNumber: true,
          user: { select: { email: true, firstName: true, surname: true } },
        },
      });
      for (const student of students) {
        const account = newAccounts.find((item) => item.userId === student.userId);
        if (!account) continue;
        notifyAccountCreated({
          email: student.user.email,
          firstName: student.user.firstName,
          surname: student.user.surname,
          role: "STUDENT",
          password: account.password,
          studentNumber: student.studentNumber,
        });
      }
    }
    for (const enrolment of enrolmentEmails) notifyEnrolment(enrolment);

    if (result.enrolledCount) {
      const studentUsers = await prisma.student.findMany({ where: { id: { in: result.applications.map((row) => row.studentId) } }, select: { userId: true } });
      notifyLater(
        { users: studentUsers.map((row) => row.userId) },
        { title: "Welcome to HOSOM", message: "You have been enrolled as a student. Your courses, timetable and fees are now available in your portal.", entityType: "student", href: "/portal/student/overview" },
      );
      const note = { title: "New students enrolled", message: `${result.enrolledCount} new student${result.enrolledCount === 1 ? " was" : "s were"} enrolled by the Secretariat.`, entityType: "student" };
      notifyLater({ roles: ["FINANCE"], except: [actorId] }, { ...note, message: `${note.message} Check their fee accounts.`, href: "/portal/finance/fee-accounts" });
      notifyLater({ roles: ["HEAD_OF_PROGRAMS"], except: [actorId] }, { ...note, href: "/portal/head-of-programs/enrolment-monitoring" });
    }

    return result;
  },

  async uploadApplicationDocument(
    applicationId: string,
    input: {
      documentType: ApplicationDocumentType;
      reference: string;
      email: string;
    },
    file: Express.Multer.File,
  ) {
    const application = await prisma.application.findUnique({
      where: { id: applicationId },
    });

    if (!application) {
      throw new AppError(404, "APPLICATION_NOT_FOUND", "Application not found");
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    if (
      application.reference !== input.reference.trim().toUpperCase() ||
      application.email !== normalizedEmail
    ) {
      throw new AppError(
        403,
        "APPLICATION_VERIFICATION_FAILED",
        "Application reference and email do not match",
      );
    }

    const stored = await storageService.saveFile(file, "admissions");

    const document = await admissionRepository.createApplicationDocument({
      application: { connect: { id: application.id } },
      documentType: input.documentType,
      originalName: stored.fileName,
      storageKey: stored.storageKey,
      mimeType: stored.mimeType,
      fileSize: stored.fileSize,
    });

    await admissionRepository.createApplicationActivity({
      applicationId: application.id,
      action: "DOCUMENT_UPLOADED",
      notes: `Uploaded ${input.documentType} (${stored.fileName})`,
    });

    return {
      ...document,
      downloadUrl: `/api/admissions/applications/${application.id}/documents/${document.id}/download`,
    };
  },

  async listApplicationDocuments(applicationId: string) {
    const application = await prisma.application.findUnique({
      where: { id: applicationId },
      select: { id: true },
    });
    if (!application) {
      throw new AppError(404, "APPLICATION_NOT_FOUND", "Application not found");
    }
    const documents = await admissionRepository.listApplicationDocuments(applicationId);
    return documents.map((doc) => ({
      ...doc,
      downloadUrl: `/api/admissions/applications/${applicationId}/documents/${doc.id}/download`,
    }));
  },

  async getApplicationDocumentFile(applicationId: string, documentId: string) {
    const doc = await admissionRepository.findApplicationDocument(applicationId, documentId);
    if (!doc) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Application document not found");
    }
    const stored = await storageService.open(doc.storageKey);
    return { document: doc, stored };
  },

  async deleteApplicationDocument(applicationId: string, documentId: string) {
    const doc = await admissionRepository.findApplicationDocument(applicationId, documentId);
    if (!doc) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Application document not found");
    }
    await admissionRepository.deleteApplicationDocument(doc.id);
    try {
      await storageService.deleteFile(doc.storageKey);
    } catch (error) {
      if (!(error instanceof AppError && error.code === "FILE_NOT_FOUND")) {
        throw error;
      }
    }
    return { deleted: true, documentId: doc.id };
  },
};
