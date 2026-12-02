import type { RequestHandler } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { hopProgramService } from "./hopProgram.service.js";
import type {
  createHopProgramSchema,
  hopProgramIdSchema,
  listHopProgramsSchema,
  updateHopProgramSchema,
} from "./hopProgram.validation.js";

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listHopProgramsSchema>;
  sendSuccess(res, await hopProgramService.list(query));
};

const getById: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof hopProgramIdSchema>;
  sendSuccess(res, await hopProgramService.getById(params.id));
};

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createHopProgramSchema>;
  const program = await hopProgramService.create(body, req.user!.id);
  res.location(`/api/hop-programs/${program.id}`);
  sendSuccess(res, program, 201);
};

const update: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateHopProgramSchema>;
  sendSuccess(res, await hopProgramService.update(params.id, body));
};

const remove: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof hopProgramIdSchema>;
  await hopProgramService.remove(params.id);
  res.status(204).end();
};

export const hopProgramController = { list, getById, create, update, remove };
