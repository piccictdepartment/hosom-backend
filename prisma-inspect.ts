
import { prisma } from "./src/config/database.js";

async function main() {
  console.log("\n========== DATABASE TABLES ==========");

  const tables = await prisma.$queryRawUnsafe(
    "SHOW TABLES"
  );

  console.dir(tables, { depth: null });

  console.log("\n========== MIGRATION HISTORY ==========");

  const migrations = await prisma.$queryRawUnsafe(
    `SELECT migration_name, started_at, finished_at, rolled_back_at
     FROM _prisma_migrations`
  );

  console.dir(migrations, { depth: null });

  console.log("\n========== USERS TABLE STRUCTURE ==========");

  const usersTable = await prisma.$queryRawUnsafe(
    "SHOW CREATE TABLE users"
  );

  console.dir(usersTable, { depth: null });
}

main()
  .catch((error) => {
    console.error("Database inspection failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
