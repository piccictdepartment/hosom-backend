import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import type { Role } from "../../generated/prisma/client.js";
import { apiMounts } from "../../routes/index.js";
import { ALL_ROLES, collectEndpoints, domainOf } from "./permissions.js";

const DAY = 24 * 3600_000;

export const ROLE_PROFILES: Record<Role, { label: string; description: string }> = {
  STUDENT: { label: "Student", description: "Studies enrolled courses: materials, live classes, assignments, fees and results." },
  LECTURER: { label: "Lecturer", description: "Teaches assigned course offerings: materials, live classes, assignments and marking." },
  SECRETARIAT: { label: "Secretariat", description: "Student administration: applications, admissions, enrolment and records." },
  FINANCE: { label: "Finance", description: "Fee structures, student accounts, payments, receipts and balances." },
  ADMINISTRATION: { label: "Administration", description: "Institutional operations: approvals, staff, records and user accounts." },
  HEAD_OF_PROGRAMS: { label: "Head of Programs", description: "Academic leadership: programmes, course offerings, lecturer assignment and approvals." },
  HEAD_OF_HOSOM: { label: "Head of HOSOM", description: "School leadership and oversight across departments." },
  DIRECTOR: { label: "Director / Chancellor", description: "Executive oversight: approvals, performance, finance and certificates." },
  MEDIA: { label: "ICT / Media", description: "Learning media and course resources." },
  SYSTEM_ADMIN: { label: "System Administrator", description: "Platform administration: accounts, security, settings, backups and audit." },
};

const DOMAIN_LABELS: Record<string, string> = {
  auth: "Sign-in & own account",
  users: "User accounts",
  programs: "Programmes",
  courses: "Courses & offerings",
  "hop-programs": "Programme proposals (HoP)",
  "hop-courses": "Course proposals (HoP)",
  enrollments: "Enrolment",
  students: "Student records",
  materials: "Learning materials",
  assignments: "Assignments",
  submissions: "Submissions & marking",
  payments: "Fees & payments",
  admissions: "Admissions",
  "live-classes": "Live classes",
  lecturers: "Lecturers",
  "academic-periods": "Academic periods",
  "academic-years": "Academic years & programmes",
  learning: "Student learning space",
  uploads: "Protected files",
  records: "Institutional records",
  "audit-logs": "Audit trail",
  admin: "System administration",
};

const membersSchema = z.object({ params: z.object({ role: z.enum(ALL_ROLES as [Role, ...Role[]]) }) });
const reassignSchema = z.object({
  body: z
    .object({
      userIds: z.array(z.uuid()).min(1).max(100),
      role: z.enum(ALL_ROLES as [Role, ...Role[]]),
    })
    .strict(),
});

const overview: RequestHandler = async (_req, res) => {
  const since = new Date(Date.now() - 30 * DAY);
  const [totals, active, recent] = await Promise.all([
    prisma.user.groupBy({ by: ["role"], _count: { _all: true } }),
    prisma.user.groupBy({ by: ["role"], where: { isActive: true }, _count: { _all: true } }),
    prisma.user.groupBy({ by: ["role"], where: { loggedInAt: { gte: since } }, _count: { _all: true } }),
  ]);
  const count = (rows: typeof totals, role: Role) => rows.find((row) => row.role === role)?._count._all ?? 0;

  const endpoints = collectEndpoints(apiMounts);
  const domains = [...new Set(endpoints.map((endpoint) => domainOf(endpoint.path)))];
  const matrix = domains.map((domain) => {
    const inDomain = endpoints.filter((endpoint) => domainOf(endpoint.path) === domain);
    const reads = inDomain.filter((endpoint) => endpoint.method === "GET");
    const writes = inDomain.filter((endpoint) => endpoint.method !== "GET");
    const access = Object.fromEntries(
      ALL_ROLES.map((role) => {
        const read = reads.filter((endpoint) => endpoint.access === "public" || endpoint.roles.includes(role)).length;
        const write = writes.filter((endpoint) => endpoint.access === "public" || endpoint.roles.includes(role)).length;
        const allowed = read + write;
        const level = allowed === 0 ? "none" : allowed === inDomain.length ? "full" : write > 0 ? "manage" : "view";
        return [role, { read, write, level }];
      }),
    );
    return {
      domain,
      label: DOMAIN_LABELS[domain] ?? domain,
      endpoints: inDomain.length,
      reads: reads.length,
      writes: writes.length,
      access,
    };
  });

  sendSuccess(res, {
    roles: ALL_ROLES.map((role) => ({
      role,
      ...ROLE_PROFILES[role],
      users: count(totals, role),
      active: count(active, role),
      signedInLast30Days: count(recent, role),
      endpoints: endpoints.filter((endpoint) => endpoint.access === "roles" && endpoint.roles.includes(role)).length,
    })),
    matrix,
    endpoints: endpoints.map((endpoint) => ({ ...endpoint, domain: domainOf(endpoint.path) })),
    totals: {
      endpoints: endpoints.length,
      public: endpoints.filter((endpoint) => endpoint.access === "public").length,
      signedIn: endpoints.filter((endpoint) => endpoint.access === "signed-in").length,
      roleRestricted: endpoints.filter((endpoint) => endpoint.access === "roles").length,
    },
  });
};

const members: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof membersSchema>;
  const users = await prisma.user.findMany({
    where: { role: params.role },
    select: { id: true, firstName: true, surname: true, email: true, isActive: true, loggedInAt: true },
    orderBy: [{ surname: "asc" }, { firstName: "asc" }],
    take: 500,
  });
  sendSuccess(res, users);
};

/**
 * Moves staff accounts to another staff role. Student accounts carry academic
 * records, so they never move in or out of the Student role here.
 */
const reassign: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof reassignSchema>;
  if (body.role === "STUDENT") throw new AppError(400, "STUDENT_ROLE_LOCKED", "Accounts cannot be moved into the Student role here");
  if (body.userIds.includes(req.user!.id)) throw new AppError(400, "CANNOT_CHANGE_OWN_ROLE", "You cannot change your own role");

  const users = await prisma.user.findMany({ where: { id: { in: body.userIds } }, select: { id: true, role: true } });
  if (users.length !== body.userIds.length) throw new AppError(404, "USER_NOT_FOUND", "One or more users were not found");
  if (users.some((user) => user.role === "STUDENT")) {
    throw new AppError(400, "STUDENT_ROLE_LOCKED", "Student accounts cannot be moved to a staff role here");
  }
  const { count } = await prisma.user.updateMany({ where: { id: { in: body.userIds } }, data: { role: body.role } });
  sendSuccess(res, { updated: count, role: body.role });
};

export const rolesRouter = Router();
rolesRouter.use(authenticate, authorize("SYSTEM_ADMIN"));
rolesRouter.get("/", overview);
rolesRouter.get("/:role/members", validate(membersSchema), members);
rolesRouter.post("/reassign", validate(reassignSchema), reassign);
