import type { RequestHandler } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { lecturerService } from "./lecturer.service.js";
import type {
  lecturerIdSchema,
  listLecturersSchema,
  myStudentsSchema,
  mySubmissionsSchema,
  setLecturerCoursesSchema,
} from "./lecturer.validation.js";

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listLecturersSchema>;
  sendSuccess(res, await lecturerService.list(query));
};

const getById: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof lecturerIdSchema>;
  sendSuccess(res, await lecturerService.getById(params.id));
};

const setCourses: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof setLecturerCoursesSchema>;
  sendSuccess(res, await lecturerService.setCourses(params.id, body.courseIds, body.primaryCourseIds));
};

const me: RequestHandler = async (req, res) => {
  sendSuccess(res, await lecturerService.getById(req.user!.id));
};

const dashboard: RequestHandler = async (req, res) => {
  sendSuccess(res, await lecturerService.dashboard(req.user!.id));
};

const myStudents: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof myStudentsSchema>;
  sendSuccess(res, await lecturerService.myStudents(req.user!.id, query));
};

const mySubmissions: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof mySubmissionsSchema>;
  sendSuccess(res, await lecturerService.mySubmissions(req.user!.id, query));
};

export const lecturerController = { list, getById, setCourses, me, dashboard, myStudents, mySubmissions };
