import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { lecturerController } from "./lecturer.controller.js";
import {
  lecturerIdSchema,
  listLecturersSchema,
  myStudentsSchema,
  mySubmissionsSchema,
  setLecturerCoursesSchema,
} from "./lecturer.validation.js";

const academicLeads = ["HEAD_OF_PROGRAMS", "ADMINISTRATION", "SYSTEM_ADMIN"] as const;
const lecturerViewers = [...academicLeads, "DIRECTOR", "HEAD_OF_HOSOM", "SECRETARIAT"] as const;

export const lecturerRouter = Router();
lecturerRouter.use(authenticate);

// Lecturer self-service.
lecturerRouter.get("/me", authorize("LECTURER"), lecturerController.me);
lecturerRouter.get("/me/dashboard", authorize("LECTURER"), lecturerController.dashboard);
lecturerRouter.get("/me/students", authorize("LECTURER"), validate(myStudentsSchema), lecturerController.myStudents);
lecturerRouter.get("/me/submissions", authorize("LECTURER"), validate(mySubmissionsSchema), lecturerController.mySubmissions);

// Academic office: directory and course-offering assignment.
lecturerRouter.get("/", authorize(...lecturerViewers), validate(listLecturersSchema), lecturerController.list);
lecturerRouter.get("/:id", authorize(...lecturerViewers), validate(lecturerIdSchema), lecturerController.getById);
lecturerRouter.put("/:id/courses", authorize(...academicLeads), validate(setLecturerCoursesSchema), lecturerController.setCourses);
