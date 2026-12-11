
import { AppError } from "../../core/errors/AppError.js";
import { hashPassword } from "../../core/security/password.js";
import { generateTemporaryPassword } from "../../core/security/temporaryPassword.js";
import { notifyAccountCreated } from "../../integrations/email/notifications.js";
import { userRepository } from "./user.repository.js";
import type {
  ListUsersInput,
  UpdateUserInput,
} from "./user.types.js";
import type { Role } from "../../generated/prisma/client.js";

interface AdminCreateUserInput {
  firstName: string;
  middleName?: string | null;
  surname: string;
  email: string;
  phone?: string | null;
  role?: Role;
  password?: string;
}

export const userService = {
  async create(input: AdminCreateUserInput) {
    const {
      password,
      ...userData
    } = input;

    // Generate a temporary password when none is supplied.
    const passwordToHash = password ?? generateTemporaryPassword();

    const passwordHash = await hashPassword(passwordToHash);

    try {
      const user = await userRepository.create({
        ...userData,
        passwordHash,
      });

      // Issue the login details to the new user's mailbox.
      notifyAccountCreated({
        email: user.email,
        firstName: user.firstName,
        surname: user.surname,
        role: user.role,
        password: passwordToHash,
      });

      return user;
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2002"
      ) {
        throw new AppError(
          409,
          "EMAIL_ALREADY_EXISTS",
          "A user with this email address already exists."
        );
      }

      throw error;
    }
  },

  async list(input: ListUsersInput) {
    const { users, total } = await userRepository.findMany(input);

    return {
      users,
      pagination: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages: Math.ceil(total / input.limit),
      },
    };
  },

  async getById(id: string) {
    const user = await userRepository.findById(id);

    if (!user) {
      throw new AppError(
        404,
        "USER_NOT_FOUND",
        "User not found."
      );
    }

    return user;
  },

  async update(id: string, input: UpdateUserInput) {
    const existing = await userRepository.findById(id);

    if (!existing) {
      throw new AppError(
        404,
        "USER_NOT_FOUND",
        "User not found."
      );
    }

    try {
      return await userRepository.update(id, input);
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2002"
      ) {
        throw new AppError(
          409,
          "EMAIL_ALREADY_EXISTS",
          "A user with this email address already exists."
        );
      }

      throw error;
    }
  },

  async delete(id: string) {
    const existing = await userRepository.findById(id);

    if (!existing) {
      throw new AppError(
        404,
        "USER_NOT_FOUND",
        "User not found."
      );
    }

    const dependencies =
      await userRepository.findDeletionDependencies(id);

    if (!dependencies) {
      throw new AppError(
        404,
        "USER_NOT_FOUND",
        "User not found."
      );
    }

    const hasLinkedRecords =
      dependencies.student !== null ||
      dependencies.taughtCourses.length > 0 ||
      dependencies.createdMaterials.length > 0 ||
      dependencies.createdAssignments.length > 0 ||
      dependencies.gradedSubmissions.length > 0;

    if (hasLinkedRecords) {
      throw new AppError(
        409,
        "USER_HAS_LINKED_RECORDS",
        "This user has linked academic records and cannot be permanently deleted. Deactivate the account instead."
      );
    }

    try {
      await userRepository.delete(id);
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2003"
      ) {
        throw new AppError(
          409,
          "USER_HAS_LINKED_RECORDS",
          "This user is linked to other records and cannot be permanently deleted. Deactivate the account instead."
        );
      }

      throw error;
    }
  },
};
