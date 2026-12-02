import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { hopProgramController } from "./hopProgram.controller.js";
import {
  createHopProgramSchema,
  hopProgramIdSchema,
  listHopProgramsSchema,
  updateHopProgramSchema,
} from "./hopProgram.validation.js";

export const hopProgramRouter = Router();

hopProgramRouter.get(
  "/",
  authenticate,
  validate(listHopProgramsSchema),
  hopProgramController.list,
);
hopProgramRouter.get(
  "/:id",
  authenticate,
  validate(hopProgramIdSchema),
  hopProgramController.getById,
);
hopProgramRouter.post(
  "/",
  authenticate,
  authorize("HEAD_OF_PROGRAMS"),
  validate(createHopProgramSchema),
  hopProgramController.create,
);
hopProgramRouter.patch(
  "/:id",
  authenticate,
  authorize("HEAD_OF_PROGRAMS"),
  validate(updateHopProgramSchema),
  hopProgramController.update,
);
hopProgramRouter.delete(
  "/:id",
  authenticate,
  authorize("HEAD_OF_PROGRAMS"),
  validate(hopProgramIdSchema),
  hopProgramController.remove,
);
