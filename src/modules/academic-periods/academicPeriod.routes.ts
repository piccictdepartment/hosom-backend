import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";

const uuid = z.uuid();
const optionalDate = z.string().pipe(z.coerce.date()).optional().nullable();

const periodFields = {
  name: z.string().trim().min(2).max(100),
  academicYear: z.string().trim().regex(/^\d{4}(\/\d{4})?$/, "Use a year such as 2026 or 2026/2027"),
  semester: z.string().trim().min(1).max(40),
  startDate: optionalDate,
  endDate: optionalDate,
  isCurrent: z.boolean().optional(),
};

const idSchema = z.object({ params: z.object({ id: uuid }) });
const createSchema = z.object({ body: z.object(periodFields).strict() });
const updateSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      name: periodFields.name.optional(),
      academicYear: periodFields.academicYear.optional(),
      semester: periodFields.semester.optional(),
      startDate: optionalDate,
      endDate: optionalDate,
      isCurrent: z.boolean().optional(),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" }),
});

const periodInclude = {
  _count: { select: { courses: true, enrollments: true, programEnrollments: true, liveClasses: true, yearClasses: true } },
} as const;

function assertDateRange(startDate?: Date | null, endDate?: Date | null) {
  if (startDate && endDate && endDate <= startDate) {
    throw new AppError(400, "INVALID_DATE_RANGE", "The end date must be after the start date");
  }
}

async function requirePeriod(id: string) {
  const period = await prisma.academicPeriod.findUnique({ where: { id }, include: periodInclude });
  if (!period) throw new AppError(404, "ACADEMIC_PERIOD_NOT_FOUND", "Academic period not found");
  return period;
}

const list: RequestHandler = async (_req, res) => {
  const periods = await prisma.academicPeriod.findMany({
    include: periodInclude,
    orderBy: [{ isCurrent: "desc" }, { academicYear: "desc" }, { startDate: "desc" }, { name: "asc" }],
  });
  sendSuccess(res, periods);
};

const current: RequestHandler = async (_req, res) => {
  const period = await prisma.academicPeriod.findFirst({ where: { isCurrent: true }, include: periodInclude });
  if (!period) throw new AppError(404, "NO_CURRENT_PERIOD", "No academic period is marked as current");
  sendSuccess(res, period);
};

const getById: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  sendSuccess(res, await requirePeriod(params.id));
};

const create: RequestHandler = async (_req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createSchema>;
  assertDateRange(body.startDate, body.endDate);
  const period = await prisma.$transaction(async (tx) => {
    if (body.isCurrent) await tx.academicPeriod.updateMany({ data: { isCurrent: false } });
    return tx.academicPeriod.create({ data: body, include: periodInclude });
  });
  sendSuccess(res, period, 201);
};

const update: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateSchema>;
  const existing = await requirePeriod(params.id);
  assertDateRange(
    body.startDate === undefined ? existing.startDate : body.startDate,
    body.endDate === undefined ? existing.endDate : body.endDate,
  );
  const period = await prisma.$transaction(async (tx) => {
    if (body.isCurrent) await tx.academicPeriod.updateMany({ where: { id: { not: params.id } }, data: { isCurrent: false } });
    return tx.academicPeriod.update({ where: { id: params.id }, data: body, include: periodInclude });
  });
  sendSuccess(res, period);
};

const setCurrent: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  await requirePeriod(params.id);
  await prisma.$transaction([
    prisma.academicPeriod.updateMany({ where: { id: { not: params.id } }, data: { isCurrent: false } }),
    prisma.academicPeriod.update({ where: { id: params.id }, data: { isCurrent: true } }),
  ]);
  sendSuccess(res, await requirePeriod(params.id));
};

const remove: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof idSchema>;
  const period = await requirePeriod(params.id);
  const linked = Object.values(period._count).reduce((sum, value) => sum + value, 0);
  const feeStructures = await prisma.feeStructure.count({ where: { academicPeriodId: params.id } });
  if (linked + feeStructures > 0) {
    throw new AppError(409, "ACADEMIC_PERIOD_IN_USE", "This academic period already has courses, enrolments or fees linked to it");
  }
  await prisma.academicPeriod.delete({ where: { id: params.id } });
  res.status(204).end();
};

const managers = ["HEAD_OF_PROGRAMS", "SECRETARIAT", "ADMINISTRATION", "SYSTEM_ADMIN"] as const;

export const academicPeriodRouter = Router();
academicPeriodRouter.use(authenticate);
academicPeriodRouter.get("/", list);
academicPeriodRouter.get("/current", current);
academicPeriodRouter.get("/:id", validate(idSchema), getById);
academicPeriodRouter.post("/", authorize(...managers), validate(createSchema), create);
academicPeriodRouter.patch("/:id", authorize(...managers), validate(updateSchema), update);
academicPeriodRouter.post("/:id/set-current", authorize(...managers), validate(idSchema), setCurrent);
academicPeriodRouter.delete("/:id", authorize(...managers), validate(idSchema), remove);
