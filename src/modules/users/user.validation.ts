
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
