import type { RequestHandler } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { getSecretariatReport } from "./report.service.js";
import type { secretariatReportSchema } from "./report.validation.js";

const secretariat: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof secretariatReportSchema>;
  sendSuccess(res, await getSecretariatReport(query));
};

export const reportController = { secretariat };