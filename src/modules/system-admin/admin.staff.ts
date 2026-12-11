import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import type { Prisma } from "../../generated/prisma/client.js";

const employmentType = z.enum(["FULL_TIME", "PART_TIME", "CONTRACT", "VOLUNTEER"]);
const staffStatus = z.enum(["ACTIVE", "ON_LEAVE", "SUSPENDED", "EXITED"]);
const optionalText = (max: number) => z.string().trim().max(max).optional().nullable().transform((value) => value || null);
const optionalDate = z.string().pipe(z.coerce.date()).optional().nullable();

const profileFields = {
  staffNumber: z.string().trim().min(2).max(40).optional(),
  department: z.string().trim().min(2).max(100),
  designation: z.string().trim().min(2).max(120),
  employmentType: employmentType.optional(),
  status: staffStatus.optional(),
  startDate: optionalDate,
  officeLocation: optionalText(120),
  phoneExtension: optionalText(20),
  notes: optionalText(2000),
};

const listSchema = z.object({
  query: z.object({
    search: z.string().trim().max(100).optional(),
    department: z.string().trim().max(100).optional(),
    status: z.union([staffStatus, z.literal("NO_PROFILE")]).optional(),
    role: z.string().trim().max(40).optional(),
  }),
});
const createSchema = z.object({ body: z.object({ userId: z.uuid(), ...profileFields }).strict() });
const updateSchema = z.object({
  params: z.object({ id: z.uuid() }),
  body: z
    .object({
      staffNumber: profileFields.staffNumber,
      department: profileFields.department.optional(),
      designation: profileFields.designation.optional(),
      employmentType: employmentType.optional(),
      status: staffStatus.optional(),
      startDate: optionalDate,
      officeLocation: optionalText(120),
      phoneExtension: optionalText(20),
      notes: optionalText(2000),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" }),
});
const idSchema = z.object({ params: z.object({ id: z.uuid() }) });

const userSelect = {
  id: true,
  firstName: true,
  middleName: true,
  surname: true,
  email: true,
  phone: true,
  role: true,
  isActive: true,
  loggedInAt: true,
  createdAt: true,
} as const;

/** Next free number in the HOSOM/STF/0001 sequence. */
async function nextStaffNumber(tx: Prisma.TransactionClient) {
  const rows = await tx.staffProfile.findMany({ where: { staffNumber: { startsWith: "HOSOM/STF/" } }, select: { staffNumber: true } });
  const highest = rows.reduce((max, row) => Math.max(max, Number(row.staffNumber.split("/").pop()) || 0), 0);
  return `HOSOM/STF/${String(highest + 1).padStart(4, "0")}`;
}

function uniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002";
}

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listSchema>;
  const term = query.search?.trim();
  const where: Prisma.UserWhereInput = { role: { not: "STUDENT" } };
  if (query.role) where.role = query.role as never;
  if (term) {
    where.OR = [
      { firstName: { contains: term } },
      { surname: { contains: term } },
      { email: { contains: term } },
      { staffProfile: { is: { staffNumber: { contains: term } } } },
      { staffProfile: { is: { designation: { contains: term } } } },
    ];
  }
  if (query.status === "NO_PROFILE") where.staffProfile = { is: null };
  else if (query.status || query.department) {
    where.staffProfile = {
      is: { ...(query.status ? { status: query.status } : {}), ...(query.department ? { department: query.department } : {}) },
    };
  }

  const [users, departments, allStaff] = await Promise.all([
    prisma.user.findMany({
      where,
      select: { ...userSelect, staffProfile: true },
      orderBy: [{ surname: "asc" }, { firstName: "asc" }],
    }),
    prisma.staffProfile.groupBy({ by: ["department"], _count: { _all: true }, orderBy: { department: "asc" } }),
    prisma.user.findMany({ where: { role: { not: "STUDENT" } }, select: { staffProfile: { select: { status: true } } } }),
  ]);

  const statusCounts = { ACTIVE: 0, ON_LEAVE: 0, SUSPENDED: 0, EXITED: 0, NO_PROFILE: 0 } as Record<string, number>;
  for (const row of allStaff) statusCounts[row.staffProfile?.status ?? "NO_PROFILE"] = (statusCounts[row.staffProfile?.status ?? "NO_PROFILE"] ?? 0) + 1;

  sendSuccess(res, {
    staff: users,
    departments: departments.map((row) => ({ name: row.department, count: row._count._all })),
    summary: { total: allStaff.length, ...statusCounts },
  });
};

const create: RequestHandler = async (_req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createSchema>;
  const user = await prisma.user.findUnique({ where: { id: body.userId }, select: { role: true, staffProfile: { select: { id: true } } } });
  if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found");
  if (user.role === "STUDENT") throw new AppError(400, "NOT_STAFF", "Students cannot have a staff profile");
  if (user.staffProfile) throw new AppError(409, "STAFF_PROFILE_EXISTS", "This user already has a staff profile");

  try {
    const profile = await prisma.$transaction(async (tx) => {
      const { userId, staffNumber, ...rest } = body;
      return tx.staffProfile.create({
        data: { userId, staffNumber: staffNumber ?? (await nextStaffNumber(tx)), ...rest },
        include: { user: { select: userSelect } },
      });
    });
    sendSuccess(res, profile, 201);
  } catch (error) {
    if (uniqueViolation(error)) throw new AppError(409, "STAFF_NUMBER_TAKEN", "That staff number is already in use");
    throw error;
  }
};

const update: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateSchema>;
  const existing = await prisma.staffProfile.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!existing) throw new AppError(404, "STAFF_PROFILE_NOT_FOUND", "Staff profile not found");
  try {
    const profile = await prisma.staffProfile.update({
      where: { id: params.id },
      data: body,
      include: { user: { select: userSelect } },
    });
    sendSuccess(res, profile);
  } catch (error) {
    if (uniqueViolation(error)) throw new AppError(409, "STAFF_NUMBER_TAKEN", "That staff number is already in use");
    throw error;
  }
};

/** Removes the staff details only; the user account is managed on the Users page. */
const remove: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const { count } = await prisma.staffProfile.deleteMany({ where: { id: params.id } });
  if (!count) throw new AppError(404, "STAFF_PROFILE_NOT_FOUND", "Staff profile not found");
  res.status(204).end();
};

export const staffRouter = Router();
staffRouter.use(authenticate, authorize("SYSTEM_ADMIN", "ADMINISTRATION"));
staffRouter.get("/", validate(listSchema), list);
staffRouter.post("/", validate(createSchema), create);
staffRouter.patch("/:id", validate(updateSchema), update);
staffRouter.delete("/:id", validate(idSchema), remove);
