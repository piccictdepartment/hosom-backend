
import { randomBytes } from "node:crypto";
import { prisma } from "../../config/database.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../core/errors/AppError.js";
import type { z } from "zod";
import type {
  approveFeePaymentSchema,
  rejectFeePaymentSchema,
  submitStudentPaymentSchema,
  createBulkStudentFeeSchema,
  createFeePaymentSchema,
  createFeeStructureSchema,
  listFeeAccountsSchema,
  listFeePaymentsSchema,
  listFeeStructuresSchema,
  updateFeeStructureSchema,
} from "./fee.validation.js";
import { notifyPaymentReceived } from "../../integrations/email/notifications.js";
import { notifyLater, notifyUsers } from "../notifications/notification.service.js";
import type { StoredFileMetadata } from "../../integrations/storage/storage.service.js";

const METHOD_LABELS: Record<string, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  AIRTEL_MONEY: "Airtel Money",
  TNM_MPAMBA: "TNM Mpamba",
  OTHER: "Other",
};

const mwk = (value: number) => `MWK ${value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const feeStructureInclude = {
  academicPeriod: true,
  program: true,
  student: {
    select: {
      id: true,
      studentNumber: true,
      program: true,
      status: true,
      user: {
        select: {
          firstName: true,
          middleName: true,
          surname: true,
        },
      },
    },
  },
} satisfies Prisma.FeeStructureInclude;

const feeStructureListInclude = {
  ...feeStructureInclude,
  _count: {
    select: { accounts: true },
  },
} satisfies Prisma.FeeStructureInclude;

const feeAccountInclude = {
  student: {
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          middleName: true,
          surname: true,
          email: true,
          phone: true,
        },
      },
    },
  },
  feeStructure: {
    include: feeStructureInclude,
  },
  payments: {
    include: {
      receipt: true,
    },
    orderBy: { paidAt: "desc" },
  },
} satisfies Prisma.StudentFeeAccountInclude;

/** Flags open accounts whose due date has passed (and reopens ones whose date moved forward). */
async function refreshOverdueAccounts() {
  const now = new Date();
  const becomingOverdue = await prisma.studentFeeAccount.findMany({
    where: { status: "OPEN", balance: { gt: 0 }, feeStructure: { dueDate: { lt: now } } },
    select: { id: true, balance: true, student: { select: { userId: true, user: { select: { firstName: true, surname: true } }, studentNumber: true } }, feeStructure: { select: { name: true } } },
  });
  if (becomingOverdue.length) {
    await prisma.studentFeeAccount.updateMany({
      where: { id: { in: becomingOverdue.map((row) => row.id) }, status: "OPEN" },
      data: { status: "OVERDUE" },
    });
    for (const row of becomingOverdue) {
      notifyLater(
        { users: [row.student.userId] },
        { title: "Fee payment overdue", message: `Your payment for ${row.feeStructure.name} is overdue. Outstanding balance: MWK ${Number(row.balance).toLocaleString("en-GB")}.`, entityType: "fee-account", entityId: row.id, href: "/portal/student/fees" },
      );
    }
    notifyLater(
      { roles: ["FINANCE"] },
      { title: "Fee accounts overdue", message: `${becomingOverdue.length} fee account${becomingOverdue.length === 1 ? " is" : "s are"} now overdue.`, entityType: "fee-account", href: "/portal/finance/fee-accounts" },
    );
  }
  await prisma.studentFeeAccount.updateMany({
    where: { status: "OVERDUE", OR: [{ feeStructure: { dueDate: null } }, { feeStructure: { dueDate: { gte: now } } }] },
    data: { status: "OPEN" },
  });
}

export const feeService = {
  refreshOverdueAccounts,

  async listAcademicPeriods() {
    return prisma.academicPeriod.findMany({
      select: {
        id: true,
        name: true,
        academicYear: true,
        semester: true,
        startDate: true,
        endDate: true,
        isCurrent: true,
      },
      orderBy: [
        { isCurrent: "desc" },
        { startDate: "desc" },
      ],
    });
  },

  async list(query: z.infer<typeof listFeeStructuresSchema>["query"]) {
    return prisma.feeStructure.findMany({
      where: {
        ...(query.academicPeriodId
          ? { academicPeriodId: query.academicPeriodId }
          : {}),
        ...(query.programId ? { programId: query.programId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? {
              OR: [
                { name: { contains: query.search } },
                { description: { contains: query.search } },
              ],
            }
          : {}),
      },
      include: feeStructureListInclude,
      orderBy: { createdAt: "desc" },
    });
  },

  async listAccounts(query: z.infer<typeof listFeeAccountsSchema>["query"]) {
    await refreshOverdueAccounts();
    return prisma.studentFeeAccount.findMany({
      where: {
        ...(query.feeStructureId
          ? { feeStructureId: query.feeStructureId }
          : {}),
        ...(query.studentId ? { studentId: query.studentId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? {
              OR: [
                {
                  student: {
                    studentNumber: { contains: query.search },
                  },
                },
                {
                  student: {
                    user: {
                      OR: [
                        { firstName: { contains: query.search } },
                        { middleName: { contains: query.search } },
                        { surname: { contains: query.search } },
                        { email: { contains: query.search } },
                      ],
                    },
                  },
                },
                {
                  feeStructure: {
                    name: { contains: query.search },
                  },
                },
              ],
            }
          : {}),
      },
      include: feeAccountInclude,
      orderBy: { createdAt: "desc" },
    });
  },

  async listMyAccounts(userId: string) {
    await refreshOverdueAccounts();
    return prisma.studentFeeAccount.findMany({
      where: {
        student: { userId },
      },
      select: {
        id: true,
        amountDue: true,
        amountPaid: true,
        balance: true,
        status: true,
        createdAt: true,
        student: {
          select: {
            studentNumber: true,
            program: true,
            user: {
              select: {
                firstName: true,
                middleName: true,
                surname: true,
              },
            },
          },
        },
        feeStructure: {
          select: {
            name: true,
            amount: true,
            dueDate: true,
            academicPeriod: {
              select: {
                name: true,
                academicYear: true,
                semester: true,
              },
            },
            program: {
              select: {
                name: true,
              },
            },
          },
        },
        payments: {
          select: {
            id: true,
            amount: true,
            method: true,
            reference: true,
            status: true,
            paidAt: true,
            createdAt: true,
            notes: true,
            submittedByStudent: true,
            proofName: true,
            proofUrl: true,
            reviewedAt: true,
            reviewNote: true,
            receipt: {
              select: {
                receiptNumber: true,
                issuedAt: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  },

  async listPayments(
    query: z.infer<typeof listFeePaymentsSchema>["query"],
  ) {
    return prisma.feePayment.findMany({
      where: {
        ...(query.studentFeeAccountId
          ? { studentFeeAccountId: query.studentFeeAccountId }
          : {}),
        ...(query.category ? { receipt: { is: { category: query.category } } } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.method ? { method: query.method } : {}),
      },
      include: {
        studentFeeAccount: {
          include: {
            student: {
              include: {
                user: {
                  select: {
                    firstName: true,
                    middleName: true,
                    surname: true,
                    email: true,
                  },
                },
              },
            },
            feeStructure: true,
          },
        },
        recordedBy: {
          select: {
            id: true,
            firstName: true,
            surname: true,
          },
        },
        reviewedBy: {
          select: { id: true, firstName: true, surname: true },
        },
        receipt: {
          include: {
            issuedBy: {
              select: {
                id: true,
                firstName: true,
                surname: true,
              },
            },
          },
        },
      },
      orderBy: { paidAt: "desc" },
    });
  },

  async getById(id: string) {
    const feeStructure = await prisma.feeStructure.findUnique({
      where: { id },
      include: feeStructureListInclude,
    });

    if (!feeStructure) {
      throw new AppError(
        404,
        "FEE_STRUCTURE_NOT_FOUND",
        "Fee structure not found",
      );
    }

    return feeStructure;
  },

  async create(input: z.infer<typeof createFeeStructureSchema>["body"]) {
    const academicPeriod = await prisma.academicPeriod.findUnique({
      where: { id: input.academicPeriodId },
      select: { id: true },
    });

    if (!academicPeriod) {
      throw new AppError(
        404,
        "ACADEMIC_PERIOD_NOT_FOUND",
        "Academic period not found",
      );
    }

    if (input.programId) {
      const program = await prisma.program.findUnique({
        where: { id: input.programId },
        select: { id: true },
      });

      if (!program) {
        throw new AppError(404, "PROGRAM_NOT_FOUND", "Programme not found");
      }
    }

    if (input.studentId) {
      const student = await prisma.student.findUnique({
        where: { id: input.studentId },
        select: { id: true, status: true },
      });

      if (!student) {
        throw new AppError(404, "STUDENT_NOT_FOUND", "Student not found");
      }

      if (student.status !== "ACTIVE") {
        throw new AppError(
          400,
          "STUDENT_NOT_ACTIVE",
          "Individual fee structures can only be assigned to active students",
        );
      }
    }

    return prisma.feeStructure.create({
      data: {
        name: input.name,
        description: input.description,
        category: input.category,
        amount: input.amount,
        academicPeriodId: input.academicPeriodId,
        programId: input.programId,
        studentId: input.studentId,
        dueDate: input.dueDate,
        status: input.status,
      },
      include: feeStructureListInclude,
    });
  },

  async createForStudents(
    input: z.infer<typeof createBulkStudentFeeSchema>["body"],
  ) {
    const uniqueStudentIds = [...new Set(input.studentIds)];

    return prisma.$transaction(async (tx) => {
      const academicPeriod = await tx.academicPeriod.findUnique({
        where: { id: input.academicPeriodId },
        select: { id: true },
      });

      if (!academicPeriod) {
        throw new AppError(
          404,
          "ACADEMIC_PERIOD_NOT_FOUND",
          "Academic period not found",
        );
      }

      const students = await tx.student.findMany({
        where: { id: { in: uniqueStudentIds } },
        select: { id: true, status: true },
      });

      if (students.length !== uniqueStudentIds.length) {
        throw new AppError(
          404,
          "STUDENT_NOT_FOUND",
          "One or more selected students were not found",
        );
      }

      if (students.some((student) => student.status !== "ACTIVE")) {
        throw new AppError(
          400,
          "STUDENT_NOT_ACTIVE",
          "Fees can only be assigned to active students",
        );
      }

      const feeStructure = await tx.feeStructure.create({
        data: {
          name: input.name,
          description: input.description,
          category: input.category,
          amount: input.amount,
          academicPeriodId: input.academicPeriodId,
          programId: null,
          studentId: uniqueStudentIds.length === 1 ? uniqueStudentIds[0] : null,
          dueDate: input.dueDate,
          status: input.status ?? "ACTIVE",
        },
        include: feeStructureListInclude,
      });

      let createdAccounts = 0;

      if (feeStructure.status === "ACTIVE") {
        const result = await tx.studentFeeAccount.createMany({
          data: uniqueStudentIds.map((studentId) => ({
            studentId,
            feeStructureId: feeStructure.id,
            amountDue: feeStructure.amount,
            amountPaid: 0,
            balance: feeStructure.amount,
            status: "OPEN" as const,
          })),
          skipDuplicates: true,
        });
        createdAccounts = result.count;
      }

      return {
        feeStructure,
        createdAccounts,
        studentCount: uniqueStudentIds.length,
      };
    });
  },

  async update(
    id: string,
    input: z.infer<typeof updateFeeStructureSchema>["body"],
  ) {
    const existing = await prisma.feeStructure.findUnique({
      where: { id },
      select: {
        id: true,
        programId: true,
        studentId: true,
        _count: {
          select: { accounts: true },
        },
      },
    });

    if (!existing) {
      throw new AppError(
        404,
        "FEE_STRUCTURE_NOT_FOUND",
        "Fee structure not found",
      );
    }

    const nextProgramId =
      input.programId === undefined ? existing.programId : input.programId;
    const nextStudentId =
      input.studentId === undefined ? existing.studentId : input.studentId;

    if (nextProgramId && nextStudentId) {
      throw new AppError(
        400,
        "INVALID_FEE_STRUCTURE_SCOPE",
        "Choose either a programme or an individual student, not both",
      );
    }

    const scopeChanged =
      nextProgramId !== existing.programId ||
      nextStudentId !== existing.studentId;

    if (existing._count.accounts > 0 && scopeChanged) {
      throw new AppError(
        409,
        "FEE_STRUCTURE_SCOPE_LOCKED",
        "Fee structure recipients cannot be changed after student accounts have been generated",
      );
    }

    if (input.academicPeriodId) {
      const academicPeriod = await prisma.academicPeriod.findUnique({
        where: { id: input.academicPeriodId },
        select: { id: true },
      });

      if (!academicPeriod) {
        throw new AppError(
          404,
          "ACADEMIC_PERIOD_NOT_FOUND",
          "Academic period not found",
        );
      }
    }

    if (input.programId) {
      const program = await prisma.program.findUnique({
        where: { id: input.programId },
        select: { id: true },
      });

      if (!program) {
        throw new AppError(404, "PROGRAM_NOT_FOUND", "Programme not found");
      }
    }

    if (input.studentId && input.studentId !== existing.studentId) {
      const student = await prisma.student.findUnique({
        where: { id: input.studentId },
        select: { id: true, status: true },
      });

      if (!student) {
        throw new AppError(404, "STUDENT_NOT_FOUND", "Student not found");
      }

      if (student.status !== "ACTIVE") {
        throw new AppError(
          400,
          "STUDENT_NOT_ACTIVE",
          "Individual fee structures can only be assigned to active students",
        );
      }
    }

    return prisma.feeStructure.update({
      where: { id },
      data: input,
      include: feeStructureListInclude,
    });
  },

  async generateAccounts(id: string) {
    const outcome = await prisma.$transaction(async (tx) => {
      const feeStructure = await tx.feeStructure.findUnique({
        where: { id },
        include: {
          program: true,
          academicPeriod: true,
        },
      });

      if (!feeStructure) {
        throw new AppError(
          404,
          "FEE_STRUCTURE_NOT_FOUND",
          "Fee structure not found",
        );
      }

      if (feeStructure.status !== "ACTIVE") {
        throw new AppError(
          400,
          "FEE_STRUCTURE_INACTIVE",
          "Accounts cannot be generated for an inactive fee structure",
        );
      }

      // An individual fee only ever charges its one student.
      const students = feeStructure.studentId
        ? await tx.student.findMany({ where: { id: feeStructure.studentId, status: "ACTIVE" }, select: { id: true } })
        : await tx.student.findMany({
        where: {
          status: "ACTIVE",
          OR: [
            {
              programEnrollments: {
                some: {
                  academicPeriodId: feeStructure.academicPeriodId,
                  status: { in: ["ACTIVE", "PROVISIONAL"] },
                  ...(feeStructure.programId
                    ? { programId: feeStructure.programId }
                    : {}),
                },
              },
            },
            {
              enrollments: {
                some: {
                  status: "ACTIVE",
                  ...(feeStructure.programId
                    ? { course: { programId: feeStructure.programId } }
                    : {}),
                  OR: [
                    { academicPeriodId: feeStructure.academicPeriodId },
                    {
                      academicPeriodId: null,
                      course: {
                        academicPeriodId: feeStructure.academicPeriodId,
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
        select: {
          id: true,
        },
      });

      const studentIds = students.map((student) => student.id);

      if (studentIds.length === 0) {
        return {
          feeStructureId: id,
          eligibleStudents: 0,
          created: 0,
          skipped: 0,
          message: "No eligible students were found for this fee structure.",
        };
      }

      const existingAccounts = await tx.studentFeeAccount.findMany({
        where: {
          feeStructureId: id,
          studentId: {
            in: studentIds,
          },
        },
        select: {
          studentId: true,
        },
      });

      const existingStudentIds = new Set(
        existingAccounts.map((account) => account.studentId),
      );

      const newAccounts = studentIds
        .filter((studentId) => !existingStudentIds.has(studentId))
        .map((studentId) => ({
          studentId,
          feeStructureId: id,
          amountDue: feeStructure.amount,
          amountPaid: 0,
          balance: feeStructure.amount,
          status: "OPEN" as const,
        }));

      const result =
        newAccounts.length > 0
          ? await tx.studentFeeAccount.createMany({
              data: newAccounts,
              skipDuplicates: true,
            })
          : { count: 0 };

      return {
        feeStructureId: id,
        eligibleStudents: studentIds.length,
        created: result.count,
        skipped: studentIds.length - result.count,
        message: "Fee account generation completed.",
        charged: newAccounts.map((account) => account.studentId),
        fee: { name: feeStructure.name, amount: Number(feeStructure.amount), dueDate: feeStructure.dueDate, period: feeStructure.academicPeriod.name },
      };
    });
    const { charged = [], fee, ...summary } = outcome as typeof outcome & { charged?: string[]; fee?: { name: string; amount: number; dueDate: Date | null; period: string } };
    if (charged.length && fee) {
      const users = await prisma.student.findMany({ where: { id: { in: charged } }, select: { userId: true } });
      notifyLater(
        { users: users.map((row) => row.userId) },
        {
          title: "New fee charged",
          message: `MWK ${fee.amount.toLocaleString("en-GB")} for ${fee.name} (${fee.period}) was added to your fee account${fee.dueDate ? `, due ${fee.dueDate.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}.`,
          entityType: "fee-structure",
          entityId: id,
          href: "/portal/student/fees",
        },
      );
    }
    return summary;
  },

  async recordPayment(
    accountId: string,
    input: z.infer<typeof createFeePaymentSchema>["body"],
    recordedById: string,
  ) {
    const result = await prisma.$transaction(async (tx) => {
      const account = await tx.studentFeeAccount.findUnique({
        where: { id: accountId },
        select: {
          id: true,
          balance: true,
          status: true,
          student: { select: { userId: true } },
          feeStructure: { select: { name: true, category: true } },
        },
      });

      if (!account) {
        throw new AppError(
          404,
          "FEE_ACCOUNT_NOT_FOUND",
          "Student fee account not found",
        );
      }

      if (account.status === "CLOSED") {
        throw new AppError(
          400,
          "FEE_ACCOUNT_CLOSED",
          "Payments cannot be recorded against a closed fee account",
        );
      }

      const outstandingBalance = Number(account.balance);

      if (outstandingBalance <= 0) {
        throw new AppError(
          400,
          "NO_OUTSTANDING_BALANCE",
          "This fee account has no outstanding balance",
        );
      }

      if (input.amount > outstandingBalance) {
        throw new AppError(
          400,
          "PAYMENT_EXCEEDS_BALANCE",
          "Payment amount cannot exceed the outstanding balance",
          {
            outstandingBalance,
            paymentAmount: input.amount,
          },
        );
      }

      const reference = input.reference?.trim() || null;

      if (reference) {
        const existingReference = await tx.feePayment.findUnique({
          where: { reference },
          select: { id: true },
        });

        if (existingReference) {
          throw new AppError(
            409,
            "PAYMENT_REFERENCE_EXISTS",
            "This payment reference has already been used",
          );
        }
      }

      const accountUpdate = await tx.studentFeeAccount.updateMany({
        where: {
          id: accountId,
          balance: { gte: input.amount },
        },
        data: {
          amountPaid: { increment: input.amount },
          balance: { decrement: input.amount },
        },
      });

      if (accountUpdate.count !== 1) {
        throw new AppError(
          409,
          "BALANCE_CHANGED",
          "The fee account balance has changed. Refresh and try again.",
        );
      }

      const updatedAccount = await tx.studentFeeAccount.findUniqueOrThrow({
        where: { id: accountId },
        select: {
          balance: true,
          status: true,
        },
      });

      const remainingBalance = Number(updatedAccount.balance);

      await tx.studentFeeAccount.update({
        where: { id: accountId },
        data: {
          status:
            remainingBalance === 0
              ? "PAID"
              : account.status === "OVERDUE"
                ? "OVERDUE"
                : "OPEN",
        },
      });

      const payment = await tx.feePayment.create({
        data: {
          studentFeeAccountId: accountId,
          amount: input.amount,
          method: input.method,
          reference,
          status: "CONFIRMED",
          paidAt: input.paidAt ?? new Date(),
          recordedById,
          notes: input.notes,
        },
      });

      const receiptNumber =
        `HOSOM-RCP-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`;

      const receipt = await tx.feeReceipt.create({
        data: {
          paymentId: payment.id,
          receiptNumber,
          category: account.feeStructure.category,
          issuedById: recordedById,
        },
      });

      await notifyUsers(tx, [account.student.userId], {
        title: "Fee payment received",
        message: `MWK ${input.amount.toLocaleString("en-GB")} was recorded for ${account.feeStructure.name}. Receipt ${receiptNumber} is available in your fee account.`,
        type: "WORKFLOW",
        entityType: "fee-payment",
        entityId: payment.id,
        href: "/portal/student/fees",
      });

      return {
        payment,
        receipt,
        account: {
          id: accountId,
          amountPaid: Number(updatedAccount.balance) === 0
            ? "Fully paid"
            : "Partially paid",
          balance: remainingBalance,
        },
      };
    });

    // Email the receipt to the student once the payment is committed.
    notifyPaymentReceived(result.payment.id);

    return result;
  },

  // ---------------------------------------------------------------- student-submitted payments

  /** A student reports a bank or mobile-money payment with proof. Finance verifies it before it counts. */
  async submitStudentPayment(
    userId: string,
    accountId: string,
    input: z.infer<typeof submitStudentPaymentSchema>["body"],
    proof: StoredFileMetadata,
  ) {
    const account = await prisma.studentFeeAccount.findUnique({
      where: { id: accountId },
      select: {
        id: true,
        balance: true,
        status: true,
        student: { select: { userId: true, studentNumber: true, user: { select: { firstName: true, surname: true } } } },
        feeStructure: { select: { name: true } },
        payments: { where: { status: "PENDING" }, select: { amount: true } },
      },
    });
    if (!account || account.student.userId !== userId) {
      throw new AppError(404, "FEE_ACCOUNT_NOT_FOUND", "Fee account not found");
    }
    if (account.status === "CLOSED") {
      throw new AppError(400, "FEE_ACCOUNT_CLOSED", "This fee account is closed");
    }
    const balance = Number(account.balance);
    const pending = account.payments.reduce((sum, row) => sum + Number(row.amount), 0);
    const payable = Math.round((balance - pending) * 100) / 100;
    if (payable <= 0) {
      throw new AppError(
        400,
        "NOTHING_TO_PAY",
        pending > 0
          ? "Your earlier payment for this fee is still being verified by Finance."
          : "This fee is already fully paid.",
      );
    }
    if (input.amount > payable) {
      throw new AppError(400, "PAYMENT_EXCEEDS_BALANCE", `The amount cannot be more than what you still owe on this fee (${mwk(payable)}).`, { payable });
    }
    const reference = input.reference.trim();
    const duplicate = await prisma.feePayment.findUnique({ where: { reference }, select: { id: true } });
    if (duplicate) {
      throw new AppError(409, "PAYMENT_REFERENCE_EXISTS", "This transaction reference has already been submitted.");
    }
    if (input.paidAt && input.paidAt.getTime() > Date.now() + 5 * 60_000) {
      throw new AppError(400, "PAID_AT_IN_FUTURE", "The payment date cannot be in the future.");
    }

    const payment = await prisma.$transaction(async (tx) => {
      const row = await tx.feePayment.create({
        data: {
          studentFeeAccountId: accountId,
          amount: input.amount,
          method: input.method,
          reference,
          status: "PENDING",
          paidAt: input.paidAt ?? new Date(),
          recordedById: userId,
          notes: input.notes ?? null,
          submittedByStudent: true,
          proofName: proof.fileName,
          proofUrl: proof.url,
          proofMimeType: proof.mimeType,
          proofSize: proof.fileSize,
        },
      });
      const name = `${account.student.user.firstName} ${account.student.user.surname}`;
      await notifyUsers(tx, (await tx.user.findMany({ where: { role: "FINANCE", isActive: true }, select: { id: true } })).map((u) => u.id), {
        title: "Payment to verify",
        message: `${name} (${account.student.studentNumber ?? "no number"}) submitted ${mwk(input.amount)} by ${METHOD_LABELS[input.method]} for ${account.feeStructure.name}. Ref ${reference}.`,
        type: "WORKFLOW",
        entityType: "fee-payment",
        entityId: row.id,
        href: "/portal/finance/fee-accounts",
      });
      await notifyUsers(tx, [userId], {
        title: "Payment submitted",
        message: `Your ${mwk(input.amount)} ${METHOD_LABELS[input.method]} payment for ${account.feeStructure.name} is waiting for Finance to verify it.`,
        type: "WORKFLOW",
        entityType: "fee-payment",
        entityId: row.id,
        href: "/portal/student/fees",
      });
      return row;
    });
    return payment;
  },

  /** Finance confirms a student's payment: the balance drops and a receipt is issued. */
  async approveStudentPayment(
    paymentId: string,
    reviewerId: string,
    input: z.infer<typeof approveFeePaymentSchema>["body"],
  ) {
    const result = await prisma.$transaction(async (tx) => {
      const payment = await tx.feePayment.findUnique({
        where: { id: paymentId },
        select: {
          id: true,
          amount: true,
          method: true,
          status: true,
          studentFeeAccountId: true,
          studentFeeAccount: {
            select: { status: true, balance: true, student: { select: { userId: true } }, feeStructure: { select: { name: true, category: true } } },
          },
        },
      });
      if (!payment) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
      if (payment.status !== "PENDING") throw new AppError(409, "PAYMENT_ALREADY_REVIEWED", "This payment has already been reviewed");
      const account = payment.studentFeeAccount;
      if (account.status === "CLOSED") throw new AppError(400, "FEE_ACCOUNT_CLOSED", "The fee account is closed");
      const amount = Number(payment.amount);
      if (amount > Number(account.balance)) {
        throw new AppError(409, "PAYMENT_EXCEEDS_BALANCE", `This payment (${mwk(amount)}) is more than the balance still owed (${mwk(Number(account.balance))}). Reject it and ask the student to resubmit the right amount.`);
      }

      const updatedAccount = await tx.studentFeeAccount.updateMany({
        where: { id: payment.studentFeeAccountId, balance: { gte: amount } },
        data: { amountPaid: { increment: amount }, balance: { decrement: amount } },
      });
      if (updatedAccount.count !== 1) throw new AppError(409, "BALANCE_CHANGED", "The fee account balance has changed. Refresh and try again.");
      const after = await tx.studentFeeAccount.findUniqueOrThrow({ where: { id: payment.studentFeeAccountId }, select: { balance: true } });
      const remaining = Number(after.balance);
      await tx.studentFeeAccount.update({
        where: { id: payment.studentFeeAccountId },
        data: { status: remaining === 0 ? "PAID" : account.status === "OVERDUE" ? "OVERDUE" : "OPEN" },
      });

      const now = new Date();
      await tx.feePayment.update({
        where: { id: paymentId },
        data: { status: "CONFIRMED", reviewedById: reviewerId, reviewedAt: now, reviewNote: input.note ?? null },
      });
      const receipt = await tx.feeReceipt.create({
        data: {
          paymentId,
          receiptNumber: `HOSOM-RCP-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`,
          category: account.feeStructure.category,
          issuedById: reviewerId,
        },
      });
      await notifyUsers(tx, [account.student.userId], {
        title: "Payment approved",
        message: `Finance verified your ${mwk(amount)} ${METHOD_LABELS[payment.method]} payment for ${account.feeStructure.name}. Receipt ${receipt.receiptNumber}. ${remaining === 0 ? "This fee is now fully paid." : `Remaining balance: ${mwk(remaining)}.`}`,
        type: "WORKFLOW",
        entityType: "fee-payment",
        entityId: paymentId,
        href: "/portal/student/fees",
      });
      return { paymentId, receipt, balance: remaining };
    });
    notifyPaymentReceived(paymentId);
    return result;
  },

  /** Finance turns down a student's payment, with a reason the student can act on. */
  async rejectStudentPayment(
    paymentId: string,
    reviewerId: string,
    input: z.infer<typeof rejectFeePaymentSchema>["body"],
  ) {
    const payment = await prisma.feePayment.findUnique({
      where: { id: paymentId },
      select: {
        status: true,
        amount: true,
        method: true,
        reference: true,
        notes: true,
        studentFeeAccount: { select: { student: { select: { userId: true } }, feeStructure: { select: { name: true } } } },
      },
    });
    if (!payment) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    if (payment.status !== "PENDING") throw new AppError(409, "PAYMENT_ALREADY_REVIEWED", "This payment has already been reviewed");

    return prisma.$transaction(async (tx) => {
      // Free the reference so the student can resubmit the same transaction with correct details.
      const updated = await tx.feePayment.update({
        where: { id: paymentId },
        data: {
          status: "REJECTED",
          reviewedById: reviewerId,
          reviewedAt: new Date(),
          reviewNote: input.reason,
          reference: null,
          notes: [payment.notes, payment.reference ? `Submitted reference: ${payment.reference}` : null].filter(Boolean).join(" · ").slice(0, 500) || null,
        },
      });
      await notifyUsers(tx, [payment.studentFeeAccount.student.userId], {
        title: "Payment not approved",
        message: `Finance could not verify your ${mwk(Number(payment.amount))} ${METHOD_LABELS[payment.method]} payment for ${payment.studentFeeAccount.feeStructure.name}: ${input.reason}`,
        type: "WORKFLOW",
        entityType: "fee-payment",
        entityId: paymentId,
        href: "/portal/student/fees",
      });
      return updated;
    });
  },

  async assignFeesForProgramEnrollment(
    tx: Prisma.TransactionClient,
    input: {
      studentId: string;
      programId: string;
      academicPeriodId: string;
    },
  ) {
    const structures = await tx.feeStructure.findMany({
      where: {
        academicPeriodId: input.academicPeriodId,
        status: "ACTIVE",
        OR: [
          { programId: input.programId, studentId: null },
          { programId: null, studentId: null },
          { studentId: input.studentId },
        ],
      },
      select: {
        id: true,
        amount: true,
        name: true,
      },
    });

    if (structures.length === 0) return [];

    const existing = await tx.studentFeeAccount.findMany({
      where: {
        studentId: input.studentId,
        feeStructureId: { in: structures.map((s) => s.id) },
      },
      select: { feeStructureId: true },
    });

    const existingIds = new Set(existing.map((e) => e.feeStructureId));
    const toCreate = structures.filter((s) => !existingIds.has(s.id));

    if (toCreate.length > 0) {
      await tx.studentFeeAccount.createMany({
        data: toCreate.map((s) => ({
          studentId: input.studentId,
          feeStructureId: s.id,
          amountDue: s.amount,
          amountPaid: 0,
          balance: s.amount,
          status: "OPEN",
        })),
      });
      const student = await tx.student.findUnique({ where: { id: input.studentId }, select: { userId: true } });
      const total = toCreate.reduce((sum, row) => sum + Number(row.amount), 0);
      if (student) {
        await notifyUsers(tx, [student.userId], {
          title: toCreate.length === 1 ? "New fee charged" : "New fees charged",
          message: `${toCreate.map((row) => row.name).join(", ")} (MWK ${total.toLocaleString("en-GB")} in total) ${toCreate.length === 1 ? "was" : "were"} added to your fee account.`,
          type: "WORKFLOW",
          entityType: "fee-account",
          href: "/portal/student/fees",
        });
      }
    }

    return toCreate;
  },

  async remove(id: string) {
    const existing = await prisma.feeStructure.findUnique({
      where: { id },
      select: {
        id: true,
        _count: {
          select: { accounts: true },
        },
      },
    });

    if (!existing) {
      throw new AppError(
        404,
        "FEE_STRUCTURE_NOT_FOUND",
        "Fee structure not found",
      );
    }

    if (existing._count.accounts > 0) {
      throw new AppError(
        409,
        "FEE_STRUCTURE_IN_USE",
        "This fee structure has student accounts and cannot be deleted. Deactivate it instead.",
      );
    }

    await prisma.feeStructure.delete({ where: { id } });
  },
};
