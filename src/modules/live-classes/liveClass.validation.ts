import { z } from "zod";

const uuid = z.uuid();
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value.startsWith("https://"), "Links must start with https://");

export const liveClassStatusEnum = ["DRAFT", "SCHEDULED", "COMPLETED", "CANCELLED"] as const;
export const livePhaseEnum = ["LIVE", "UPCOMING", "PAST", "DRAFT", "CANCELLED"] as const;
export const attendanceStatusEnum = ["PRESENT", "LATE", "ABSENT", "EXCUSED"] as const;

const liveClassFields = {
  courseId: uuid,
  title: z.string().trim().min(2).max(200),
  agenda: z.string().trim().max(20000).optional().nullable(),
  instructions: z.string().trim().max(20000).optional().nullable(),
  startsAt: z.string().pipe(z.coerce.date()),
  durationMinutes: z.coerce.number().int().min(15).max(600).default(60),
  platform: z.string().trim().min(2).max(60).default("Online classroom"),
  meetingUrl: httpsUrl.optional().nullable(),
  status: z.enum(["DRAFT", "SCHEDULED"]).default("SCHEDULED"),
};

export const liveClassIdSchema = z.object({ params: z.object({ id: uuid }) });

export const listLiveClassesSchema = z.object({
  query: z
    .object({
      courseId: uuid.optional(),
      phase: z.enum(livePhaseEnum).optional(),
      from: z.string().pipe(z.coerce.date()).optional(),
      to: z.string().pipe(z.coerce.date()).optional(),
      search: z.string().trim().min(1).max(100).optional(),
    })
    .strict(),
});

export const createLiveClassSchema = z.object({
  body: z.object(liveClassFields).strict(),
});

export const updateLiveClassSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      courseId: uuid.optional(),
      title: liveClassFields.title.optional(),
      agenda: liveClassFields.agenda,
      instructions: liveClassFields.instructions,
      startsAt: z.string().pipe(z.coerce.date()).optional(),
      durationMinutes: z.coerce.number().int().min(15).max(600).optional(),
      platform: z.string().trim().min(2).max(60).optional(),
      meetingUrl: httpsUrl.optional().nullable(),
      recordingUrl: httpsUrl.optional().nullable(),
      status: z.enum(liveClassStatusEnum).optional(),
      /** When a recording link is saved, also publish it to the course as a recorded-class material. */
      publishRecording: z.boolean().optional(),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0, { message: "Provide at least one field to update" }),
});

export const cancelLiveClassSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ reason: z.string().trim().max(500).optional().nullable() }).strict().default({}),
});

export const saveAttendanceSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      records: z
        .array(
          z
            .object({
              studentId: z.string().trim().min(1).max(36),
              status: z.enum(attendanceStatusEnum),
              note: z.string().trim().max(255).optional().nullable(),
            })
            .strict(),
        )
        .min(1)
        .max(1000),
      markCompleted: z.boolean().optional(),
    })
    .strict(),
});

export type ListLiveClassesQuery = z.infer<typeof listLiveClassesSchema>["query"];
export type CreateLiveClassInput = z.infer<typeof createLiveClassSchema>["body"];
export type UpdateLiveClassInput = z.infer<typeof updateLiveClassSchema>["body"];
export type SaveAttendanceInput = z.infer<typeof saveAttendanceSchema>["body"];
