import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";
import { env } from "./env.js";

const databaseUrl = new URL(env.DATABASE_URL);
// MySQL 8+ defaults to caching_sha2_password, which requires RSA key retrieval on non-TLS connections.
if (
  !databaseUrl.searchParams.has("allowPublicKeyRetrieval") &&
  (!databaseUrl.searchParams.has("ssl") || databaseUrl.searchParams.get("ssl") === "false")
) {
  databaseUrl.searchParams.set("allowPublicKeyRetrieval", "true");
}

const adapter = new PrismaMariaDb(databaseUrl.toString());
export const prisma = new PrismaClient({ adapter });
