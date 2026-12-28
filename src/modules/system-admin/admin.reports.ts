import type { RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { dailyActivity, uploadUsageByCategory } from "./admin.overview.js";
import { ALL_ROLES } from "./permissions.js";
import { ROLE_PROFILES } from "./admin.roles.js";

const DAY = 24 * 3600_000;

export const reportsSchema = z.object({
  query: z.object({ days: z.coerce.number().int().min(7).max(180).default(30) }),
});

/** Every report the System Reports page offers, built from live records. */
export const reports: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof reportsSchema>;
  const since = new Date(Date.now() - query.days * DAY);

  const [users, signIns, activityByResource, topActorsRaw, programs, periods, storage, backups, integrations, staffByDept] = await Promise.all([
    prisma.user.findMany({ select: { role: true, isActive: true, loggedInAt: true, createdAt: true } }),
    dailyActivity(query.days),
    prisma.auditLog.groupBy({
      by: ["resource", "outcome"],
      where: { createdAt: { gte: since }, action: { not: "SIGN_IN" } },
      _count: { _all: true },
    }),
    prisma.auditLog.groupBy({
      by: ["actorId"],
      where: { createdAt: { gte: since }, actorId: { not: null } },
      _count: { _all: true },
      orderBy: { _count: { actorId: "desc" } },
      take: 10,
    }),
    prisma.program.findMany({
      select: {
        code: true,
        name: true,
        isActive: true,
        _count: { select: { courses: true, programEnrollments: true } },
        courses: { select: { _count: { select: { enrollments: true } } } },
      },
      orderBy: { code: "asc" },
    }),
    prisma.academicPeriod.findMany({
      select: { name: true, academicYear: true, isCurrent: true, _count: { select: { courses: true, enrollments: true, programEnrollments: true, liveClasses: true } } },
      orderBy: [{ academicYear: "desc" }, { name: "asc" }],
    }),
    uploadUsageByCategory(),
    prisma.systemBackup.findMany({ orderBy: { createdAt: "desc" }, take: 20, select: { createdAt: true, status: true, sizeBytes: true, rowCount: true, verifiedOk: true } }),
    prisma.integration.findMany({ select: { name: true, category: true, provider: true, status: true, lastCheckedAt: true, lastCheckOk: true }, orderBy: { name: "asc" } }),
    prisma.staffProfile.groupBy({ by: ["department", "status"], _count: { _all: true } }),
  ]);

  const actors = await prisma.user.findMany({
    where: { id: { in: topActorsRaw.map((row) => row.actorId!).filter(Boolean) } },
    select: { id: true, firstName: true, surname: true, email: true, role: true },
  });

  const recentCutoff = Date.now() - query.days * DAY;
  const accounts = ALL_ROLES.map((role) => {
    const rows = users.filter((user) => user.role === role);
    return {
      role: ROLE_PROFILES[role].label,
      total: rows.length,
      active: rows.filter((user) => user.isActive).length,
      inactive: rows.filter((user) => !user.isActive).length,
      signedInRecently: rows.filter((user) => user.loggedInAt && user.loggedInAt.getTime() >= recentCutoff).length,
      neverSignedIn: rows.filter((user) => !user.loggedInAt).length,
      createdRecently: rows.filter((user) => user.createdAt.getTime() >= recentCutoff).length,
    };
  });

  const resources = new Map<string, { resource: string; success: number; failure: number; denied: number; total: number }>();
  for (const row of activityByResource) {
    const entry = resources.get(row.resource) ?? { resource: row.resource, success: 0, failure: 0, denied: 0, total: 0 };
    const count = row._count._all;
    if (row.outcome === "SUCCESS") entry.success += count;
    else if (row.outcome === "DENIED") entry.denied += count;
    else entry.failure += count;
    entry.total += count;
    resources.set(row.resource, entry);
  }

  const departments = new Map<string, Record<string, number | string>>();
  for (const row of staffByDept) {
    const entry = departments.get(row.department) ?? { department: row.department, ACTIVE: 0, ON_LEAVE: 0, SUSPENDED: 0, EXITED: 0, total: 0 };
    entry[row.status] = (Number(entry[row.status]) || 0) + row._count._all;
    entry.total = Number(entry.total) + row._count._all;
    departments.set(row.department, entry);
  }

  sendSuccess(res, {
    generatedAt: new Date(),
    days: query.days,
    accounts,
    signIns,
    activity: [...resources.values()].sort((a, b) => b.total - a.total),
    topActors: topActorsRaw.map((row) => {
      const actor = actors.find((user) => user.id === row.actorId);
      return {
        name: actor ? `${actor.firstName} ${actor.surname}` : "Deleted user",
        email: actor?.email ?? "",
        role: actor ? ROLE_PROFILES[actor.role].label : "",
        events: row._count._all,
      };
    }),
    academic: programs.map((program) => ({
      code: program.code,
      name: program.name,
      status: program.isActive ? "Active" : "Inactive",
      courses: program._count.courses,
      programEnrolments: program._count.programEnrollments,
      courseEnrolments: program.courses.reduce((sum, course) => sum + course._count.enrollments, 0),
    })),
    periods: periods.map((period) => ({
      period: period.name,
      academicYear: period.academicYear,
      current: period.isCurrent ? "Yes" : "",
      offerings: period._count.courses,
      programEnrolments: period._count.programEnrollments,
      courseEnrolments: period._count.enrollments,
      liveClasses: period._count.liveClasses,
    })),
    storage: storage.map((row) => ({ category: row.category, files: row.files, megabytes: Number((row.bytes / (1024 * 1024)).toFixed(2)) })),
    backups: backups.map((row) => ({
      createdAt: row.createdAt,
      status: row.status,
      megabytes: Number((row.sizeBytes / (1024 * 1024)).toFixed(2)),
      rows: row.rowCount,
      verified: row.verifiedOk === null ? "Not verified" : row.verifiedOk ? "Passed" : "Failed",
    })),
    integrations: integrations.map((row) => ({
      name: row.name,
      category: row.category,
      provider: row.provider ?? "",
      status: row.status,
      lastCheck: row.lastCheckedAt ? `${row.lastCheckOk ? "OK" : "Failed"} · ${row.lastCheckedAt.toISOString()}` : "Never",
    })),
    staff: [...departments.values()],
  });
};
