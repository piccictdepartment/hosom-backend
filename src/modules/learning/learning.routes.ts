import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { sendSuccess } from "../../core/responses/ApiResponse.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { learningService } from "./learning.service.js";
import { studentAcademicYears } from "./studentYears.service.js";
import { studentYearRecord } from "./studentYearRecord.service.js";

const myCoursesSchema = z.object({ query: z.object({ academicPeriodId: z.uuid().optional() }).strict() });
const courseSchema = z.object({ params: z.object({ courseId: z.uuid() }) });
const materialSchema = z.object({ params: z.object({ materialId: z.uuid() }) });
const watchHeartbeatSchema = z.object({
  params: z.object({ materialId: z.uuid() }),
  body: z
    .object({
      currentTime: z.number().finite().min(0).max(24 * 60 * 60),
      duration: z.number().finite().min(0).max(24 * 60 * 60).nullable().optional(),
      state: z.enum(["UNSTARTED", "ENDED", "PLAYING", "PAUSED", "BUFFERING", "CUED"]),
      playbackRate: z.number().finite().min(0.25).max(4).default(1),
    })
    .strict(),
});

const myCourses: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof myCoursesSchema>;
  sendSuccess(res, await learningService.myCourses(req.user!.id, query.academicPeriodId));
};

const academicYears: RequestHandler = async (req, res) => {
  sendSuccess(res, await studentAcademicYears(req.user!.id));
};

const yearRecordSchema = z.object({ query: z.object({ key: z.string().trim().min(1).max(120) }).strict() });

const yearRecord: RequestHandler = async (req, res) => {
  const { query } = res.locals.validated as z.infer<typeof yearRecordSchema>;
  sendSuccess(res, await studentYearRecord(req.user!.id, query.key));
};

const workspace: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof courseSchema>;
  sendSuccess(res, await learningService.courseWorkspace(req.user!.id, params.courseId));
};

const complete: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof materialSchema>;
  sendSuccess(res, await learningService.setMaterialComplete(req.user!.id, params.materialId, true));
};

const uncomplete: RequestHandler = async (req, res) => {
  const { params } = res.locals.validated as z.infer<typeof materialSchema>;
  await learningService.setMaterialComplete(req.user!.id, params.materialId, false);
  res.status(204).end();
};

const watchHeartbeat: RequestHandler = async (req, res) => {
  const { params, body } = res.locals.validated as z.infer<typeof watchHeartbeatSchema>;
  sendSuccess(
    res,
    await learningService.recordWatchHeartbeat(req.user!.id, params.materialId, {
      currentTime: body.currentTime,
      duration: body.duration ?? null,
      state: body.state,
      playbackRate: body.playbackRate,
    }),
  );
};

/** Student learning experience: /api/learning */
export const learningRouter = Router();
learningRouter.use(authenticate, authorize("STUDENT"));
learningRouter.get("/my-courses", validate(myCoursesSchema), myCourses);
learningRouter.get("/academic-years", academicYears);
learningRouter.get("/academic-years/record", validate(yearRecordSchema), yearRecord);
learningRouter.get("/courses/:courseId", validate(courseSchema), workspace);
learningRouter.post("/materials/:materialId/complete", validate(materialSchema), complete);
learningRouter.delete("/materials/:materialId/complete", validate(materialSchema), uncomplete);
learningRouter.post("/materials/:materialId/watch-progress", validate(watchHeartbeatSchema), watchHeartbeat);
