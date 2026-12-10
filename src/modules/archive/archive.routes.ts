import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { archiveController } from "./archive.controller.js";
import { archiveDownloadSchema, listArchiveSchema } from "./archive.validation.js";

export const archiveRouter = Router();

archiveRouter.get(
  "/",
  authenticate,
  authorize("SECRETARIAT", "FINANCE", "ADMINISTRATION", "DIRECTOR", "SYSTEM_ADMIN"),
  validate(listArchiveSchema),
  archiveController.list,
);

archiveRouter.get(
  "/:source/:id/download",
  authenticate,
  authorize("SECRETARIAT", "FINANCE", "ADMINISTRATION", "DIRECTOR", "SYSTEM_ADMIN"),
  validate(archiveDownloadSchema),
  archiveController.download,
);
