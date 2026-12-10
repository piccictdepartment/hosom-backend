import { z } from "zod";

export const secretariatReportSchema = z.object({
  query: z.object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  }).superRefine((query, context) => {
    if (query.from && query.to && query.from > query.to) {
      context.addIssue({
        code: "custom",
        message: "The start date must be on or before the end date",
        path: ["from"],
      });
    }
  }),
});
