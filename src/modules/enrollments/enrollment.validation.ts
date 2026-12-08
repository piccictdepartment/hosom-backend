import { z } from "zod";
const uuid = z.uuid();
export const createEnrollmentSchema = z.object({ body: z.object({ studentId: uuid, courseId: uuid, academicPeriodId: uuid }).strict() });
export const enrollPeriodSchema = z.object({
  body: z.object({
    studentId: uuid,
    programId: uuid,
    academicPeriodId: uuid,
    courseIds: z.array(uuid).min(1),
    status: z.enum(["PROVISIONAL", "ACTIVE"]).optional(),
  }).strict(),
});
export const listEnrollmentsSchema = z.object({ query: z.object({ studentId: uuid.optional(), courseId: uuid.optional(), academicPeriodId: uuid.optional(), status: z.enum(["ACTIVE", "INACTIVE", "COMPLETED", "DROPPED"]).optional() }).strict() });
export const updateEnrollmentSchema = z.object({ params: z.object({ id: uuid }), body: z.object({ status: z.enum(["ACTIVE", "INACTIVE", "COMPLETED", "DROPPED"]) }).strict() });
