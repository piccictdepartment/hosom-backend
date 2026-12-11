import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { liveClassController } from "./liveClass.controller.js";
import {
  cancelLiveClassSchema,
  createLiveClassSchema,
  liveClassIdSchema,
  listLiveClassesSchema,
  saveAttendanceSchema,
  updateLiveClassSchema,
} from "./liveClass.validation.js";

const managers = ["LECTURER", "HEAD_OF_PROGRAMS", "ADMINISTRATION", "SYSTEM_ADMIN"] as const;
const readers = ["STUDENT", "LECTURER", "HEAD_OF_PROGRAMS", "ADMINISTRATION", "SECRETARIAT", "DIRECTOR", "SYSTEM_ADMIN"] as const;

export const liveClassRouter = Router();
liveClassRouter.use(authenticate);

liveClassRouter.get("/", authorize(...readers), validate(listLiveClassesSchema), liveClassController.list);
liveClassRouter.post("/", authorize(...managers), validate(createLiveClassSchema), liveClassController.create);
liveClassRouter.get("/:id", authorize(...readers), validate(liveClassIdSchema), liveClassController.getById);
liveClassRouter.patch("/:id", authorize(...managers), validate(updateLiveClassSchema), liveClassController.update);
liveClassRouter.post("/:id/cancel", authorize(...managers), validate(cancelLiveClassSchema), liveClassController.cancel);
liveClassRouter.delete("/:id", authorize(...managers), validate(liveClassIdSchema), liveClassController.remove);
liveClassRouter.post("/:id/join", authorize("STUDENT"), validate(liveClassIdSchema), liveClassController.join);
liveClassRouter.get("/:id/attendance", authorize(...managers), validate(liveClassIdSchema), liveClassController.getAttendance);
liveClassRouter.put("/:id/attendance", authorize(...managers), validate(saveAttendanceSchema), liveClassController.saveAttendance);
