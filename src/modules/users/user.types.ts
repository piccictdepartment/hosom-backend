
import type { Role } from "../../generated/prisma/client.js";

/**
 * User data safe to return to the frontend.
 * Never include passwordHash in this interface.
 */
export interface SafeUser {
  id: string;
  firstName: string;
  middleName: string | null;
  surname: string;
  email: string;
  phone: string | null;
  role: Role;
  isActive: boolean;
  loggedInAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Data required when creating a user in the database.
 */
export interface CreateUserInput {
  firstName: string;
  middleName?: string | null;
  surname: string;
  email: string;
  phone?: string | null;
  passwordHash: string;
  role?: Role;
}

/**
 * Fields that can be updated on an existing user.
 */
export type UpdateUserInput = Partial<
  Pick<
    CreateUserInput,
    "firstName" | "middleName" | "surname" | "email" | "phone" | "role"
  >
> & {
  isActive?: boolean;
};

/**
 * Filters accepted when listing users.
 */
export interface ListUsersInput {
  page: number;
  limit: number;
  search?: string;
  role?: Role;
  status?: "ACTIVE" | "INACTIVE";
}
