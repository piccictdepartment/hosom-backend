import { z } from "zod";

const uuid = z.uuid();

export const hopCourseIdSchema = z.object({
  params: z.object({ id: uuid }),
});

export const listHopCoursesSchema = z.object({
  query: z
    .object({
      hopProgramId: uuid.optional(),
      search: z.string().trim().min(1).max(100).optional(),
      status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
    })
    .strict(),
});

export const createHopCourseSchema = z.object({
  body: z
    .object({
      code: z.string().trim().min(2).max(30),
      title: z.string().trim().min(2).max(180),
      description: z.string().trim().max(10000).optional().nullable(),
      credits: z.number().int().min(0).max(100).optional(),
      status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
      hopProgramId: uuid.optional().nullable(),
      referenceCourseId: uuid.optional().nullable(),
    })
    .strict(),
});

export const updateHopCourseSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      code: z.string().trim().min(2).max(30).optional(),
      title: z.string().trim().min(2).max(180).optional(),
      description: z.string().trim().max(10000).optional().nullable(),
      credits: z.number().int().min(0).max(100).optional(),
      status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
      hopProgramId: uuid.optional().nullable(),
      referenceCourseId: uuid.optional().nullable(),
    })
    .strict()
    .refine((v) => Object.keys(v).length > 0),
});
