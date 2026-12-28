import { z } from "zod";

const uuid = z.uuid();

export const listLecturersSchema = z.object({
  query: z
    .object({
      search: z.string().trim().min(1).max(100).optional(),
      active: z.enum(["true", "false"]).optional(),
    })
    .strict(),
});

export const lecturerIdSchema = z.object({ params: z.object({ id: uuid }) });

export const setLecturerCoursesSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      courseIds: z.array(uuid).max(200),
      /** Courses where this lecturer is the primary (lead) lecturer. Defaults to all assigned courses. */
      primaryCourseIds: z.array(uuid).max(200).optional(),
    })
    .strict(),
});

export const myStudentsSchema = z.object({
  query: z
    .object({
      courseId: uuid.optional(),
      search: z.string().trim().min(1).max(100).optional(),
    })
    .strict(),
});

export const mySubmissionsSchema = z.object({
  query: z
    .object({
      courseId: uuid.optional(),
      assignmentId: uuid.optional(),
      status: z
        .enum([
          "SUBMITTED",
          "AWAITING_MARKING",
          "MARKED",
          "READY_FOR_REVIEW",
          "SUBMITTED_FOR_REVIEW",
          "CHANGES_REQUESTED",
          "APPROVED",
          "PUBLISHED",
        ])
        .optional(),
    })
    .strict(),
});
