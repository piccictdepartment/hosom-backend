
import type { RequestHandler } from "express";
import type { z } from "zod";

import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { userService } from "./user.service.js";

import type {
  createUserSchema,
  getUserSchema,
  listUsersSchema,
  updateUserSchema,
  updateMyProfileSchema,
} from "./user.validation.js";
import { storageService } from "../../integrations/storage/storage.service.js";

const getMyProfile: RequestHandler = async (req, res) => {
  const user = await userService.getById(req.user!.id);
  sendSuccess(res, user);
};

const updateMyProfile: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof updateMyProfileSchema>;
  const user = await userService.updateMyProfile(req.user!.id, body);
  sendSuccess(res, user);
};

const uploadMyProfileImage: RequestHandler = async (req, res) => {
  const user = await userService.updateMyProfileImage(req.user!.id, req.file);
  sendSuccess(res, user);
};

const getMyProfileImage: RequestHandler = async (req, res) => {
  const image = await userService.getMyProfileImage(req.user!.id);
  res.type(image.mimeType).setHeader("Cache-Control", "private, no-store");
  await storageService.send(res, image.stored);
};

const create: RequestHandler = async (_req, res) => {
  const { body } = res.locals.validated as z.infer<
    typeof createUserSchema
  >;

  const user = await userService.create(body);

  res.location(`/api/users/${user.id}`);

  sendSuccess(res, user, 201);
};

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<
    typeof listUsersSchema
  >;

  const { users, pagination } = await userService.list(query);

  sendSuccess(res, users, 200, { pagination });
};

const getById: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getUserSchema
  >;

  const user = await userService.getById(params.id);

  sendSuccess(res, user);
};

const update: RequestHandler = async (_req, res) => {
  const { params, body } = res.locals.validated as z.infer<
    typeof updateUserSchema
  >;

  const user = await userService.update(params.id, body);

  sendSuccess(res, user);
};

const remove: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<
    typeof getUserSchema
  >;

  await userService.delete(params.id);

  res.status(204).end();
};

export const userController = {
  getMyProfile,
  updateMyProfile,
  uploadMyProfileImage,
  getMyProfileImage,
  create,
  list,
  getById,
  update,
  delete: remove,
};
