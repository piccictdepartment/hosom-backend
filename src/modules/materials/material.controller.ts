import type { RequestHandler } from "express";
import type { z } from "zod";
import { AppError } from "../../core/errors/AppError.js";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { storageService } from "../../integrations/storage/storage.service.js";
import { materialService } from "./material.service.js";
import type {
  courseUnitsParamSchema,
  createCourseMaterialSchema,
  createCourseUnitSchema,
  createMaterialSchema,
  getMaterialSchema,
  listCourseMaterialsSchema,
  listMaterialsSchema,
  updateMaterialMetadataSchema,
  updateMaterialSchema,
  updateMaterialStatusSchema,
} from "./material.validation.js";

const create: RequestHandler = async (req, res) => {
  const { body } = res.locals.validated as z.infer<typeof createMaterialSchema>;
  const material = await materialService.create(req.user!.id, req.user!.role, body);
  res.location(`/api/materials/${material.id}`);
  sendSuccess(res, material, 201);
};

const createForCourse: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof createCourseMaterialSchema>;
  const material = await materialService.create(req.user!.id, req.user!.role, {
    ...body,
    courseId: params.courseId,
  });
  res.location(`/api/materials/${material.id}`);
  sendSuccess(res, material, 201);
};

const list: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof listMaterialsSchema>;
  const { materials, pagination } = await materialService.list(req.user!.id, req.user!.role, query);
  sendSuccess(res, materials, 200, { pagination });
};

const listForCourse: RequestHandler = async (req, res) => {
  const { params, query } = res.locals.validated as z.infer<typeof listCourseMaterialsSchema>;
  const { materials, pagination } = await materialService.list(req.user!.id, req.user!.role, {
    ...query,
    courseId: params.courseId,
  });
  sendSuccess(res, materials, 200, { pagination });
};

const getById: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof getMaterialSchema>;
  const material = await materialService.getById(req.user!.id, req.user!.role, params.id);
  sendSuccess(res, material);
};

const update: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateMaterialSchema>;
  const material = await materialService.update(req.user!.id, req.user!.role, params.id, body);
  sendSuccess(res, material);
};

const updateMetadata: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateMaterialMetadataSchema>;
  const material = await materialService.updateMetadata(req.user!.id, req.user!.role, params.id, body);
  sendSuccess(res, material);
};

const updateStatus: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof updateMaterialStatusSchema>;
  const material = await materialService.updateStatus(req.user!.id, req.user!.role, params.id, body.status);
  sendSuccess(res, material);
};

const remove: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof getMaterialSchema>;
  await materialService.delete(req.user!.id, req.user!.role, params.id);
  res.status(204).end();
};

const createUnit: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof createCourseUnitSchema>;
  const unit = await materialService.createUnit(req.user!.id, req.user!.role, {
    ...body,
    courseId: params.courseId,
  });
  sendSuccess(res, unit, 201);
};

const listUnits: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof courseUnitsParamSchema>;
  const units = await materialService.listUnits(req.user!.id, req.user!.role, params.courseId);
  sendSuccess(res, units);
};

const uploadFile: RequestHandler = async (req, res) => {
  if (!req.file) {
    throw new AppError(400, "FILE_REQUIRED", "A file must be provided in the 'file' field");
  }
  const { params } = res.locals.validated as z.infer<typeof getMaterialSchema>;
  const stored = await storageService.saveFile(req.file, "materials");
  const material = await materialService
    .updateMetadata(req.user!.id, req.user!.role, params.id, {
      fileName: stored.fileName,
      mimeType: stored.mimeType,
      fileSize: stored.fileSize,
      storageKey: stored.storageKey,
      url: stored.url,
    })
    .catch(async (error: unknown) => {
      await storageService.discard(stored.storageKey);
      throw error;
    });
  sendSuccess(res, material);
};

const uploadThumbnail: RequestHandler = async (req, res) => {
  if (!req.file) {
    throw new AppError(400, "FILE_REQUIRED", "A preview image must be provided in the 'file' field");
  }
  const { params } = res.locals.validated as z.infer<typeof getMaterialSchema>;
  const whole = (value: unknown, max: number) => {
    const number = Math.round(Number(value));
    return Number.isFinite(number) && number > 0 && number <= max ? number : null;
  };
  const stored = await storageService.saveFile(req.file, "materials");
  const material = await materialService
    .setThumbnail(req.user!.id, req.user!.role, params.id, {
      storageKey: stored.storageKey,
      durationSeconds: whole(req.body?.durationSeconds, 24 * 60 * 60),
      pageCount: whole(req.body?.pageCount, 100_000),
    })
    .catch(async (error: unknown) => {
      await storageService.discard(stored.storageKey);
      throw error;
    });
  sendSuccess(res, material);
};

const getThumbnail: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof getMaterialSchema>;
  const image = await materialService.getThumbnail(req.user!.id, req.user!.role, params.id);
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.setHeader("X-Content-Type-Options", "nosniff");
  await storageService.send(res, image);
};

export const materialController = {
  uploadThumbnail,
  getThumbnail,
  create,
  createForCourse,
  list,
  listForCourse,
  getById,
  update,
  updateMetadata,
  updateStatus,
  delete: remove,
  createUnit,
  listUnits,
  uploadFile,
};
