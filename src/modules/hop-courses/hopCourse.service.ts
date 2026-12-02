import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { z } from "zod";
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
    select: { id: true, code: true, title: true },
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

    return prisma.hopCourse.create({
      data: {
        ...input,
        createdById: userId,
      },
      include: hopCourseInclude,
    });
  },

  async update(
    id: string,
    input: z.infer<typeof updateHopCourseSchema>["body"],
  ) {
    if (!(await prisma.hopCourse.findUnique({ where: { id }, select: { id: true } }))) {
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

    return prisma.hopCourse.update({
      where: { id },
      data: input,
      include: hopCourseInclude,
    });
  },

  async remove(id: string) {
    if (!(await prisma.hopCourse.findUnique({ where: { id }, select: { id: true } }))) {
      throw new AppError(404, "HOP_COURSE_NOT_FOUND", "Head of Programs course not found");
    }
    await prisma.hopCourse.delete({ where: { id } });
  },
};
