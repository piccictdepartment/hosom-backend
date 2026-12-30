import type { RequestHandler } from "express";
import type { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import * as recordService from "./record.service.js";
import type {
  createRecordSchema,
  directorReviewSchema,
  headOfHosomReviewSchema,
  listRecordsSchema,
  keepRecordDocumentSchema,
  recordDocumentIdSchema,
  recordIdSchema,
  sendRecordSchema,
  updateRecordSchema,
} from "./record.validation.js";

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createRecordSchema>;
  const files = Array.isArray(req.files) ? req.files : [];
  const record = await recordService.createRecord(body, files, req.user!.id);
  sendSuccess(res, record, 201);
};

const list: RequestHandler = async (_req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listRecordsSchema>;
  const result = await recordService.listRecords(query, _req.user!.id);
  sendSuccess(res, result);
};

const getById: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof recordIdSchema>;
  const record = await recordService.getRecordById(params.id);
  sendSuccess(res, record);
};

const listKeptDocuments: RequestHandler = async (req, res) => {
  sendSuccess(res, await recordService.listKeptDocuments(req.user!.id));
};

const keepDocument: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof keepRecordDocumentSchema>;
  sendSuccess(res, await recordService.keepDocument(params.id, params.documentId, req.user!.id));
};

const listDocumentVersions: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof recordDocumentIdSchema>;
  sendSuccess(res, await recordService.listDocumentVersions(params.documentId, req.user!.id));
};

const update: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateRecordSchema>;
  const files = Array.isArray(req.files) ? req.files : [];
  const record = await recordService.updateRecord(params.id, body, files);
  sendSuccess(res, record);
};

const remove: RequestHandler = async (_req, res) => {
  const { params } = res.locals.validated as z.infer<typeof recordIdSchema>;
  const result = await recordService.deleteRecord(params.id);
  sendSuccess(res, result);
};

const send: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof sendRecordSchema>;
  const record = await recordService.sendRecord(
    params.id,
    req.user!.id,
    req.user!.role,
    body.note,
  );
  sendSuccess(res, record);
};

const headOfHosomReview: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof headOfHosomReviewSchema>;
  const record = await recordService.reviewByHeadOfHosom(
    params.id,
    req.user!.id,
    req.user!.role,
    body.action,
    body.note,
  );
  sendSuccess(res, record);
};

const directorReview: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof directorReviewSchema>;
  const record = await recordService.reviewByDirector(
    params.id,
    req.user!.id,
    req.user!.role,
    body.action,
    body.note,
  );
  sendSuccess(res, record);
};

export const recordController = {
  listKeptDocuments,
  keepDocument,
  listDocumentVersions,
  create,
  list,
  getById,
  update,
  remove,
  send,
  headOfHosomReview,
  directorReview,
};
