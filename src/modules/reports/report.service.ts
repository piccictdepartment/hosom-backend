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

export async function getAdministrationReport(period: ReportPeriod) {
  const createdAt = createdAtFilter(period);
  const [staffStatuses, staffDepartments, staffAccounts, recordsByStatus, recordsByCategory, approvalActions, requisitions, keptDocuments, events, announcements] = await Promise.all([
    prisma.staffProfile.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.staffProfile.groupBy({ by: ["department"], _count: { _all: true }, orderBy: { department: "asc" } }),
    prisma.user.count({ where: { role: { not: "STUDENT" } } }),
    prisma.record.groupBy({ by: ["status"], where: createdAt ? { createdAt } : {}, _count: { _all: true } }),
    prisma.record.groupBy({ by: ["category"], where: createdAt ? { createdAt } : {}, _count: { _all: true } }),
    prisma.recordApprovalLog.groupBy({ by: ["action"], where: createdAt ? { createdAt } : {}, _count: { _all: true } }),
    prisma.requisition.groupBy({ by: ["status"], where: createdAt ? { createdAt } : {}, _count: { _all: true }, _sum: { amount: true, amountPaid: true } }),
    prisma.recordDocument.count({ where: { kept: true, ...(createdAt ? { createdAt } : {}) } }),
    prisma.institutionalEvent.groupBy({ by: ["status"], where: createdAt ? { createdAt } : {}, _count: { _all: true } }),
    prisma.announcement.groupBy({ by: ["status"], where: createdAt ? { createdAt } : {}, _count: { _all: true } }),
  ]);

  const counts = <T extends GroupedCount>(rows: T[], key: (row: T) => string) =>
    rows.map((row) => ({ label: key(row).replaceAll("_", " "), value: groupCount(row) }));
  const total = (rows: GroupedCount[]) => rows.reduce((sum, row) => sum + groupCount(row), 0);
  const profiles = total(staffStatuses);

  return {
    generatedAt: new Date().toISOString(),
    period,
    summary: {
      staffAccounts,
      staffProfiles: profiles,
      missingProfiles: Math.max(0, staffAccounts - profiles),
      records: total(recordsByStatus),
      approvalActions: total(approvalActions),
      requisitions: total(requisitions),
      keptDocuments,
      events: total(events),
      announcements: total(announcements),
      requestedAmount: requisitions.reduce((sum, row) => sum + Number(row._sum.amount ?? 0), 0),
      paidAmount: requisitions.reduce((sum, row) => sum + Number(row._sum.amountPaid ?? 0), 0),
    },
    charts: {
      staffStatuses: counts(staffStatuses, (row) => row.status),
      staffDepartments: counts(staffDepartments, (row) => row.department),
      recordStatuses: counts(recordsByStatus, (row) => row.status),
      recordCategories: counts(recordsByCategory, (row) => row.category),
      approvalActions: counts(approvalActions, (row) => row.action),
      requisitionStatuses: requisitions.map((row) => ({ label: row.status.replaceAll("_", " "), value: groupCount(row), requestedAmount: Number(row._sum.amount ?? 0), paidAmount: Number(row._sum.amountPaid ?? 0) })),
      eventStatuses: counts(events, (row) => row.status),
      announcementStatuses: counts(announcements, (row) => row.status),
    },
  };
}
