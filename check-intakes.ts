import { prisma } from "./src/config/database.ts";

async function main() {
  const rows = await prisma.intake.findMany({
    include: {
      programs: {
        include: {
          program: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  const result = rows.map((intake) => ({
    name: intake.name,
    code: intake.code,
    status: intake.status,
    applicationOpensAt: intake.applicationOpensAt,
    applicationClosesAt: intake.applicationClosesAt,
    publishedAt: intake.publishedAt,
    programmes: intake.programs.map((item) => ({
      name: item.program.name,
      isOpen: item.isOpen,
    })),
  }));

  console.log(JSON.stringify(result, null, 2));
}

main()
  .catch(console.error)
  .finally(async () => {
    await prisma.$disconnect();
  });
