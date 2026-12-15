import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { z } from "zod";
import { catalogueProgramFor, ensureCatalogueCourse, syncCatalogueCourse } from "../hop-programs/catalogueLink.service.js";
import type {
  createHopCourseSchema,
  listHopCoursesSchema,
  updateHopCourseSchema,
} from "./hopCourse.validation.js";

const hopCourseInclude = {
  hopProgram: {
    select: { id: true, code: true, name: true },
  },
  referenceCourse: {
    select: {
      id: true,
      code: true,
      title: true,
      // Where the course is scheduled: academic year, intake and semester.
      yearClasses: {
        select: {
          id: true,
          academicYear: { select: { id: true, name: true, isActive: true, closedAt: true } },
          yearIntake: { select: { id: true, name: true } },
          term: { select: { id: true, semester: true } },
        },
        orderBy: { createdAt: "desc" as const },
        take: 20,
      },
    },
  },
};

export const hopCourseService = {
  list(query: z.infer<typeof listHopCoursesSchema>["query"]) {
    return prisma.hopCourse.findMany({
      where: {
        ...(query.hopProgramId ? { hopProgramId: query.hopProgramId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? {
              OR: [
                { code: { contains: query.search } },
                { title: { contains: query.search } },
              ],
            }
          : {}),
      },
      include: hopCourseInclude,
      orderBy: { code: "asc" },
    });
  },

  async getById(id: string) {
    const course = await prisma.hopCourse.findUnique({
      where: { id },
      include: hopCourseInclude,
    });
    if (!course) {
      throw new AppError(404, "HOP_COURSE_NOT_FOUND", "Head of Programs course not found");
    }
    return course;
  },

  async create(
    input: z.infer<typeof createHopCourseSchema>["body"],
    userId: string,
  ) {
    if (input.hopProgramId) {
      const program = await prisma.hopProgram.findUnique({
        where: { id: input.hopProgramId },
        select: { id: true },
      });
      if (!program) {
        throw new AppError(404, "HOP_PROGRAM_NOT_FOUND", "Target programme not found");
      }
    }

    if (input.referenceCourseId) {
      const ref = await prisma.course.findUnique({
        where: { id: input.referenceCourseId },
        select: { id: true },
      });
      if (!ref) {
        throw new AppError(404, "REFERENCE_COURSE_NOT_FOUND", "Reference course definition not found");
      }
    }

    // Every offering is linked to a school catalogue course (under its programme) so it can be taught in academic years.
    return prisma.$transaction(async (tx) => {
      const referenceCourseId =
        input.referenceCourseId ??
        (await ensureCatalogueCourse(
          tx,
          {
            code: input.code,
            title: input.title,
            description: input.description ?? null,
            credits: input.credits ?? 3,
            status: input.status ?? "ACTIVE",
          },
          await catalogueProgramFor(tx, input.hopProgramId),
        ));
      return tx.hopCourse.create({
        data: {
          ...input,
          referenceCourseId,
          createdById: userId,
        },
        include: hopCourseInclude,
      });
    });
  },

  async update(
    id: string,
    input: z.infer<typeof updateHopCourseSchema>["body"],
  ) {
    const current = await prisma.hopCourse.findUnique({ where: { id } });
    if (!current) {
      throw new AppError(404, "HOP_COURSE_NOT_FOUND", "Head of Programs course not found");
    }

    if (input.hopProgramId) {
      const program = await prisma.hopProgram.findUnique({
        where: { id: input.hopProgramId },
        select: { id: true },
      });
      if (!program) {
        throw new AppError(404, "HOP_PROGRAM_NOT_FOUND", "Target programme not found");
      }
    }

    if (input.referenceCourseId) {
      const ref = await prisma.course.findUnique({
        where: { id: input.referenceCourseId },
        select: { id: true },
      });
      if (!ref) {
        throw new AppError(404, "REFERENCE_COURSE_NOT_FOUND", "Reference course definition not found");
      }
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.hopCourse.update({ where: { id }, data: input });
      const programId = await catalogueProgramFor(tx, updated.hopProgramId);
      if (!updated.referenceCourseId) {
        await tx.hopCourse.update({ where: { id }, data: { referenceCourseId: await ensureCatalogueCourse(tx, updated, programId) } });
      } else if (updated.referenceCourseId === current.referenceCourseId) {
        await syncCatalogueCourse(tx, updated.referenceCourseId, current.code, updated, "hopProgramId" in input ? programId : undefined);
      }
      return tx.hopCourse.findUniqueOrThrow({ where: { id }, include: hopCourseInclude });
    });
  },

  async remove(id: string) {
    if (!(await prisma.hopCourse.findUnique({ where: { id }, select: { id: true } }))) {
      throw new AppError(404, "HOP_COURSE_NOT_FOUND", "Head of Programs course not found");
    }
    await prisma.hopCourse.delete({ where: { id } });
  },
};
