import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { RequestHandler } from "express";
import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { isEmailEnabled } from "../../integrations/email/mailer.js";
import { ALL_ROLES } from "./permissions.js";
import { settingsService } from "./settings.service.js";

const DAY = 24 * 3600_000;

/** Total bytes and file count under a folder; missing folders count as empty. */
export async function folderUsage(root: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  async function walk(dir: string) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        bytes += (await stat(full)).size;
        files += 1;
      }
    }
  }
  await walk(root);
  return { bytes, files };
}

export async function uploadUsageByCategory() {
  const root = path.resolve(process.cwd(), env.UPLOAD_DIR);
  let entries: string[] = [];
  try {
    entries = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
  return Promise.all(entries.map(async (category) => ({ category, ...(await folderUsage(path.join(root, category))) })));
}

/** Distinct emails currently locked out by repeated failed sign-ins. */
export async function currentLockouts() {
  const threshold = await settingsService.get<number>("security.loginLockoutThreshold");
  if (!threshold) return [];
  const minutes = await settingsService.get<number>("security.loginLockoutMinutes");
  const windowStart = new Date(Date.now() - minutes * 60_000);
  const [failures, unlocks] = await Promise.all([
    prisma.auditLog.findMany({
      where: { action: "SIGN_IN", outcome: "FAILURE", createdAt: { gte: windowStart }, actorEmail: { not: null } },
      select: { actorEmail: true, createdAt: true, ipAddress: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.auditLog.findMany({
      where: { action: "SIGN_IN_UNLOCK", createdAt: { gte: windowStart } },
      select: { actorEmail: true, createdAt: true },
    }),
  ]);
  const unlockedAt = new Map<string, Date>();
  for (const row of unlocks) {
    const previous = unlockedAt.get(row.actorEmail ?? "");
    if (!previous || row.createdAt > previous) unlockedAt.set(row.actorEmail ?? "", row.createdAt);
  }
  const grouped = new Map<string, { email: string; failures: number; lastFailureAt: Date; ipAddresses: Set<string> }>();
  for (const row of failures) {
    const email = row.actorEmail!;
    const unlock = unlockedAt.get(email);
    if (unlock && row.createdAt <= unlock) continue;
    const entry = grouped.get(email) ?? { email, failures: 0, lastFailureAt: row.createdAt, ipAddresses: new Set<string>() };
    entry.failures += 1;
    if (row.ipAddress) entry.ipAddresses.add(row.ipAddress);
    grouped.set(email, entry);
  }
  return [...grouped.values()]
    .filter((entry) => entry.failures >= threshold)
    .map((entry) => ({
      email: entry.email,
      failures: entry.failures,
      lastFailureAt: entry.lastFailureAt,
      unlocksAt: new Date(entry.lastFailureAt.getTime() + minutes * 60_000),
      ipAddresses: [...entry.ipAddresses],
    }));
}

export function activeSessionWhere() {
  const now = new Date();
  return {
    revokedAt: null,
    expiresAt: { gt: now },
    lastUsedAt: { gt: new Date(now.getTime() - env.SESSION_IDLE_TIMEOUT_MS) },
  };
}

type DailyRow = { day: Date | string; events: bigint | number; signins: bigint | number | null; failures: bigint | number | null };

export async function dailyActivity(days: number) {
  const since = new Date(Date.now() - (days - 1) * DAY);
  since.setUTCHours(0, 0, 0, 0);
  const rows = await prisma.$queryRaw<DailyRow[]>`
    SELECT DATE(created_at) AS day,
           COUNT(*) AS events,
           SUM(CASE WHEN action = 'SIGN_IN' AND outcome = 'SUCCESS' THEN 1 ELSE 0 END) AS signins,
           SUM(CASE WHEN outcome <> 'SUCCESS' THEN 1 ELSE 0 END) AS failures
    FROM audit_logs
    WHERE created_at >= ${since}
    GROUP BY DATE(created_at)`;
  const byDay = new Map(
    rows.map((row) => [
      (row.day instanceof Date ? row.day.toISOString() : String(row.day)).slice(0, 10),
      { events: Number(row.events), signIns: Number(row.signins ?? 0), failures: Number(row.failures ?? 0) },
    ]),
  );
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(since.getTime() + index * DAY).toISOString().slice(0, 10);
    return { date, ...(byDay.get(date) ?? { events: 0, signIns: 0, failures: 0 }) };
  });
}

export const overview: RequestHandler = async (_req, res) => {
  const now = Date.now();
  const dbStarted = performance.now();
  await prisma.$queryRaw`SELECT 1`;
  const dbLatencyMs = Math.round(performance.now() - dbStarted);

  const [
    usersByRole,
    activeByRole,
    newUsers30d,
    signedIn7d,
    neverSignedIn,
    activeSessions,
    programs,
    activePrograms,
    courses,
    coursesWithoutLecturer,
    students,
    studentsByStatus,
    currentPeriod,
    failed24h,
    denied24h,
    events24h,
    recentEvents,
    latestBackup,
    backupCount,
    integrationsByStatus,
    staffWithoutProfile,
    mailDrafts,
    maintenance,
    lockouts,
    activity,
    storage,
  ] = await Promise.all([
    prisma.user.groupBy({ by: ["role"], _count: { _all: true } }),
    prisma.user.groupBy({ by: ["role"], where: { isActive: true }, _count: { _all: true } }),
    prisma.user.count({ where: { createdAt: { gte: new Date(now - 30 * DAY) } } }),
    prisma.user.count({ where: { loggedInAt: { gte: new Date(now - 7 * DAY) } } }),
    prisma.user.count({ where: { loggedInAt: null } }),
    prisma.userSession.count({ where: activeSessionWhere() }),
    prisma.program.count(),
    prisma.program.count({ where: { isActive: true } }),
    prisma.course.count(),
    prisma.course.count({ where: { status: "ACTIVE", lecturers: { none: {} } } }),
    prisma.student.count(),
    prisma.student.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.academicPeriod.findFirst({
      where: { isCurrent: true },
      include: { _count: { select: { enrollments: true, courses: true, programEnrollments: true } } },
    }),
    prisma.auditLog.count({ where: { action: "SIGN_IN", outcome: "FAILURE", createdAt: { gte: new Date(now - DAY) } } }),
    prisma.auditLog.count({ where: { outcome: "DENIED", createdAt: { gte: new Date(now - DAY) } } }),
    prisma.auditLog.count({ where: { createdAt: { gte: new Date(now - DAY) } } }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { actor: { select: { id: true, firstName: true, surname: true, role: true } } },
    }),
    prisma.systemBackup.findFirst({ where: { status: "COMPLETED" }, orderBy: { createdAt: "desc" } }),
    prisma.systemBackup.count({ where: { status: "COMPLETED" } }),
    prisma.integration.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.user.count({ where: { role: { not: "STUDENT" }, staffProfile: null } }),
    prisma.mailMessage.count({ where: { status: "DRAFT" } }),
    settingsService.get<boolean>("maintenance.enabled"),
    currentLockouts(),
    dailyActivity(14),
    folderUsage(path.resolve(process.cwd(), env.UPLOAD_DIR)),
  ]);

  const totalUsers = usersByRole.reduce((sum, row) => sum + row._count._all, 0);
  const activeUsers = activeByRole.reduce((sum, row) => sum + row._count._all, 0);
  const roleCounts = ALL_ROLES.map((role) => ({
    role,
    total: usersByRole.find((row) => row.role === role)?._count._all ?? 0,
    active: activeByRole.find((row) => row.role === role)?._count._all ?? 0,
  }));

  const emailConfigured = isEmailEnabled();
  const backupAgeDays = latestBackup ? Math.floor((now - latestBackup.createdAt.getTime()) / DAY) : null;

  // Things an administrator should look at, most important first.
  const attention: { level: "critical" | "warning" | "info"; title: string; detail: string; section: string }[] = [];
  if (maintenance) attention.push({ level: "warning", title: "Maintenance mode is on", detail: "Only system administrators can make changes.", section: "System Settings" });
  if (lockouts.length) attention.push({ level: "critical", title: `${lockouts.length} account${lockouts.length === 1 ? "" : "s"} locked out`, detail: "Repeated failed sign-ins. Review and unlock if legitimate.", section: "Security & Sessions" });
  if (failed24h >= 10) attention.push({ level: "warning", title: `${failed24h} failed sign-ins in 24 hours`, detail: "Check the audit trail for unusual activity.", section: "Audit Trail" });
  if (!currentPeriod) attention.push({ level: "warning", title: "No current academic period", detail: "Live classes and enrolment need a current period.", section: "Academic Setup" });
  if (!latestBackup) attention.push({ level: "warning", title: "No database backup yet", detail: "Create the first backup and download a copy.", section: "Backups" });
  else if (backupAgeDays !== null && backupAgeDays >= 7) attention.push({ level: "warning", title: `Last backup was ${backupAgeDays} days ago`, detail: "Create a fresh backup.", section: "Backups" });
  if (!emailConfigured) attention.push({ level: "info", title: "Email delivery is not configured", detail: "Set the SMTP environment variables to send mail.", section: "Integrations" });
  if (coursesWithoutLecturer) attention.push({ level: "info", title: `${coursesWithoutLecturer} active course${coursesWithoutLecturer === 1 ? "" : "s"} without a lecturer`, detail: "Head of Programs assigns lecturers to course offerings.", section: "Courses" });
  if (staffWithoutProfile) attention.push({ level: "info", title: `${staffWithoutProfile} staff account${staffWithoutProfile === 1 ? "" : "s"} without a staff profile`, detail: "Add department and designation details.", section: "Staff Management" });

  const memory = process.memoryUsage();
  sendSuccess(res, {
    generatedAt: new Date(),
    users: {
      total: totalUsers,
      active: activeUsers,
      inactive: totalUsers - activeUsers,
      newLast30Days: newUsers30d,
      signedInLast7Days: signedIn7d,
      neverSignedIn,
      byRole: roleCounts,
    },
    sessions: { active: activeSessions },
    academic: {
      programs,
      activePrograms,
      courses,
      coursesWithoutLecturer,
      students,
      studentsByStatus: studentsByStatus.map((row) => ({ status: row.status, count: row._count._all })),
      currentPeriod: currentPeriod
        ? {
            id: currentPeriod.id,
            name: currentPeriod.name,
            academicYear: currentPeriod.academicYear,
            enrollments: currentPeriod._count.enrollments,
            programEnrollments: currentPeriod._count.programEnrollments,
            courses: currentPeriod._count.courses,
          }
        : null,
    },
    security: { failedSignIns24h: failed24h, denied24h, events24h, lockouts: lockouts.length },
    activity,
    recentEvents,
    backups: { count: backupCount, latest: latestBackup, ageDays: backupAgeDays },
    integrations: {
      emailConfigured,
      byStatus: integrationsByStatus.map((row) => ({ status: row.status, count: row._count._all })),
    },
    staff: { withoutProfile: staffWithoutProfile },
    mail: { drafts: mailDrafts },
    system: {
      maintenance,
      environment: env.NODE_ENV,
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      memoryMb: Math.round(memory.rss / (1024 * 1024)),
      dbLatencyMs,
      storage,
    },
    attention,
  });
};
