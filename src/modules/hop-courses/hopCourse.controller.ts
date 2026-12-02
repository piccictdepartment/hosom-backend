import type { RequestHandler } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { hopCourseService } from "./hopCourse.service.js";
import type {
  createHopCourseSchema,
  hopCourseIdSchema,
  listHopCoursesSchema,
  updateHopCourseSchema,
} from "./hopCourse.validation.js";

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listHopCoursesSchema>;
  sendSuccess(res, await hopCourseService.list(query));
};

const getById: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof hopCourseIdSchema>;
  sendSuccess(res, await hopCourseService.getById(params.id));
};

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createHopCourseSchema>;
  const course = await hopCourseService.create(body, req.user!.id);
  res.location(`/api/hop-courses/${course.id}`);
  sendSuccess(res, course, 201);
};

const update: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateHopCourseSchema>;
  sendSuccess(res, await hopCourseService.update(params.id, body));
};

const remove: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof hopCourseIdSchema>;
  await hopCourseService.remove(params.id);
  res.status(204).end();
};

export const hopCourseController = { list, getById, create, update, remove };
