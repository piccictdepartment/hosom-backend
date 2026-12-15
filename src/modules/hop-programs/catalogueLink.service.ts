import { prisma } from "../../config/database.js";
import type { CourseStatus, Prisma } from "../../generated/prisma/client.js";

/**
 * The Head of Programs keeps its own programme and course offerings (HopProgram / HopCourse), while academic years,
 * enrolments and learning use the school catalogue (Program / Course). Each offering is linked to a catalogue entry
 * with the same code, created when missing, so that whatever the Head of Programs creates can be taught in a year.
 */

type Db = Prisma.TransactionClient | typeof prisma;

interface ProgramFields {
  code: string;
  name: string;
  awardType: string;
  duration: string | null;
  description: string | null;
  isActive: boolean;
}

interface CourseFields {
  code: string;
  title: string;
  description: string | null;
  credits: number;
  status: CourseStatus;
}

export function programFields(source: ProgramFields): ProgramFields {
  const { code, name, awardType, duration, description, isActive } = source;
  return { code, name, awardType, duration: duration ?? null, description: description ?? null, isActive };
}

export function courseFields(source: CourseFields): CourseFields {
  const { code, title, description, credits, status } = source;
  return { code, title, description: description ?? null, credits, status };
}

/** Finds or creates the catalogue programme for an offering and returns its id. */
export async function ensureCatalogueProgram(db: Db, fields: ProgramFields) {
  const existing = await db.program.findUnique({ where: { code: fields.code }, select: { id: true } });
  if (existing) return existing.id;
  const created = await db.program.create({ data: programFields(fields), select: { id: true } });
  return created.id;
}

/** Keeps a linked catalogue programme in step with the offering, when they are the same programme (same code). */
export async function syncCatalogueProgram(db: Db, referenceProgramId: string, previousCode: string, fields: ProgramFields) {
  const reference = await db.program.findUnique({ where: { id: referenceProgramId }, select: { code: true } });
  if (!reference || reference.code !== previousCode) return;
  const clash = fields.code !== previousCode && (await db.program.findUnique({ where: { code: fields.code }, select: { id: true } }));
  const data = programFields(fields);
  await db.program.update({ where: { id: referenceProgramId }, data: clash ? { ...data, code: previousCode } : data });
}

/** Finds or creates the catalogue course for an offering, attached to the offering programme's catalogue entry. */
export async function ensureCatalogueCourse(db: Db, fields: CourseFields, programId: string | null) {
  const existing = await db.course.findUnique({ where: { code: fields.code }, select: { id: true, programId: true } });
  if (existing) {
    if (!existing.programId && programId) await db.course.update({ where: { id: existing.id }, data: { programId } });
    return existing.id;
  }
  const created = await db.course.create({ data: { ...courseFields(fields), programId }, select: { id: true } });
  return created.id;
}

/** Keeps a linked catalogue course in step with the offering, when they are the same course (same code). */
export async function syncCatalogueCourse(
  db: Db,
  referenceCourseId: string,
  previousCode: string,
  fields: CourseFields,
  programId: string | null | undefined,
) {
  const reference = await db.course.findUnique({ where: { id: referenceCourseId }, select: { code: true } });
  if (!reference || reference.code !== previousCode) return;
  const clash = fields.code !== previousCode && (await db.course.findUnique({ where: { code: fields.code }, select: { id: true } }));
  await db.course.update({
    where: { id: referenceCourseId },
    data: { ...courseFields(fields), ...(clash ? { code: previousCode } : {}), ...(programId !== undefined ? { programId } : {}) },
  });
}

/** The catalogue programme behind an offering programme, linking one if it has none yet. */
export async function catalogueProgramFor(db: Db, hopProgramId: string | null | undefined) {
  if (!hopProgramId) return null;
  const hop = await db.hopProgram.findUnique({ where: { id: hopProgramId } });
  if (!hop) return null;
  if (hop.referenceProgramId) return hop.referenceProgramId;
  const id = await ensureCatalogueProgram(db, hop);
  await db.hopProgram.update({ where: { id: hop.id }, data: { referenceProgramId: id } });
  return id;
}

/** Links every offering that has no catalogue entry yet. Cheap when everything is linked; safe to repeat. */
export async function linkHopCatalogue() {
  const programs = await prisma.hopProgram.findMany({ where: { referenceProgramId: null }, select: { id: true } });
  for (const program of programs) await catalogueProgramFor(prisma, program.id);

  const courses = await prisma.hopCourse.findMany({ where: { referenceCourseId: null } });
  for (const course of courses) {
    const programId = await catalogueProgramFor(prisma, course.hopProgramId);
    const id = await ensureCatalogueCourse(prisma, course, programId);
    await prisma.hopCourse.update({ where: { id: course.id }, data: { referenceCourseId: id } });
  }
}
