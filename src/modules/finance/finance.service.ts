import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type {
  FinanceDocumentCategory,
  FinanceDocumentStatus,
  FinanceReportCategory,
  Prisma,
} from "../../generated/prisma/client.js";
import { feeService } from "../payments/fee.service.js";
import { storageService } from "../../integrations/storage/storage.service.js";

type Period = { from?: string; to?: string };

function periodFilter(period: Period) {
  const range: { gte?: Date; lte?: Date } = {};
  if (period.from) range.gte = new Date(`${period.from}T00:00:00.000Z`);
  if (period.to) range.lte = new Date(`${period.to}T23:59:59.999Z`);
  return Object.keys(range).length ? range : undefined;
}

function numberValue(value: unknown) {
  return Number(value ?? 0);
}

export async function listDocuments(query: {
  category?: FinanceDocumentCategory;
  status: FinanceDocumentStatus;
  search?: string;
  page: number;
  limit: number;
}) {
  const search = query.search?.trim();
  const where: Prisma.FinanceDocumentWhereInput = {
    status: query.status,
    ...(query.category ? { category: query.category } : {}),
    ...(search
      ? {
          OR: [
            { title: { contains: search } },
            { description: { contains: search } },
            { originalName: { contains: search } },
          ],
        }
      : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.financeDocument.findMany({
      where,
      include: {
        uploadedBy: {
          select: { id: true, firstName: true, surname: true },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.financeDocument.count({ where }),
  ]);
  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function createDocument(
  input: {
    title: string;
    description?: string | null;
    category: FinanceDocumentCategory;
  },
  file: Express.Multer.File,
  uploadedById: string,
) {
  const stored = await storageService.saveFile(file, "finance");
  try {
    return await prisma.financeDocument.create({
      data: {
        title: input.title,
        description: input.description || null,
        category: input.category,
        originalName: stored.fileName,
        storageKey: stored.storageKey,
        mimeType: file.mimetype,
        sizeBytes: file.size,
        uploadedById,
      },
      include: {
        uploadedBy: {
          select: { id: true, firstName: true, surname: true },
        },
      },
    });
  } catch (error) {
    await storageService.deleteFile(stored.storageKey);
    throw error;
  }
}

export async function setDocumentStatus(
  id: string,
  status: FinanceDocumentStatus,
) {
  const document = await prisma.financeDocument.findUnique({ where: { id } });
  if (!document) {
    throw new AppError(404, "FINANCE_DOCUMENT_NOT_FOUND", "Finance document not found");
  }
  return prisma.financeDocument.update({
    where: { id },
    data: {
      status,
      archivedAt: status === "ARCHIVED" ? new Date() : null,
    },
    include: {
      uploadedBy: {
        select: { id: true, firstName: true, surname: true },
      },
    },
  });
}

export async function getDocumentFile(id: string) {
  const document = await prisma.financeDocument.findUnique({
    where: { id },
    select: { originalName: true, mimeType: true, storageKey: true },
  });
  if (!document) {
    throw new AppError(404, "FINANCE_DOCUMENT_NOT_FOUND", "Finance document not found");
  }
  const stored = await storageService.open(document.storageKey);
  return { ...document, stored };
}

async function buildReport(category: FinanceReportCategory, period: Period) {
  const createdAt = periodFilter(period);
  const paidAt = createdAt;

  if (category === "BALANCES") {
    await feeService.refreshOverdueAccounts();
    const groups = await prisma.studentFeeAccount.groupBy({
      by: ["status"],
      where: createdAt ? { createdAt } : {},
      _count: { _all: true },
      _sum: { amountDue: true, amountPaid: true, balance: true },
    });
    const summary = groups.reduce(
      (total, row) => ({
        accounts: total.accounts + row._count._all,
        due: total.due + numberValue(row._sum.amountDue),
        paid: total.paid + numberValue(row._sum.amountPaid),
        balance: total.balance + numberValue(row._sum.balance),
      }),
      { accounts: 0, due: 0, paid: 0, balance: 0 },
    );
    return {
      generatedAt: new Date().toISOString(),
      category,
      period,
      summary,
      charts: {
        accountStatuses: groups.map((row) => ({
          label: row.status.replaceAll("_", " "),
          count: row._count._all,
          balance: numberValue(row._sum.balance),
        })),
      },
    };
  }

  if (category === "REQUISITIONS") {
    const groups = await prisma.requisition.groupBy({
      by: ["status"],
      where: {
        requiresPayment: true,
        ...(createdAt ? { createdAt } : {}),
      },
      _count: { _all: true },
      _sum: { amount: true, amountPaid: true },
    });
    const summary = groups.reduce(
      (total, row) => ({
        requests: total.requests + row._count._all,
        requested: total.requested + numberValue(row._sum.amount),
        paid: total.paid + numberValue(row._sum.amountPaid),
      }),
      { requests: 0, requested: 0, paid: 0 },
    );
    return {
      generatedAt: new Date().toISOString(),
      category,
      period,
      summary,
      charts: {
        requisitionStatuses: groups.map((row) => ({
          label: row.status.replaceAll("_", " "),
          count: row._count._all,
          requested: numberValue(row._sum.amount),
          paid: numberValue(row._sum.amountPaid),
        })),
      },
    };
  }

  const payments = await prisma.feePayment.findMany({
    where: {
      status: "CONFIRMED",
      ...(paidAt ? { paidAt } : {}),
    },
    select: {
      amount: true,
      method: true,
      paidAt: true,
      receipt: { select: { category: true } },
    },
    orderBy: { paidAt: "asc" },
  });
  const total = payments.reduce((sum, payment) => sum + numberValue(payment.amount), 0);
  const groups = new Map<string, { count: number; amount: number }>();
  for (const payment of payments) {
    const label = category === "PAYMENT_METHODS"
      ? payment.method.replaceAll("_", " ")
      : (payment.receipt?.category ?? "OTHER").replaceAll("_", " ");
    const group = groups.get(label) ?? { count: 0, amount: 0 };
    group.count += 1;
    group.amount += numberValue(payment.amount);
    groups.set(label, group);
  }
  return {
    generatedAt: new Date().toISOString(),
    category,
    period,
    summary: {
      payments: payments.length,
      collected: total,
      average: payments.length ? total / payments.length : 0,
    },
    charts: {
      breakdown: [...groups.entries()].map(([label, values]) => ({
        label,
        ...values,
      })),
    },
  };
}

export async function getReportSummary(category: FinanceReportCategory, period: Period) {
  return buildReport(category, period);
}

export async function listReports(query: {
  category?: FinanceReportCategory;
  page: number;
  limit: number;
}) {
  const where = query.category ? { category: query.category } : {};
  const [items, total] = await prisma.$transaction([
    prisma.financeReport.findMany({
      where,
      include: {
        generatedBy: { select: { id: true, firstName: true, surname: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.financeReport.count({ where }),
  ]);
  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function saveReport(input: {
  title: string;
  category: FinanceReportCategory;
  from?: string;
  to?: string;
}, generatedById: string) {
  const period = { from: input.from, to: input.to };
  const data = await buildReport(input.category, period);
  return prisma.financeReport.create({
    data: {
      title: input.title,
      category: input.category,
      periodFrom: input.from ? new Date(`${input.from}T00:00:00.000Z`) : null,
      periodTo: input.to ? new Date(`${input.to}T23:59:59.999Z`) : null,
      data: data as Prisma.InputJsonValue,
      generatedById,
    },
    include: {
      generatedBy: { select: { id: true, firstName: true, surname: true } },
    },
  });
}
