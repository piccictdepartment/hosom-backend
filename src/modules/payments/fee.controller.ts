
import type { Request, Response } from "express";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { AppError } from "../../core/errors/AppError.js";
import { feeService } from "./fee.service.js";

export const feeController = {
  async listAcademicPeriods(_req: Request, res: Response) {
    const academicPeriods = await feeService.listAcademicPeriods();
    return sendSuccess(res, academicPeriods);
  },

  async list(_req: Request, res: Response) {
    const { query } = res.locals.validated;
    const feeStructures = await feeService.list(query);
    return sendSuccess(res, feeStructures);
  },

  async listAccounts(_req: Request, res: Response) {
    const { query } = res.locals.validated;
    const feeAccounts = await feeService.listAccounts(query);
    return sendSuccess(res, feeAccounts);
  },

  async listMyAccounts(req: Request, res: Response) {
    if (!req.user?.id) {
      throw new AppError(
        401,
        "UNAUTHENTICATED",
        "Authenticated user information is missing",
      );
    }

    const feeAccounts = await feeService.listMyAccounts(req.user.id);
    return sendSuccess(res, feeAccounts);
  },

  async listPayments(_req: Request, res: Response) {
    const { query } = res.locals.validated;
    const payments = await feeService.listPayments(query);
    return sendSuccess(res, payments);
  },

  async getById(_req: Request, res: Response) {
    const { params } = res.locals.validated;
    const feeStructure = await feeService.getById(params.id);
    return sendSuccess(res, feeStructure);
  },

  async create(_req: Request, res: Response) {
    const { body } = res.locals.validated;
    const feeStructure = await feeService.create(body);
    return sendSuccess(res, feeStructure, 201);
  },

  async createForStudents(_req: Request, res: Response) {
    const { body } = res.locals.validated;
    const result = await feeService.createForStudents(body);
    return sendSuccess(res, result, 201);
  },

  async update(_req: Request, res: Response) {
    const { params, body } = res.locals.validated;
    const feeStructure = await feeService.update(params.id, body);
    return sendSuccess(res, feeStructure);
  },

  async generateAccounts(_req: Request, res: Response) {
    const { params } = res.locals.validated;
    const result = await feeService.generateAccounts(params.id);
    return sendSuccess(res, result);
  },

  async recordPayment(req: Request, res: Response) {
    const { params, body } = res.locals.validated;

    if (!req.user?.id) {
      throw new AppError(
        401,
        "UNAUTHENTICATED",
        "Authenticated user information is missing",
      );
    }

    const result = await feeService.recordPayment(
      params.id,
      body,
      req.user.id,
    );

    return sendSuccess(res, result, 201);
  },

  async remove(_req: Request, res: Response) {
    const { params } = res.locals.validated;
    await feeService.remove(params.id);

    return sendSuccess(res, {
      message: "Fee structure deleted successfully",
    });
  },
};
