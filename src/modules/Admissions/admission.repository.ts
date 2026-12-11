
import { prisma } from "../../config/database.js";

import type {
  Prisma,
  ApplicationStatus,
  IntakeStatus,
  AdmissionBatchStatus,
  AdmissionSelectionDecision,
  ApplicationReviewDecision,
  AdmissionApprovalDecision,
} from "../../generated/prisma/client.js";

export const admissionRepository = {
  // --------------------------------------------------
  // INTAKES
  // --------------------------------------------------

  createIntake(data: Prisma.IntakeCreateInput) {
    return prisma.intake.create({
      data,
      include: {
        programs: {
          include: {
            program: true,
          },
        },
      },
    });
  },

  findIntakeById(id: string) {
    return prisma.intake.findUnique({
      where: { id },
      include: {
        programs: {
          include: {
            program: true,
          },
        },
      },
    });
  },

  listIntakes(options: {
    status?: IntakeStatus;
    search?: string;
    skip?: number;
    take?: number;
  }) {
    const { status, search, skip = 0, take = 20 } = options;

    return prisma.intake.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search } },
                { code: { contains: search } },
              ],
            }
          : {}),
      },
      include: {
        programs: {
          include: {
            program: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      skip,
      take,
    });
  },

  countIntakes(options: {
    status?: IntakeStatus;
    search?: string;
  }) {
    const { status, search } = options;

    return prisma.intake.count({
      where: {
        ...(status ? { status } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search } },
                { code: { contains: search } },
              ],
            }
          : {}),
      },
    });
  },

  updateIntake(id: string, data: Prisma.IntakeUpdateInput) {
    return prisma.intake.update({
      where: { id },
      data,
      include: {
        programs: {
          include: {
            program: true,
          },
        },
      },
    });
  },

  // --------------------------------------------------
  // APPLICATIONS
  // --------------------------------------------------

  createApplication(data: Prisma.ApplicationCreateInput) {
    return prisma.application.create({
      data,
      include: {
        intakeProgram: {
          include: {
            intake: true,
            program: true,
          },
        },
        documents: true,
        student: {
          select: {
            id: true,
            studentNumber: true,
            status: true,
          },
        },
      },
    });
  },

  findApplicationById(id: string) {
    return prisma.application.findUnique({
      where: { id },
      include: {
        intakeProgram: {
          include: {
            intake: true,
            program: true,
          },
        },
        documents: true,
        reviews: {
          include: {
            reviewer: {
              select: {
                id: true,
                firstName: true,
                surname: true,
                email: true,
              },
            },
          },
          orderBy: {
            reviewedAt: "desc",
          },
        },
        activities: {
          orderBy: {
            createdAt: "desc",
          },
        },
      },
    });
  },

  findApplicationByReference(reference: string) {
    return prisma.application.findUnique({
      where: { reference },
    });
  },

  findApplicationsByIds(ids: string[]) {
    return prisma.application.findMany({
      where: {
        id: {
          in: ids,
        },
      },
      include: {
        intakeProgram: true,
      },
    });
  },

  listApplications(options: {
    intakeId?: string;
    intakeProgramId?: string;
    status?: ApplicationStatus;
    search?: string;
    skip?: number;
    take?: number;
  }) {
    const {
      intakeId,
      intakeProgramId,
      status,
      search,
      skip = 0,
      take = 20,
    } = options;

    return prisma.application.findMany({
      where: {
        ...(intakeId
          ? {
              intakeProgram: {
                is: {
                  intakeId,
                },
              },
            }
          : {}),
        ...(intakeProgramId ? { intakeProgramId } : {}),
        ...(status ? { status } : {}),
        ...(search
          ? {
              OR: [
                { firstName: { contains: search } },
                { middleName: { contains: search } },
                { surname: { contains: search } },
                { email: { contains: search } },
                { phone: { contains: search } },
                { reference: { contains: search } },
              ],
            }
          : {}),
      },
      include: {
        intakeProgram: {
          include: {
            intake: true,
            program: true,
          },
        },
        documents: true,
        student: {
          select: {
            id: true,
            studentNumber: true,
            status: true,
          },
        },
      },
      orderBy: {
        submittedAt: "desc",
      },
      skip,
      take,
    });
  },

  countApplications(options: {
    intakeId?: string;
    intakeProgramId?: string;
    status?: ApplicationStatus;
    search?: string;
  }) {
    const { intakeId, intakeProgramId, status, search } = options;

    return prisma.application.count({
      where: {
        ...(intakeId
          ? {
              intakeProgram: {
                is: {
                  intakeId,
                },
              },
            }
          : {}),
        ...(intakeProgramId ? { intakeProgramId } : {}),
        ...(status ? { status } : {}),
        ...(search
          ? {
              OR: [
                { firstName: { contains: search } },
                { middleName: { contains: search } },
                { surname: { contains: search } },
                { email: { contains: search } },
                { phone: { contains: search } },
                { reference: { contains: search } },
              ],
            }
          : {}),
      },
    });
  },

  updateApplication(
    id: string,
    data: Prisma.ApplicationUpdateInput,
  ) {
    return prisma.application.update({
      where: { id },
      data,
      include: {
        intakeProgram: {
          include: {
            intake: true,
            program: true,
          },
        },
        documents: true,
        student: {
          select: {
            id: true,
            studentNumber: true,
            status: true,
          },
        },
      },
    });
  },

  // --------------------------------------------------
  // APPLICATION DOCUMENTS
  // --------------------------------------------------

  createApplicationDocument(
    data: Prisma.ApplicationDocumentCreateInput,
  ) {
    return prisma.applicationDocument.create({
      data,
    });
  },

  listApplicationDocuments(applicationId: string) {
    return prisma.applicationDocument.findMany({
      where: { applicationId },
      orderBy: {
        uploadedAt: "desc",
      },
    });
  },

  findApplicationDocument(applicationId: string, documentId: string) {
    return prisma.applicationDocument.findFirst({
      where: { id: documentId, applicationId },
    });
  },

  deleteApplicationDocument(documentId: string) {
    return prisma.applicationDocument.delete({
      where: { id: documentId },
    });
  },

  // --------------------------------------------------
  // APPLICATION REVIEWS
  // --------------------------------------------------

  createApplicationReview(data: {
    applicationId: string;
    reviewerId: string;
    decision: ApplicationReviewDecision;
    comments?: string | null;
  }) {
    return prisma.applicationReview.create({
      data: {
        application: {
          connect: { id: data.applicationId },
        },
        reviewer: {
          connect: { id: data.reviewerId },
        },
        decision: data.decision,
        comments: data.comments ?? null,
      },
    });
  },

  // --------------------------------------------------
  // APPLICATION ACTIVITY
  // --------------------------------------------------

  createApplicationActivity(data: {
    applicationId: string;
    actorId?: string | null;
    action: string;
    notes?: string | null;
  }) {
    return prisma.applicationActivity.create({
      data: {
        application: {
          connect: { id: data.applicationId },
        },
        ...(data.actorId
          ? {
              actor: {
                connect: { id: data.actorId },
              },
            }
          : {}),
        action: data.action,
        notes: data.notes ?? null,
      },
    });
  },

  // --------------------------------------------------
  // SELECTION BATCHES
  // --------------------------------------------------

  createSelectionBatch(
    data: Prisma.AdmissionSelectionBatchCreateInput,
  ) {
    return prisma.admissionSelectionBatch.create({
      data,
      include: {
        intake: true,
        selections: {
          include: {
            application: {
              include: {
                intakeProgram: {
                  include: { intake: true, program: true },
                },
                notifications: {
                  select: {
                    id: true,
                    notificationType: true,
                    status: true,
                    sentAt: true,
                  },
                },
                student: {
                  select: { id: true, studentNumber: true, status: true },
                },
              },
            },
          },
        },
      },
    });
  },

  findSelectionBatchById(id: string) {
    return prisma.admissionSelectionBatch.findUnique({
      where: { id },
      include: {
        intake: true,
        selections: {
          include: {
            application: {
              include: {
                intakeProgram: {
                  include: { intake: true, program: true },
                },
                notifications: {
                  select: {
                    id: true,
                    notificationType: true,
                    status: true,
                    sentAt: true,
                  },
                },
                student: {
                  select: { id: true, studentNumber: true, status: true },
                },
              },
            },
          },
        },
        approvals: {
          include: {
            approver: {
              select: {
                id: true,
                firstName: true,
                surname: true,
                email: true,
              },
            },
          },
          orderBy: {
            decidedAt: "desc",
          },
        },
      },
    });
  },

  listSelectionBatches(options: {
    intakeId?: string;
    status?: AdmissionBatchStatus;
    skip?: number;
    take?: number;
  }) {
    const { intakeId, status, skip = 0, take = 20 } = options;

    return prisma.admissionSelectionBatch.findMany({
      where: {
        ...(intakeId ? { intakeId } : {}),
        ...(status ? { status } : {}),
      },
      include: {
        intake: true,
        selections: {
          include: {
            application: {
              include: {
                intakeProgram: {
                  include: { intake: true, program: true },
                },
                notifications: {
                  select: {
                    id: true,
                    notificationType: true,
                    status: true,
                    sentAt: true,
                  },
                },
                student: {
                  select: { id: true, studentNumber: true, status: true },
                },
              },
            },
          },
        },
        approvals: {
          include: {
            approver: {
              select: {
                id: true,
                firstName: true,
                surname: true,
                email: true,
              },
            },
          },
          orderBy: {
            decidedAt: "desc",
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      skip,
      take,
    });
  },

  countSelectionBatches(options: {
    intakeId?: string;
    status?: AdmissionBatchStatus;
  }) {
    const { intakeId, status } = options;

    return prisma.admissionSelectionBatch.count({
      where: {
        ...(intakeId ? { intakeId } : {}),
        ...(status ? { status } : {}),
      },
    });
  },

  updateSelectionBatch(
    id: string,
    data: Prisma.AdmissionSelectionBatchUpdateInput,
  ) {
    return prisma.admissionSelectionBatch.update({
      where: { id },
      data,
      include: {
        intake: true,
        selections: {
          include: {
            application: {
              include: {
                intakeProgram: {
                  include: { intake: true, program: true },
                },
                notifications: {
                  select: {
                    id: true,
                    notificationType: true,
                    status: true,
                    sentAt: true,
                  },
                },
                student: {
                  select: { id: true, studentNumber: true, status: true },
                },
              },
            },
          },
        },
      },
    });
  },

  // --------------------------------------------------
  // INDIVIDUAL SELECTION DECISIONS
  // --------------------------------------------------

  updateSelection(
    id: string,
    data: {
      decision: AdmissionSelectionDecision;
      remarks?: string | null;
    },
  ) {
    return prisma.admissionSelection.update({
      where: { id },
      data: {
        decision: data.decision,
        remarks: data.remarks ?? null,
      },
    });
  },

  // --------------------------------------------------
  // ADMISSION APPROVALS
  // --------------------------------------------------

  createAdmissionApproval(data: {
    batchId: string;
    approverId: string;
    decision: AdmissionApprovalDecision;
    comments?: string | null;
  }) {
    return prisma.admissionApproval.create({
      data: {
        batch: {
          connect: { id: data.batchId },
        },
        approver: {
          connect: { id: data.approverId },
        },
        decision: data.decision,
        comments: data.comments ?? null,
      },
    });
  },

  // --------------------------------------------------
  // STUDENT RECORDS
  // --------------------------------------------------

  findStudentByApplicationId(applicationId: string) {
    return prisma.student.findUnique({
      where: { applicationId },
      include: {
        user: true,
      },
    });
  },

  // --------------------------------------------------
  // TRANSACTIONS
  // --------------------------------------------------

  transaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) {
    return prisma.$transaction(callback);
  },
};
