import { z } from "zod";

export const listArchiveSchema = z.object({
  query: z.object({
    category: z.enum(["APPLICATION", "INSTITUTIONAL", "REQUISITION", "RECEIPT"]).optional(),
    search: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
});

export const archiveDownloadSchema = z.object({
  params: z.object({
    source: z.enum(["application", "institutional", "requisition", "receipt"]),
    id: z.uuid(),
  }),
});
