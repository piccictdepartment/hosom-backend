import { prisma } from "../../config/database.js";
import type { Prisma } from "../../generated/prisma/client.js";

type ReportPeriod = { from?: string; to?: string };

function createdAtFilter(period: ReportPeriod) {
  const range: { gte?: Date; lte?: Date } = {};
  if (period.from) range.gte = new Date(`${period.from}T00:00:00.000Z`);
  if (period.to) range.lte = new Date(`${period.to}T23:59:59.999Z`);
  return Object.keys(range).length ? range : undefined;
}

type GroupedCount = { _count?: true | { _all?: number } };

function groupCount(row: GroupedCount) {
  return row._count && typeof row._count === "object" ? row._count._all ?? 0 : 0;
}

export async function getSecretariatReport(period: ReportPeriod) {
  const createdAt = createdAtFilter(period);
  const applicationWhere: Prisma.ApplicationWhereInput = createdAt ? { submittedAt: createdAt } : {};
  const batchWhere: Prisma.AdmissionSelectionBatchWhereInput = createdAt ? { createdAt } : {};
  const requisitionWhere: Prisma.RequisitionWhereInput = createdAt ? { createdAt } : {};
  const [applicationStatuses, admissionBatches, activeStudents, requisitionStatuses, applicationDocuments, institutionalDocuments, requisitionDocuments, paymentReceipts] =
    await Promise.all([
      prisma.application.groupBy({
        by: ["status"],
        where: applicationWhere,
        _count: { _all: true },
      }),
      prisma.admissionSelectionBatch.groupBy({
        by: ["status"],
        where: batchWhere,
        _count: { _all: true },
      }),
      prisma.student.groupBy({
        by: ["program"],
        where: {
          status: "ACTIVE",
          ...(createdAt ? { createdAt } : {}),
        },
        _count: { _all: true },
      }),
      prisma.requisition.groupBy({
        by: ["status"],
        where: requisitionWhere,
        _count: { _all: true },
        _sum: { amount: true, amountPaid: true },
      }),
      prisma.applicationDocument.count({
        where: createdAt ? { uploadedAt: createdAt } : {},
      }),
      prisma.recordDocument.count({
        where: createdAt ? { createdAt } : {},
      }),
      prisma.requisitionDocument.count({
        where: createdAt ? { uploadedAt: createdAt } : {},
      }),
      prisma.requisitionPayment.count({
        where: createdAt ? { paidAt: createdAt, receiptStorageKey: { not: null } } : { receiptStorageKey: { not: null } },
      }),
    ]);

  const totalApplications = applicationStatuses.reduce((sum, row) => sum + groupCount(row), 0);
  const totalBatches = admissionBatches.reduce((sum, row) => sum + groupCount(row), 0);
  const totalActiveStudents = activeStudents.reduce((sum, row) => sum + groupCount(row), 0);
  const totalRequisitions = requisitionStatuses.reduce((sum, row) => sum + groupCount(row), 0);
  const totalRequested = requisitionStatuses.reduce(
    (total, row) => total + Number(row._sum.amount ?? 0),
    0,
  );
  const totalPaid = requisitionStatuses.reduce(
    (total, row) => total + Number(row._sum.amountPaid ?? 0),
    0,
  );

  return {
    generatedAt: new Date().toISOString(),
    period,
    summary: {
      applications: totalApplications,
      admissionBatches: totalBatches,
      activeStudents: totalActiveStudents,
      requisitions: totalRequisitions,
      requestedAmount: totalRequested,
      paidAmount: totalPaid,
    },
    charts: {
      applicationStatuses: applicationStatuses.map((row) => ({
        label: row.status.replaceAll("_", " "),
        value: groupCount(row),
      })),
      admissionBatches: admissionBatches.map((row) => ({
        label: row.status.replaceAll("_", " "),
        value: groupCount(row),
      })),
      activeStudentsByProgramme: activeStudents.map((row) => ({
        label: row.program || "Unassigned programme",
        value: groupCount(row),
      })),
      requisitionStatuses: requisitionStatuses.map((row) => ({
        label: row.status.replaceAll("_", " "),
        value: groupCount(row),
        requestedAmount: Number(row._sum.amount ?? 0),
        paidAmount: Number(row._sum.amountPaid ?? 0),
      })),
    },
    archive: {
      applicationDocuments,
      institutionalDocuments,
      requisitionDocuments,
      paymentReceipts,
    },
  };
}