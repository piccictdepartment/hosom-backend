import { prisma } from "../src/config/database.js";

const PROGRAMS = [
  {
    code: "BM-04",
    name: "Bachelor of Ministry",
    awardType: "Degree",
    duration: "4 years",
    description: "In-depth pathway for sustained pastoral and community ministry.",
    isActive: true,
  },
  {
    code: "DT-02",
    name: "Diploma in Theology",
    awardType: "Diploma",
    duration: "2 years",
    description: "Foundational biblical, theological, and ministry studies.",
    isActive: true,
  },
  {
    code: "CM-01",
    name: "Certificate in Ministry",
    awardType: "Certificate",
    duration: "1 year",
    description: "Practical introduction to church leadership and Christian service.",
    isActive: true,
  },
];

const COURSES = [
  {
    code: "BM101",
    title: "Introduction to Pastoral Ministry",
    description: "Core principles and practices of pastoral care and leadership.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "BM102",
    title: "Biblical Hermeneutics",
    description: "Methods and principles for interpreting Scripture.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "BM201",
    title: "Homiletics and Preaching",
    description: "Preparation and delivery of biblical sermons.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "BM202",
    title: "Church Administration and Governance",
    description: "Organizational leadership, finance, and governance in ministry.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "DT101",
    title: "Old Testament Survey",
    description: "Overview of the books, themes, and history of the Old Testament.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "DT102",
    title: "New Testament Survey",
    description: "Overview of the Gospels, Epistles, and early church history.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "DT201",
    title: "Systematic Theology I",
    description: "Study of core Christian doctrines.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "CM101",
    title: "Christian Leadership Foundations",
    description: "Servant leadership principles for local church ministry.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "CM102",
    title: "Evangelism and Missions",
    description: "Biblical mandate and practical approaches to outreach.",
    credits: 3,
    status: "ACTIVE" as const,
  },
  {
    code: "CM103",
    title: "Discipleship and Small Groups",
    description: "Building and leading discipleship groups.",
    credits: 3,
    status: "ACTIVE" as const,
  },
];

async function main() {
  console.log("Seeding programs and courses (unlinked)...");

  for (const program of PROGRAMS) {
    await prisma.program.upsert({
      where: { code: program.code },
      update: {
        name: program.name,
        awardType: program.awardType,
        duration: program.duration,
        description: program.description,
        isActive: program.isActive,
      },
      create: program,
    });
  }

  for (const course of COURSES) {
    await prisma.course.upsert({
      where: { code: course.code },
      update: {
        title: course.title,
        description: course.description,
        credits: course.credits,
        status: course.status,
      },
      create: course,
    });
  }

  console.log(`Seeded ${PROGRAMS.length} programs and ${COURSES.length} courses.`);
}

main()
  .catch((error) => {
    console.error("Programs/courses seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
