import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type { MaterialStatus, MaterialType, Prisma, Role } from "../../generated/prisma/client.js";
import {
  assertCourseTeachingAccess,
  assertStudentEnrolled,
  isAcademicOversightRole,
  requireCourse,
  requireStudentForUser,
} from "../../utils/courseAccess.js";
import { materialRepository } from "./material.repository.js";
import type {
  CreateCourseUnitInput,
  CreateMaterialInput,
  ListMaterialsQuery,
  MaterialMetadataInput,
  UpdateMaterialInput,
} from "./material.types.js";
import { storageService } from "../../integrations/storage/storage.service.js";
import { notifyLater } from "../notifications/notification.service.js";
import { looksLikeYouTubeUrl, parseYouTubeVideoId, youtubeWatchUrl } from "../../utils/youtube.js";

const MATERIAL_KIND: Partial<Record<MaterialType, string>> = {
  LESSON: "lesson",
  COURSE_OUTLINE: "course outline",
  LECTURE_NOTES: "lecture notes",
  PDF_DOCUMENT: "document",
  PRESENTATION: "presentation",
  VIDEO_LECTURE: "video lecture",
  RECORDED_CLASS: "recorded class",
  AUDIO_RESOURCE: "audio resource",
  READING_MATERIAL: "reading",
  BOOK: "book",
  ONLINE_RESOURCE: "online resource",
};

/** Tells enrolled students new learning material is available (once, when it is first published). */
async function announceMaterial(material: { id: string; title: string; type: MaterialType; courseId: string }, actorId: string) {
  const course = await prisma.course.findUnique({ where: { id: material.courseId }, select: { code: true, title: true } });
  notifyLater(
    { courseStudents: [material.courseId], except: [actorId] },
    {
      title: material.type === "RECORDED_CLASS" ? "Class recording available" : "New learning material",
      message: `New ${MATERIAL_KIND[material.type] ?? "material"} "${material.title}" was added to ${course ? `${course.code} ${course.title}` : "your course"}.`,
      entityType: "material",
      entityId: material.id,
      href: "/portal/student/learning-space",
    },
  );
}

function resolveYouTubeLesson(
  url: string | null | undefined,
  type: MaterialType,
): { youtubeVideoId: string | null; url: string | null; type: MaterialType } {
  const videoId = parseYouTubeVideoId(url);
  if (looksLikeYouTubeUrl(url) && !videoId) {
    throw new AppError(400, "INVALID_YOUTUBE_URL", "Paste a full YouTube lesson link that includes the video ID");
  }
  if (type === "VIDEO_LECTURE" && url && !videoId) {
    throw new AppError(
      400,
      "YOUTUBE_URL_REQUIRED",
      "Video lectures are hosted on YouTube. Paste a YouTube lesson link instead of uploading or linking another video.",
    );
  }
  if (!videoId) return { youtubeVideoId: null as string | null, url: url ?? null, type };
  return {
    youtubeVideoId: videoId,
    url: youtubeWatchUrl(videoId),
    type: type === "RECORDED_CLASS" ? type : "VIDEO_LECTURE",
  };
}

function assertPublishable(material: {
  type: MaterialType;
  body: string | null;
  url: string | null;
  fileName: string | null;
  storageKey: string | null;
  mimeType?: string | null;
  youtubeVideoId?: string | null;
  approvedExternal: boolean;
}) {
  const hasContent = Boolean(
    material.body?.trim() || material.url?.trim() || material.fileName?.trim() || material.storageKey?.trim(),
  );
  if (!hasContent) {
    throw new AppError(
      400,
      "MATERIAL_INCOMPLETE",
      "Add lesson text, file metadata, or a resource URL before publishing",
    );
  }
  const youtubeLesson = Boolean(material.youtubeVideoId) || material.type === "VIDEO_LECTURE";
  if (youtubeLesson && !material.youtubeVideoId && !material.mimeType?.startsWith("video/")) {
    throw new AppError(
      400,
      "YOUTUBE_URL_REQUIRED",
      "Publish video lectures with a YouTube lesson link. Uploaded lecture videos are not used.",
    );
  }
  if ((material.type === "ONLINE_RESOURCE" || Boolean(material.youtubeVideoId)) && !material.approvedExternal) {
    throw new AppError(
      400,
      "EXTERNAL_APPROVAL_REQUIRED",
      "Confirm external resource review before publishing",
    );
  }
}

