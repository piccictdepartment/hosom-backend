
import { z } from "zod";

export const roleEnum = [
  "STUDENT",
  "LECTURER",
  "SECRETARIAT",
  "FINANCE",
  "ADMINISTRATION",
  "HEAD_OF_PROGRAMS",
  "HEAD_OF_HOSOM",
  "DIRECTOR",
  "MEDIA",
  "SYSTEM_ADMIN",
] as const;

const userBody = z
  .object({
    firstName: z.string().trim().min(1).max(100),
    middleName: z.string().trim().max(100).optional().nullable(),
    surname: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    phone: z.string().trim().max(30).optional().nullable(),
    role: z.enum(roleEnum).optional(),
  })
  .strict();

const userParams = z.object({
  id: z.uuid(),
});

// Create user
export const createUserSchema = z.object({
  body: userBody.extend({
    password: z.string().min(8).max(128).optional(),
  }),
});

// Get one user
export const getUserSchema = z.object({
  params: userParams,
});

// Update user details and account activation
export const updateUserSchema = z.object({
  params: userParams,
  body: userBody
    .extend({
      isActive: z.boolean().optional(),
    })
    .partial()
    .strict()
    .refine((body) => Object.keys(body).length > 0, {
      message: "Provide at least one field to update",
    }),
});

export const updateMyProfileSchema = z.object({
  body: z.object({
    firstName: z.string().trim().min(1).max(100).optional(),
    middleName: z.string().trim().max(100).optional().nullable(),
    surname: z.string().trim().min(1).max(100).optional(),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)).optional(),
    phone: z.string().trim().max(30).optional().nullable(),
    jobTitle: z.string().trim().max(120).optional().nullable(),
    department: z.string().trim().max(120).optional().nullable(),
    officeLocation: z.string().trim().max(180).optional().nullable(),
    bio: z.string().trim().max(2000).optional().nullable(),
    profileDetails: z
      .record(z.string().trim().min(1).max(80), z.string().trim().max(500))
      .refine((details) => Object.keys(details).length <= 20, {
        message: "Add no more than 20 additional profile details",
      })
      .optional(),
  }).strict().refine((body) => Object.keys(body).length > 0, {
    message: "Provide at least one profile field to update",
  }),
});

// List, search and filter users
export const listUsersSchema = z.object({
  query: z
    .object({
      page: z
        .string()
        .regex(/^[1-9]\d*$/)
        .transform(Number)
        .pipe(z.number().int().max(1000000))
        .default(1),

      limit: z
        .string()
        .regex(/^[1-9]\d*$/)
        .transform(Number)
        .pipe(z.number().int().max(100))
        .default(20),

      search: z.string().trim().max(150).optional(),

      role: z.enum(roleEnum).optional(),

      status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
    })
    .strict(),
});
