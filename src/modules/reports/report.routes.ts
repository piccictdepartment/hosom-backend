import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { reportController } from "./report.controller.js";
import { secretariatReportSchema } from "./report.validation.js";

export const reportRouter = Router();

reportRouter.get(
  "/secretariat",
  authenticate,
  authorize("SECRETARIAT", "SYSTEM_ADMIN"),
  validate(secretariatReportSchema),
  reportController.secretariat,
);

reportRouter.get(
  "/administration",
  authenticate,
  authorize("ADMINISTRATION", "SYSTEM_ADMIN"),
  validate(secretariatReportSchema),
  reportController.administration,
);
