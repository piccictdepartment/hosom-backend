import { notifyLater } from "../notifications/notification.service.js";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { z } from "zod";
import { ensureCatalogueProgram, syncCatalogueProgram } from "./catalogueLink.service.js";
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

    // Every offering is linked to a school catalogue programme so it can be offered in academic years.
    const created = await prisma.$transaction(async (tx) => {
      const referenceProgramId =
        input.referenceProgramId ??
        (await ensureCatalogueProgram(tx, {
          code: input.code,
          name: input.name,
          awardType: input.awardType,
          duration: input.duration ?? null,
          description: input.description ?? null,
          isActive: input.isActive ?? true,
        }));
      return tx.hopProgram.create({
        data: {
          ...input,
          referenceProgramId,
          createdById: userId,
        },
        include: hopProgramInclude,
      });
    });
    const note = { title: "New programme added", message: `Head of Programs added ${created.code} ${created.name} to the programme catalogue.`, entityType: "programme", entityId: created.id };
    notifyLater({ roles: ["HEAD_OF_HOSOM"], except: [userId] }, { ...note, href: "/portal/head-of-hosom/academic-years" });
    notifyLater({ roles: ["DIRECTOR"], except: [userId] }, { ...note, href: "/portal/director/programmes" });
    notifyLater({ roles: ["SECRETARIAT"], except: [userId] }, { ...note, href: "/portal/secretariat/overview" });
    return created;
  },

  async update(
    id: string,
    input: z.infer<typeof updateHopProgramSchema>["body"],
  ) {
    const current = await prisma.hopProgram.findUnique({ where: { id } });
    if (!current) {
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

    return prisma.$transaction(async (tx) => {
      const updated = await tx.hopProgram.update({ where: { id }, data: input });
      // Unlinking is not allowed: an offering always keeps a catalogue programme.
      if (!updated.referenceProgramId) {
        await tx.hopProgram.update({ where: { id }, data: { referenceProgramId: await ensureCatalogueProgram(tx, updated) } });
      } else if (updated.referenceProgramId === current.referenceProgramId) {
        await syncCatalogueProgram(tx, updated.referenceProgramId, current.code, updated);
      }
      return tx.hopProgram.findUniqueOrThrow({ where: { id }, include: hopProgramInclude });
    }).then((updated) => {
      if (input.isActive !== undefined && input.isActive !== current.isActive) {
        const note = { title: updated.isActive ? "Programme reopened" : "Programme retired", message: `${updated.code} ${updated.name} is now ${updated.isActive ? "active" : "inactive"} in the programme catalogue.`, entityType: "programme", entityId: id };
        notifyLater({ roles: ["HEAD_OF_HOSOM"] }, { ...note, href: "/portal/head-of-hosom/academic-years" });
        notifyLater({ roles: ["DIRECTOR"] }, { ...note, href: "/portal/director/programmes" });
        notifyLater({ roles: ["SECRETARIAT"] }, { ...note, href: "/portal/secretariat/overview" });
      }
      return updated;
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
