import { prisma } from "../src/config/database.js";
import { hashPassword } from "../src/core/security/password.js";

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Demo seeds must not run in production");
  }

  console.log("Starting database seed...");

  // Clear dependent records in foreign-key safe order
  await prisma.assignmentSubmission.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.learningMaterial.deleteMany();
  await prisma.courseUnit.deleteMany();
  await prisma.enrollment.deleteMany();
  await prisma.courseLecturer.deleteMany();
  await prisma.course.deleteMany();
  await prisma.academicPeriod.deleteMany();
  await prisma.program.deleteMany();
  await prisma.passwordResetToken.deleteMany();
  await prisma.userSession.deleteMany();
  await prisma.student.deleteMany();
  await prisma.user.deleteMany();

  const defaultPassword = "Password123!";
  const passwordHash = await hashPassword(defaultPassword);

  const staffUsers = [
    {
      firstName: "Alex",
      middleName: "James",
      surname: "Mercer",
      email: "sysadmin@hosom.edu",
      phone: "+265999100101",
      role: "SYSTEM_ADMIN" as const,
    },
    {
      firstName: "Sarah",
      middleName: "Jane",
      surname: "Connor",
      email: "administration@hosom.edu",
      phone: "+265999100102",
      role: "ADMINISTRATION" as const,
    },
    {
      firstName: "Samuel",
      middleName: null,
      surname: "Phiri",
      email: "chancellor@hosom.edu",
      phone: "+265999100103",
      role: "DIRECTOR" as const,
    },
    {
      firstName: "Ruth",
      middleName: null,
      surname: "Mbewe",
      email: "headofprograms@hosom.edu",
      phone: "+265999100104",
      role: "HEAD_OF_PROGRAMS" as const,
    },
    {
      firstName: "Grace",
      middleName: null,
      surname: "Kalua",
      email: "headofhosom@hosom.edu",
      phone: "+265999100105",
      role: "HEAD_OF_HOSOM" as const,
    },
    {
      firstName: "Peter",
      middleName: null,
      surname: "Mwale",
      email: "finance@hosom.edu",
      phone: "+265999100106",
      role: "FINANCE" as const,
    },
    {
      firstName: "Chikondi",
      middleName: null,
      surname: "Nyirenda",
      email: "finance2@hosom.edu",
      phone: "+265999100111",
      role: "FINANCE" as const,
    },
    {
      firstName: "Mary",
      middleName: null,
      surname: "Tembo",
      email: "secretariat@hosom.edu",
      phone: "+265999100107",
      role: "SECRETARIAT" as const,
    },
    {
      firstName: "Elliot",
      middleName: null,
      surname: "Alderson",
      email: "ict@hosom.edu",
      phone: "+265999100110",
      role: "MEDIA" as const,
    },
  ];

  const createdStaff = new Map<string, string>();
  for (const staff of staffUsers) {
    const u = await prisma.user.create({
      data: { ...staff, passwordHash },
    });
    createdStaff.set(staff.email, u.id);
  }

  console.log("Seed completed successfully!");
  console.log(`All seeded accounts use password: "${defaultPassword}"`);
}

main()
  .catch((e) => {
    console.error("Seed error:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
