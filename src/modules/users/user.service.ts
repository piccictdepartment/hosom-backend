
import { notifyLater } from "../notifications/notification.service.js";
import { randomBytes } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import { hashPassword } from "../../core/security/password.js";
import { storageService } from "../../integrations/storage/storage.service.js";
import { generateTemporaryPassword } from "../../core/security/temporaryPassword.js";
import { notifyAccountCreated } from "../../integrations/email/notifications.js";
import { safeUserSelect, userRepository } from "./user.repository.js";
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

function hasProfileValue(value: string | null | undefined): boolean {
  return Boolean(value?.trim());
}

export const userService = {
  async updateMyProfile(
    id: string,
    input: {
      firstName?: string;
      middleName?: string | null;
      surname?: string;
      email?: string;
      phone?: string | null;
      jobTitle?: string | null;
      department?: string | null;
      officeLocation?: string | null;
      bio?: string | null;
      profileDetails?: Record<string, string>;
    },
  ) {
    const existing = await prisma.user.findUnique({
      where: { id },
      select: {
        firstName: true,
        middleName: true,
        surname: true,
        email: true,
        phone: true,
        jobTitle: true,
        department: true,
        officeLocation: true,
        bio: true,
        profileDetails: true,
      },
    });
    if (!existing) throw new AppError(404, "USER_NOT_FOUND", "User not found.");

    const fields = [
      { label: "First name", current: existing.firstName, next: input.firstName },
      { label: "Middle name", current: existing.middleName, next: input.middleName },
      { label: "Surname", current: existing.surname, next: input.surname },
      { label: "Email address", current: existing.email, next: input.email },
      { label: "Phone", current: existing.phone, next: input.phone },
      { label: "Job title", current: existing.jobTitle, next: input.jobTitle },
      { label: "Department", current: existing.department, next: input.department },
      { label: "Office location", current: existing.officeLocation, next: input.officeLocation },
      { label: "About me", current: existing.bio, next: input.bio },
    ];
    for (const field of fields) {
      if (
        hasProfileValue(field.current) &&
        field.next !== undefined &&
        field.next !== field.current
      ) {
        throw new AppError(
          409,
          "PROFILE_FIELD_ALREADY_SET",
          `${field.label} is already provided and cannot be changed here.`,
        );
      }
    }

    const existingDetails = new Map<string, string>();
    if (
      existing.profileDetails &&
      typeof existing.profileDetails === "object" &&
      !Array.isArray(existing.profileDetails)
    ) {
      for (const [key, value] of Object.entries(existing.profileDetails)) {
        if (typeof value === "string" && value.trim()) existingDetails.set(key, value);
      }
    }
    const addedDetails = new Map<string, string>();
    for (const [key, value] of Object.entries(input.profileDetails ?? {})) {
      if (existingDetails.has(key)) {
        if (existingDetails.get(key) !== value) {
          throw new AppError(
            409,
            "PROFILE_DETAIL_ALREADY_SET",
            `The additional detail '${key}' is already provided and cannot be changed here.`,
          );
        }
      } else {
        addedDetails.set(key, value);
      }
    }
    if (existingDetails.size + addedDetails.size > 20) {
      throw new AppError(
        400,
        "PROFILE_DETAILS_LIMIT",
        "A profile can contain no more than 20 additional details.",
      );
    }

    const data: Prisma.UserUpdateInput = {
      ...(input.firstName !== undefined && !hasProfileValue(existing.firstName)
        ? { firstName: input.firstName }
        : {}),
      ...(input.middleName !== undefined && !hasProfileValue(existing.middleName)
        ? { middleName: input.middleName }
        : {}),
      ...(input.surname !== undefined && !hasProfileValue(existing.surname)
        ? { surname: input.surname }
        : {}),
      ...(input.email !== undefined && !hasProfileValue(existing.email)
        ? { email: input.email }
        : {}),
      ...(input.phone !== undefined && !hasProfileValue(existing.phone)
        ? { phone: input.phone }
        : {}),
      ...(input.jobTitle !== undefined && !hasProfileValue(existing.jobTitle)
        ? { jobTitle: input.jobTitle }
        : {}),
      ...(input.department !== undefined && !hasProfileValue(existing.department)
        ? { department: input.department }
        : {}),
      ...(input.officeLocation !== undefined && !hasProfileValue(existing.officeLocation)
        ? { officeLocation: input.officeLocation }
        : {}),
      ...(input.bio !== undefined && !hasProfileValue(existing.bio)
        ? { bio: input.bio }
        : {}),
      ...(addedDetails.size > 0
        ? { profileDetails: Object.fromEntries([...existingDetails, ...addedDetails]) }
        : {}),
    };

    if (Object.keys(data).length === 0) {
      const current = await userRepository.findById(id);
      if (!current) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      return current;
    }

    try {
      return await prisma.user.update({
        where: { id },
        data,
        select: safeUserSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AppError(409, "EMAIL_ALREADY_EXISTS", "That email address is already in use.");
      }
      throw error;
    }
  },

  async updateMyProfileImage(id: string, file?: Express.Multer.File) {
    if (!file) throw new AppError(400, "PROFILE_IMAGE_REQUIRED", "Select an image to upload.");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      throw new AppError(400, "INVALID_PROFILE_IMAGE", "Profile images must be JPG, PNG or WebP.");
    }
    const existing = await prisma.user.findUnique({
      where: { id },
      select: { profileImageStorageKey: true },
    });
    if (!existing) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    const stored = await storageService.saveFile(file, "general");
    let updated;
    try {
      updated = await prisma.user.update({
        where: { id },
        data: {
          profileImageStorageKey: stored.storageKey,
          profileImageName: file.originalname.slice(0, 255),
          profileImageMimeType: file.mimetype,
        },
        select: safeUserSelect,
      });
    } catch (error) {
      try {
        await storageService.deleteFile(stored.storageKey);
      } catch (cleanupError) {
        console.error("Could not remove unreferenced profile image", cleanupError);
      }
      throw error;
    }
    if (existing.profileImageStorageKey) {
      try {
        await storageService.deleteFile(existing.profileImageStorageKey);
      } catch (error) {
        console.error("Could not remove replaced profile image", error);
      }
    }
    return updated;
  },

  async getMyProfileImage(id: string) {
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        profileImageStorageKey: true,
        profileImageName: true,
        profileImageMimeType: true,
      },
    });
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    if (!user.profileImageStorageKey || !user.profileImageMimeType) {
      throw new AppError(404, "PROFILE_IMAGE_NOT_FOUND", "No profile image has been uploaded.");
    }
    const stored = await storageService.open(user.profileImageStorageKey);
    return {
      stored,
      originalName: user.profileImageName ?? "profile-image",
      mimeType: user.profileImageMimeType,
    };
  },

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
      notifyLater({ users: [user.id] }, { title: "Welcome to HOSOM", message: "Your account is ready. Please change your temporary password from My Profile.", entityType: "user", entityId: user.id });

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
      const updated = await userRepository.update(id, input);
      if (input.role && input.role !== existing.role) {
        notifyLater({ users: [id] }, { title: "Your role changed", message: `Your account role was changed to ${input.role.replaceAll("_", " ").toLowerCase()}. Sign out and back in to see your new workspace.`, entityType: "user", entityId: id });
      }
      if (input.isActive === true && existing.isActive === false) {
        notifyLater({ users: [id] }, { title: "Account reactivated", message: "Your account has been reactivated.", entityType: "user", entityId: id });
      }
      return updated;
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
