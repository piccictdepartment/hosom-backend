import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { z } from "zod";
import type {
  createHopProgramSchema,
  listHopProgramsSchema,
  updateHopProgramSchema,
} from "./hopProgram.validation.js";

const hopProgramInclude = {
  courses: {
    orderBy: { code: "asc" as const },
  },
  referenceProgram: {
    select: { id: true, code: true, name: true },
  },
  _count: {
    select: { courses: true, intakePrograms: true },
  },
};

export const hopProgramService = {
  list(query: z.infer<typeof listHopProgramsSchema>["query"]) {
    return prisma.hopProgram.findMany({
      where: {
        ...(query.active ? { isActive: query.active === "true" } : {}),
        ...(query.search
          ? {
              OR: [
                { code: { contains: query.search } },
                { name: { contains: query.search } },
              ],
            }
          : {}),
      },
      include: hopProgramInclude,
      orderBy: { name: "asc" },
    });
  },

  async getById(id: string) {
    const program = await prisma.hopProgram.findUnique({
      where: { id },
      include: hopProgramInclude,
    });
    if (!program) {
      throw new AppError(404, "HOP_PROGRAM_NOT_FOUND", "Head of Programs programme not found");
    }
    return program;
  },

  async create(
    input: z.infer<typeof createHopProgramSchema>["body"],
    userId: string,
  ) {
    if (input.referenceProgramId) {
      const ref = await prisma.program.findUnique({
        where: { id: input.referenceProgramId },
        select: { id: true },
      });
      if (!ref) {
        throw new AppError(404, "REFERENCE_PROGRAM_NOT_FOUND", "Reference programme definition not found");
      }
    }

    return prisma.hopProgram.create({
      data: {
        ...input,
        createdById: userId,
      },
      include: hopProgramInclude,
    });
  },

  async update(
    id: string,
    input: z.infer<typeof updateHopProgramSchema>["body"],
  ) {
    if (!(await prisma.hopProgram.findUnique({ where: { id }, select: { id: true } }))) {
      throw new AppError(404, "HOP_PROGRAM_NOT_FOUND", "Head of Programs programme not found");
    }

    if (input.referenceProgramId) {
      const ref = await prisma.program.findUnique({
        where: { id: input.referenceProgramId },
        select: { id: true },
      });
      if (!ref) {
        throw new AppError(404, "REFERENCE_PROGRAM_NOT_FOUND", "Reference programme definition not found");
      }
    }

    return prisma.hopProgram.update({
      where: { id },
      data: input,
      include: hopProgramInclude,
    });
  },

  async remove(id: string) {
    const program = await prisma.hopProgram.findUnique({
      where: { id },
      select: { id: true, _count: { select: { intakePrograms: true } } },
    });
    if (!program) {
      throw new AppError(404, "HOP_PROGRAM_NOT_FOUND", "Head of Programs programme not found");
    }
    if (program._count.intakePrograms > 0) {
      throw new AppError(
        409,
        "HOP_PROGRAM_IN_USE",
        "Cannot delete a programme that is linked to an intake",
      );
    }
    await prisma.hopProgram.delete({ where: { id } });
  },
};
