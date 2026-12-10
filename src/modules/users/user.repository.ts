
import { prisma } from "../../config/database.js";
import type {
  CreateUserInput,
  ListUsersInput,
  UpdateUserInput,
} from "./user.types.js";

// Fields safe to expose — never includes passwordHash.
export const safeUserSelect = {
  id: true,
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
  profileImageName: true,
  profileImageMimeType: true,
  role: true,
  isActive: true,
  loggedInAt: true,
  createdAt: true,
  updatedAt: true,
  student: {
    select: {
      id: true,
      studentNumber: true,
      status: true,
      gender: true,
      dateOfBirth: true,
      nationality: true,
      address: true,
      district: true,
      guardianName: true,
      guardianPhone: true,
      program: true,
      intake: true,
      yearOfStudy: true,
      modeOfLearning: true,
      createdAt: true,
      updatedAt: true,
      enrollments: {
        where: { status: "ACTIVE" as const },
        select: {
          id: true,
          status: true,
          enrolledAt: true,
          course: {
            select: {
              id: true,
              code: true,
              title: true,
              description: true,
              credits: true,
              status: true,
            },
          },
        },
      },
    },
  },
  taughtCourses: {
    select: {
      id: true,
      isPrimary: true,
      course: {
        select: {
          id: true,
          code: true,
          title: true,
          description: true,
          credits: true,
          status: true,
          _count: {
            select: { enrollments: true },
          },
        },
      },
    },
  },
} as const;

export const userRepository = {
  create(data: CreateUserInput) {
    return prisma.user.create({
      data,
      select: safeUserSelect,
    });
  },

  async findMany({ page, limit, search, role, status }: ListUsersInput) {
    const where = {
      ...(role ? { role } : {}),
      ...(status
        ? { isActive: status === "ACTIVE" }
        : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search } },
              { middleName: { contains: search } },
              { surname: { contains: search } },
              { email: { contains: search } },
              { phone: { contains: search } },
            ],
          }
        : {}),
    };

    const [users, total] = await prisma.$transaction([
      prisma.user.findMany({
        where,
        select: safeUserSelect,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [
          { createdAt: "desc" },
          { id: "desc" },
        ],
      }),

      prisma.user.count({ where }),
    ]);

    return { users, total };
  },

  findById(id: string) {
    return prisma.user.findUnique({
      where: { id },
      select: safeUserSelect,
    });
  },

  findByEmail(email: string) {
    return prisma.user.findUnique({
      where: { email },
      select: safeUserSelect,
    });
  },

  findByEmailWithCredentials(email: string) {
    return prisma.user.findUnique({
      where: { email },
      select: {
        ...safeUserSelect,
        passwordHash: true,
      },
    });
  },

  update(id: string, data: UpdateUserInput) {
    return prisma.user.update({
      where: { id },
      data,
      select: safeUserSelect,
    });
  },

  updateLoggedInAt(id: string, loggedInAt: Date = new Date()) {
    return prisma.user.update({
      where: { id },
      data: { loggedInAt },
      select: {
        id: true,
        loggedInAt: true,
      },
    });
  },

  async findDeletionDependencies(id: string) {
    return prisma.user.findUnique({
      where: { id },
      select: {
        student: {
          select: { id: true },
        },
        taughtCourses: {
          select: { id: true },
        },
        createdMaterials: {
          select: { id: true },
        },
        createdAssignments: {
          select: { id: true },
        },
        gradedSubmissions: {
          select: { id: true },
        },
      },
    });
  },

  delete(id: string) {
    return prisma.user.delete({
      where: { id },
      select: { id: true },
    });
  },
};
