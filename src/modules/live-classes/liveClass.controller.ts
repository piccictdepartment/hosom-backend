import type { RequestHandler } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { liveClassService } from "./liveClass.service.js";
import type {
  cancelLiveClassSchema,
  createLiveClassSchema,
  liveClassIdSchema,
  listLiveClassesSchema,
  saveAttendanceSchema,
  updateLiveClassSchema,
} from "./liveClass.validation.js";

const list: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listLiveClassesSchema>;
  sendSuccess(res, await liveClassService.list(req.user!.id, req.user!.role, query));
};

const getById: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof liveClassIdSchema>;
  sendSuccess(res, await liveClassService.getById(req.user!.id, req.user!.role, params.id));
};

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createLiveClassSchema>;
  const created = await liveClassService.create(req.user!.id, req.user!.role, body);
  res.location(`/api/live-classes/${created.id}`);
  sendSuccess(res, created, 201);
};

const update: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateLiveClassSchema>;
  sendSuccess(res, await liveClassService.update(req.user!.id, req.user!.role, params.id, body));
};

const cancel: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof cancelLiveClassSchema>;
  sendSuccess(res, await liveClassService.cancel(req.user!.id, req.user!.role, params.id, body.reason));
};

const remove: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof liveClassIdSchema>;
  await liveClassService.remove(req.user!.id, req.user!.role, params.id);
  res.status(204).end();
};

const join: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof liveClassIdSchema>;
  sendSuccess(res, await liveClassService.join(req.user!.id, params.id));
};

const getAttendance: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof liveClassIdSchema>;
  sendSuccess(res, await liveClassService.getAttendance(req.user!.id, req.user!.role, params.id));
};

const saveAttendance: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof saveAttendanceSchema>;
  sendSuccess(res, await liveClassService.saveAttendance(req.user!.id, req.user!.role, params.id, body));
};

export const liveClassController = { list, getById, create, update, cancel, remove, join, getAttendance, saveAttendance };