function isUploadedVideo(mimeType: string | null | undefined, fileName: string | null | undefined) {
  return Boolean(mimeType?.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(fileName ?? ""));
}

export const materialService = {
  async create(userId: string, role: Role, input: CreateMaterialInput) {
    await requireCourse(input.courseId);
    await assertCourseTeachingAccess(userId, role, input.courseId, ["MEDIA"]);

    if (input.unitId) {
      const unit = await materialRepository.findUnitById(input.unitId);
      if (!unit || unit.courseId !== input.courseId) {
        throw new AppError(400, "INVALID_UNIT", "Course unit does not belong to the selected course");
      }
    }

    const resolved = resolveYouTubeLesson(input.url, input.type ?? "LECTURE_NOTES");
    const materialType = resolved.type;
    const status = input.status ?? "DRAFT";

    if (status === "PUBLISHED") {
      assertPublishable({
        type: materialType,
        body: input.body ?? null,
        url: resolved.url,
        fileName: input.fileName ?? null,
        storageKey: input.storageKey ?? null,
        mimeType: input.mimeType ?? null,
        youtubeVideoId: resolved.youtubeVideoId,
        approvedExternal: input.approvedExternal ?? false,
      });
    }

    const expiresAt = input.expiresAt
      ? new Date(input.expiresAt)
      : status === "PUBLISHED" && materialType === "RECORDED_CLASS"
        ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
        : null;

    const created = await materialRepository.create({
      courseId: input.courseId,
      unitId: input.unitId ?? null,
      createdById: userId,
      title: input.title,
      description: input.description ?? null,
      body: input.body ?? null,
      type: materialType,
      status,
      order: input.order ?? 1,
      url: resolved.url,
      fileName: input.fileName ?? null,
      mimeType: input.mimeType ?? null,
      fileSize: input.fileSize ?? null,
      storageKey: input.storageKey ?? null,
      allowDownload: resolved.youtubeVideoId ? false : (input.allowDownload ?? true),
      approvedExternal: input.approvedExternal ?? false,
      youtubeVideoId: resolved.youtubeVideoId,
      publishedAt: status === "PUBLISHED" ? new Date() : null,
      expiresAt,
    });
    if (status === "PUBLISHED") void announceMaterial(created, userId);
    return created;
  },

  async list(userId: string, role: Role, query: ListMaterialsQuery) {
    if (query.courseId) {
      await requireCourse(query.courseId);
    }

    const extraWhere: Prisma.LearningMaterialWhereInput = {};

    if (role === "STUDENT") {
      const student = await requireStudentForUser(userId);
      if (query.courseId) {
        await assertStudentEnrolled(userId, query.courseId);
      } else {
        const enrollments = await prisma.enrollment.findMany({
          where: { studentId: student.id, status: "ACTIVE" },
          select: { courseId: true },
        });
        const courseIds = enrollments.map((e) => e.courseId);
        if (courseIds.length === 0) {
          return {
            materials: [],
            pagination: { page: query.page || 1, limit: query.limit || 20, total: 0, totalPages: 0 },
          };
        }
        extraWhere.courseId = { in: courseIds };
      }

      // Students can only see published, non-expired materials.
      extraWhere.status = "PUBLISHED";
      extraWhere.OR = [{ expiresAt: null }, { expiresAt: { gt: new Date() } }];
    } else if (role === "LECTURER") {
      if (query.courseId) {
        await assertCourseTeachingAccess(userId, role, query.courseId);
      } else {
        const teaching = await prisma.courseLecturer.findMany({
          where: { lecturerId: userId },
          select: { courseId: true },
        });
        const courseIds = teaching.map((t) => t.courseId);
        if (courseIds.length === 0) {
          return {
            materials: [],
            pagination: { page: query.page || 1, limit: query.limit || 20, total: 0, totalPages: 0 },
          };
        }
        extraWhere.courseId = { in: courseIds };
      }
    } else if (!isAcademicOversightRole(role) && role !== "MEDIA") {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to view learning materials");
    }

    const { materials, total, page, limit } = await materialRepository.findMany(
      role === "STUDENT" ? { ...query, status: undefined } : query,
      extraWhere,
    );

    return {
      materials,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  },

  async getById(userId: string, role: Role, id: string) {
    const material = await materialRepository.findById(id);
    if (!material) {
      throw new AppError(404, "MATERIAL_NOT_FOUND", "Learning material not found");
    }

    if (role === "STUDENT") {
      await assertStudentEnrolled(userId, material.courseId);
      if (material.status !== "PUBLISHED") {
        throw new AppError(403, "MATERIAL_UNPUBLISHED", "This learning material is not published");
      }
      if (material.expiresAt && material.expiresAt <= new Date()) {
        throw new AppError(403, "MATERIAL_EXPIRED", "This recorded learning material has expired");
      }
      return material;
    }

    await assertCourseTeachingAccess(userId, role, material.courseId, ["MEDIA"]);
    return material;
  },

  async update(userId: string, role: Role, id: string, input: UpdateMaterialInput) {
    const existing = await materialRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "MATERIAL_NOT_FOUND", "Learning material not found");
    }
    await assertCourseTeachingAccess(userId, role, existing.courseId, ["MEDIA"]);

    if (input.unitId) {
      const unit = await materialRepository.findUnitById(input.unitId);
      if (!unit || unit.courseId !== existing.courseId) {
        throw new AppError(400, "INVALID_UNIT", "Course unit does not belong to this course");
      }
    }

    const nextUrl = input.url !== undefined ? input.url : existing.url;
    const resolved = resolveYouTubeLesson(nextUrl, input.type ?? existing.type);
    const nextType = resolved.type;
    const nextStatus = input.status ?? existing.status;

    if (nextStatus === "PUBLISHED") {
      assertPublishable({
        type: nextType,
        body: input.body !== undefined ? input.body : existing.body,
        url: resolved.url,
        fileName: input.fileName !== undefined ? input.fileName : existing.fileName,
        storageKey: input.storageKey !== undefined ? input.storageKey : existing.storageKey,
        mimeType: input.mimeType !== undefined ? input.mimeType : existing.mimeType,
        youtubeVideoId: resolved.youtubeVideoId ?? (input.url === undefined ? existing.youtubeVideoId : null),
        approvedExternal:
          input.approvedExternal !== undefined ? input.approvedExternal : existing.approvedExternal,
      });
    }

    const publishedAt =
      nextStatus === "PUBLISHED" && !existing.publishedAt ? new Date() : existing.publishedAt;
    const youtubeVideoId =
      input.url !== undefined ? resolved.youtubeVideoId : (resolved.youtubeVideoId ?? existing.youtubeVideoId);
    const videoChanged = youtubeVideoId !== existing.youtubeVideoId;

    const updated = await materialRepository.update(id, {
      ...input,
      type: nextType,
      url: input.url !== undefined ? resolved.url : existing.url,
      youtubeVideoId,
      ...(resolved.youtubeVideoId ? { allowDownload: false } : {}),
      ...(input.expiresAt !== undefined
        ? { expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }
        : {}),
      publishedAt,
      ...(videoChanged ? { durationSeconds: null } : {}),
    });
    if (videoChanged) {
      await prisma.videoWatchProgress.deleteMany({ where: { materialId: id } });
      await prisma.materialProgress.deleteMany({ where: { materialId: id } });
    }
    if (nextStatus === "PUBLISHED" && !existing.publishedAt) void announceMaterial(updated, userId);
    return updated;
  },

  async updateMetadata(
    userId: string,
    role: Role,
    id: string,
    metadata: MaterialMetadataInput,
  ) {
    const existing = await materialRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "MATERIAL_NOT_FOUND", "Learning material not found");
    }
    await assertCourseTeachingAccess(userId, role, existing.courseId, ["MEDIA"]);
    if (isUploadedVideo(metadata.mimeType, metadata.fileName)) {
      throw new AppError(
        400,
        "YOUTUBE_HOSTING_REQUIRED",
        "Lecture videos are hosted on YouTube to avoid storage costs. Paste a YouTube lesson link instead of uploading the video file.",
      );
    }

    const updated = await materialRepository.update(id, {
      fileName: metadata.fileName,
      mimeType: metadata.mimeType,
      fileSize: metadata.fileSize,
      ...(metadata.storageKey !== undefined ? { storageKey: metadata.storageKey } : {}),
      ...(metadata.url !== undefined ? { url: metadata.url } : {}),
      ...(metadata.allowDownload !== undefined ? { allowDownload: metadata.allowDownload } : {}),
    });
    // A replaced file is no longer referenced: remove it, and its now-stale preview, from storage.
    if (metadata.storageKey !== undefined && existing.storageKey && existing.storageKey !== metadata.storageKey) {
      await storageService.discard(existing.storageKey);
      if (existing.thumbnailKey) {
        await storageService.discard(existing.thumbnailKey);
        return materialRepository.update(id, { thumbnailKey: null, durationSeconds: null, pageCount: null });
      }
    }
    return updated;
  },

  /** Saves the preview image (video frame or first PDF page) made in the lecturer's browser. */
  async setThumbnail(
    userId: string,
    role: Role,
    id: string,
    thumbnail: { storageKey: string; durationSeconds: number | null; pageCount: number | null },
  ) {
    const existing = await materialRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "MATERIAL_NOT_FOUND", "Learning material not found");
    }
    await assertCourseTeachingAccess(userId, role, existing.courseId, ["MEDIA"]);
    const updated = await materialRepository.update(id, {
      thumbnailKey: thumbnail.storageKey,
      ...(thumbnail.durationSeconds !== null ? { durationSeconds: thumbnail.durationSeconds } : {}),
      ...(thumbnail.pageCount !== null ? { pageCount: thumbnail.pageCount } : {}),
    });
    if (existing.thumbnailKey && existing.thumbnailKey !== thumbnail.storageKey) {
      await storageService.discard(existing.thumbnailKey);
    }
    return updated;
  },

  /** The preview image of a material the user may see (same rules as opening the material). */
  async getThumbnail(userId: string, role: Role, id: string) {
    const material = await this.getById(userId, role, id);
    if (!material.thumbnailKey) {
      throw new AppError(404, "THUMBNAIL_NOT_FOUND", "This material has no preview image");
    }
    return storageService.open(material.thumbnailKey);
  },

  async updateStatus(userId: string, role: Role, id: string, status: MaterialStatus) {
    const existing = await materialRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "MATERIAL_NOT_FOUND", "Learning material not found");
    }
    await assertCourseTeachingAccess(userId, role, existing.courseId, ["MEDIA"]);

    if (status === "PUBLISHED") {
      assertPublishable(existing);
    }

    const expiresAt =
      status === "PUBLISHED" && existing.type === "RECORDED_CLASS" && !existing.expiresAt
        ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
        : existing.expiresAt;

    const updated = await materialRepository.update(id, {
      status,
      publishedAt: status === "PUBLISHED" ? existing.publishedAt ?? new Date() : existing.publishedAt,
      expiresAt,
    });
    if (status === "PUBLISHED" && !existing.publishedAt) void announceMaterial(updated, userId);
    return updated;
  },

  async delete(userId: string, role: Role, id: string) {
    const existing = await materialRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "MATERIAL_NOT_FOUND", "Learning material not found");
    }
    await assertCourseTeachingAccess(userId, role, existing.courseId, ["MEDIA"]);
    await materialRepository.delete(id);
    await storageService.discard(existing.storageKey ?? existing.url);
    await storageService.discard(existing.thumbnailKey);
  },

  async createUnit(userId: string, role: Role, input: CreateCourseUnitInput) {
    await requireCourse(input.courseId);
    await assertCourseTeachingAccess(userId, role, input.courseId, ["MEDIA"]);
    return materialRepository.createUnit({
      courseId: input.courseId,
      title: input.title,
      description: input.description ?? null,
      order: input.order ?? 1,
    });
  },

  async listUnits(userId: string, role: Role, courseId: string) {
    await requireCourse(courseId);
    if (role === "STUDENT") {
      await assertStudentEnrolled(userId, courseId);
    } else {
      await assertCourseTeachingAccess(userId, role, courseId, ["MEDIA"]);
    }
    return materialRepository.listUnitsByCourse(courseId);
  },
};
