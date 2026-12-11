
import { randomBytes, randomUUID } from "node:crypto";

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
import { localStorageService } from "../../integrations/storage/localStorage.service.js";
import {
  dispatchApplicationNotificationsInBackground,
  queueApplicationReceivedEmail,
} from "../../integrations/email/applicationNotification.service.js";
import { notifyEnrolment } from "../../integrations/email/notifications.js";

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

    return admissionRepository.updateIntake(id, {
      status,
      ...(status === "PUBLISHED" ? { publishedAt: new Date() } : {}),
    });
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
      application.status === "ADMITTED" ||
      application.status === "APPROVED" ||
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

    return admissionRepository.updateSelectionBatch(batchId, {
      status: "SUBMITTED_FOR_APPROVAL",
      submittedAt: new Date(),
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

      return {
        batch: updatedBatch,
        approval,
      };
    });
  },

  // --------------------------------------------------
  // FINALISE ADMISSIONS
  // Secretariat finalises an approved selection batch.
  // Creates User and Student records for selected candidates.
  // --------------------------------------------------

  async finaliseAdmissions(batchId: string) {
    const batch = await this.getSelectionBatch(batchId);

    if (batch.status !== "APPROVED") {
      throw new AppError(
        400,
        "BATCH_NOT_APPROVED",
        "Only an approved selection batch can be finalised",
      );
    }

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

    const admissionNotificationIds: string[] = [];

    const result = await admissionRepository.transaction(async (tx) => {
      const admissions: Array<{
        applicationId: string;
        userId: string;
        studentId: string;
        studentNumber: string;
      }> = [];

      for (const selection of selected) {
        const application = await tx.application.findUnique({
          where: {
            id: selection.applicationId,
          },
          include: {
            intakeProgram: {
              include: {
                intake: true,
                program: true,
              },
            },
          },
        });

        if (!application) {
          throw new AppError(
            404,
            "APPLICATION_NOT_FOUND",
            `Application ${selection.applicationId} was not found`,
          );
        }

        // Check whether this application already has a Student record.
        let student = await tx.student.findUnique({
          where: {
            applicationId: application.id,
          },
        });

        let user;

        if (student) {
          user = await tx.user.findUnique({
            where: {
              id: student.userId,
            },
          });

          if (!user) {
            throw new AppError(
              500,
              "STUDENT_USER_NOT_FOUND",
              "An existing student record has no associated user account",
            );
          }
        } else {
          // Reuse an existing STUDENT account if one exists.
          user = await tx.user.findUnique({
            where: {
              email: application.email,
            },
          });

          if (user && user.role !== "STUDENT") {
            throw new AppError(
              409,
              "EMAIL_ALREADY_REGISTERED",
              "The applicant's email is already registered to a non-student account. Resolve the account conflict before finalising admission.",
            );
          }

          if (!user) {
            // The generated password is random and is not exposed in API responses.
            // A password-reset or account-activation workflow must deliver access.
            const temporaryPassword = randomBytes(32).toString("base64url");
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
          }

          const existingStudentForUser = await tx.student.findUnique({
            where: {
              userId: user.id,
            },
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
              user: {
                connect: {
                  id: user.id,
                },
              },
              application: {
                connect: {
                  id: application.id,
                },
              },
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
        }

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

        // Persist the notification; it is emailed (with login details) once the transaction commits.
        const admissionNotification = await tx.applicationNotification.create({
          data: {
            application: {
              connect: {
                id: application.id,
              },
            },
            recipientEmail: application.email,
            notificationType: "ADMISSION_CONFIRMED",
            status: "PENDING",
          },
        });
        admissionNotificationIds.push(admissionNotification.id);

        admissions.push({
          applicationId: application.id,
          userId: user.id,
          studentId: student.id,
          studentNumber: student.studentNumber ?? "",
        });
      }

      // Candidates marked NOT_SELECTED are rejected at finalisation.
      const notSelected = batch.selections.filter(
        (selection) => selection.decision === "NOT_SELECTED",
      );

      for (const selection of notSelected) {
        await tx.application.update({
          where: {
            id: selection.applicationId,
          },
          data: {
            status: "REJECTED",
          },
        });

        await tx.applicationActivity.create({
          data: {
            application: {
              connect: {
                id: selection.applicationId,
              },
            },
            action: "APPLICATION_NOT_SELECTED",
            newStatus: "REJECTED",
            notes: "Application was not selected in the approved admission batch",
          },
        });
      }

      await tx.admissionSelectionBatch.update({
        where: {
          id: batchId,
        },
        data: {
          status: "FINALIZED",
        },
      });

      return {
        batchId,
        admittedCount: admissions.length,
        admissions,
      };
    });

    dispatchApplicationNotificationsInBackground(admissionNotificationIds);

    return result;
  },

  // --------------------------------------------------
  // SECRETARIAT ENROLMENT
  // Enrols one or more admitted applications into the intake.
  // --------------------------------------------------

  async enrolApplications(applicationIds: string[], actorId: string) {
    const uniqueIds = [...new Set(applicationIds)];
    const enrolmentEmails: Array<{ studentId: string; academicPeriodId: string; programId: string }> = [];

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
              program: {
                select: {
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
        if (
          application.status !== "ADMITTED" &&
          application.status !== "READY_FOR_ENROLMENT"
        ) {
          throw new AppError(
            400,
            "APPLICATION_NOT_ELIGIBLE_FOR_ENROLMENT",
            `Application ${application.reference} cannot be enrolled because its status is ${application.status}`,
          );
        }

        if (!application.student) {
          throw new AppError(
            400,
            "STUDENT_RECORD_MISSING",
            `Application ${application.reference} has no student record. Finalise admissions first.`,
          );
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
                studentId: application.student.id,
                programId,
                academicPeriodId: targetPeriod.id,
              },
            },
            update: { status: "ACTIVE" },
            create: {
              studentId: application.student.id,
              programId,
              academicPeriodId: targetPeriod.id,
              status: "ACTIVE",
            },
          });

          await feeService.assignFeesForProgramEnrollment(tx, {
            studentId: application.student.id,
            programId,
            academicPeriodId: targetPeriod.id,
          });

          enrolmentEmails.push({
            studentId: application.student.id,
            academicPeriodId: targetPeriod.id,
            programId,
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
                studentId: application.student.id,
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
                  studentId: application.student!.id,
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
          studentId: application.student.id,
          studentNumber: application.student.studentNumber ?? "",
        });
      }

      return {
        enrolledCount: enrolled.length,
        applications: enrolled,
      };
    });

    for (const enrolment of enrolmentEmails) notifyEnrolment(enrolment);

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

    const stored = await localStorageService.saveFile(file, "admissions");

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
    const fullPath = await localStorageService.getReadableFilePath(doc.storageKey);
    return { document: doc, fullPath };
  },

  async deleteApplicationDocument(applicationId: string, documentId: string) {
    const doc = await admissionRepository.findApplicationDocument(applicationId, documentId);
    if (!doc) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Application document not found");
    }
    await admissionRepository.deleteApplicationDocument(doc.id);
    try {
      await localStorageService.deleteFile(doc.storageKey);
    } catch (error) {
      if (!(error instanceof AppError && error.code === "FILE_NOT_FOUND")) {
        throw error;
      }
    }
    return { deleted: true, documentId: doc.id };
  },
};
