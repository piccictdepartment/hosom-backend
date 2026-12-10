import { prisma } from "../src/config/database.js";

const SAMPLE_APPLICANTS = [
  {
    reference: "APP-SEED-001",
    firstName: "Chisomo",
    middleName: "Grace",
    surname: "Banda",
    gender: "Female",
    age: 22,
    maritalStatus: "Single",
    phone: "+265991000101",
    email: "chisomo.banda@example.com",
    qualification: "MSCE",
    district: "Lilongwe",
    country: "Malawi",
    learningMode: "Full-time",
    status: "SUBMITTED" as const,
  },
  {
    reference: "APP-SEED-002",
    firstName: "Kondwani",
    middleName: null,
    surname: "Phiri",
    gender: "Male",
    age: 24,
    maritalStatus: "Single",
    phone: "+265991000102",
    email: "kondwani.phiri@example.com",
    qualification: "MSCE",
    district: "Blantyre",
    country: "Malawi",
    learningMode: "Full-time",
    status: "SUBMITTED" as const,
  },
  {
    reference: "APP-SEED-003",
    firstName: "Thandiwe",
    middleName: "Faith",
    surname: "Mwale",
    gender: "Female",
    age: 21,
    maritalStatus: "Single",
    phone: "+265991000103",
    email: "thandiwe.mwale@example.com",
    qualification: "Diploma in Theology",
    district: "Mzuzu",
    country: "Malawi",
    learningMode: "Part-time",
    status: "UNDER_REVIEW" as const,
  },
  {
    reference: "APP-SEED-004",
    firstName: "Dalitso",
    middleName: "Peter",
    surname: "Kamanga",
    gender: "Male",
    age: 26,
    maritalStatus: "Married",
    phone: "+265991000104",
    email: "dalitso.kamanga@example.com",
    qualification: "MSCE",
    district: "Zomba",
    country: "Malawi",
    learningMode: "Full-time",
    status: "SUBMITTED" as const,
  },
  {
    reference: "APP-SEED-005",
    firstName: "Mphatso",
    middleName: null,
    surname: "Nkhoma",
    gender: "Female",
    age: 23,
    maritalStatus: "Single",
    phone: "+265991000105",
    email: "mphatso.nkhoma@example.com",
    qualification: "MSCE",
    district: "Dedza",
    country: "Malawi",
    learningMode: "Online",
    status: "UNDER_REVIEW" as const,
  },
];

async function main() {
  // 1. Query existing IntakePrograms first
  const intakePrograms = await prisma.intakeProgram.findMany({
    include: {
      intake: { select: { id: true, name: true, status: true } },
      program: { select: { id: true, code: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  if (intakePrograms.length === 0) {
    console.log("No IntakeProgram records found in the database.");
    console.log("Please create at least one Intake, HopProgram, and IntakeProgram before seeding applicants.");
    process.exitCode = 1;
    return;
  }

  console.log(`Found ${intakePrograms.length} IntakeProgram(s):`);
  for (const ip of intakePrograms) {
    console.log(`  - [${ip.id}] ${ip.intake.name} (${ip.intake.status}) -> ${ip.program.code}: ${ip.program.name}`);
  }

  // 2. Upsert sample applicants across the available IntakePrograms
  for (let i = 0; i < SAMPLE_APPLICANTS.length; i++) {
    const applicant = SAMPLE_APPLICANTS[i];
    const targetIntakeProgram = intakePrograms[i % intakePrograms.length];

    const record = await prisma.application.upsert({
      where: { reference: applicant.reference },
      update: {},
      create: {
        ...applicant,
        intakeProgramId: targetIntakeProgram.id,
      },
      select: { id: true, reference: true, firstName: true, surname: true, status: true },
    });

    console.log(`Seeded ${record.reference}: ${record.firstName} ${record.surname} (${record.status})`);
  }
}

main()
  .catch((err) => {
    console.error("Failed to seed applicants:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
