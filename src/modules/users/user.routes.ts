
import { Router } from "express";

import { validate } from "../../middleware/validate.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";

import { userController } from "./user.controller.js";

import {
  createUserSchema,
  getUserSchema,
  listUsersSchema,
  updateUserSchema,
} from "./user.validation.js";

export const userRouter = Router();

// Protect all user management endpoints.
userRouter.use(
  authenticate,
  authorize("SYSTEM_ADMIN", "ADMINISTRATION")
);

// Create a user.
userRouter.post(
  "/",
  validate(createUserSchema),
  userController.create
);

// List, search and filter users.
userRouter.get(
  "/",
  validate(listUsersSchema),
  userController.list
);

// Retrieve one user.
userRouter.get(
  "/:id",
  validate(getUserSchema),
  userController.getById
);

// Update user details or account status.
userRouter.patch(
  "/:id",
  validate(updateUserSchema),
  userController.update
);

// Permanently delete a user when no protected linked records exist.
userRouter.delete(
  "/:id",
  validate(getUserSchema),
  userController.delete
);
