import { z } from "zod";

export const notificationListSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    unreadOnly: z.preprocess(
      (value) => value === true || value === "true",
      z.boolean(),
    ).default(false),
  }),
});

export const notificationIdSchema = z.object({
  params: z.object({ id: z.uuid() }),
});
