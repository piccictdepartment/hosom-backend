import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { hopCourseController } from "./hopCourse.controller.js";
import {
  createHopCourseSchema,
  hopCourseIdSchema,
  listHopCoursesSchema,
  updateHopCourseSchema,
} from "./hopCourse.validation.js";

export const hopCourseRouter = Router();

hopCourseRouter.get(
  "/",
  authenticate,
  validate(listHopCoursesSchema),
  hopCourseController.list,
);
hopCourseRouter.get(
  "/:id",
  authenticate,
  validate(hopCourseIdSchema),
  hopCourseController.getById,
);
hopCourseRouter.post(
  "/",
  authenticate,
  authorize("HEAD_OF_PROGRAMS"),
  validate(createHopCourseSchema),
  hopCourseController.create,
);
hopCourseRouter.patch(
  "/:id",
  authenticate,
  authorize("HEAD_OF_PROGRAMS"),
  validate(updateHopCourseSchema),
  hopCourseController.update,
);
hopCourseRouter.delete(
  "/:id",
  authenticate,
  authorize("HEAD_OF_PROGRAMS"),
  validate(hopCourseIdSchema),
  hopCourseController.remove,
);
