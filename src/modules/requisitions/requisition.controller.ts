import type { RequestHandler } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import * as requisitionService from "./requisition.service.js";
import type {
  createRequisitionSchema,
  financeReviewSchema,
  listRequisitionPaymentsSchema,
  listRequisitionsSchema,
  recordRequisitionPaymentSchema,
  requisitionIdSchema,
  requisitionReviewSchema,
  updateRequisitionSchema,
} from "./requisition.validation.js";

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createRequisitionSchema>;
  const files = Array.isArray(req.files) ? req.files : [];
  const result = await requisitionService.createRequisition(body, files, req.user!.id);
  sendSuccess(res, result, 201);
};

const list: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listRequisitionsSchema>;
  const result = await requisitionService.listRequisitions(query, req.user!.role);
  sendSuccess(res, result);
};

const listPayments: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listRequisitionPaymentsSchema>;
  sendSuccess(res, await requisitionService.listRequisitionPayments(query.category));
};

const getById: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof requisitionIdSchema>;
  sendSuccess(res, await requisitionService.getRequisition(params.id, _req.user!.role));
};

const update: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateRequisitionSchema>;
  sendSuccess(
    res,
    await requisitionService.updateRequisition(params.id, body, req.user!.id, req.user!.role),
  );
};

const addDocuments: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof requisitionIdSchema>;
  const files = Array.isArray(req.files) ? req.files : [];
  sendSuccess(
    res,
    await requisitionService.addRequisitionDocuments(
      params.id,
      files,
      req.user!.id,
      req.user!.role,
    ),
  );
};

const submit: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof requisitionIdSchema>;
  sendSuccess(
    res,
    await requisitionService.submitRequisition(params.id, req.user!.id, req.user!.role),
  );
};

const directorReview: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof requisitionReviewSchema>;
  sendSuccess(
    res,
    await requisitionService.reviewByDirector(
      params.id,
      req.user!.id,
      req.user!.role,
      body.action,
      body.note,
    ),
  );
};

const financeReview: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof financeReviewSchema>;
  sendSuccess(
    res,
    await requisitionService.reviewByFinance(
      params.id,
      req.user!.id,
      req.user!.role,
      body.action,
      body.note,
    ),
  );
};

const recordPayment: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof recordRequisitionPaymentSchema>;
  sendSuccess(
    res,
    await requisitionService.recordPayment(
      params.id,
      req.user!.id,
      req.user!.role,
      body,
      req.file,
    ),
    201,
  );
};

export const requisitionController = {
  create,
  list,
  listPayments,
  getById,
  update,
  addDocuments,
  submit,
  directorReview,
  financeReview,
  recordPayment,
};
