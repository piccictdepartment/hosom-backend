
import { Router } from "express";
import admissionRouter from "../modules/Admissions/admission.routes.js";
import { authRouter } from "../modules/auth/auth.routes.js";
import { userRouter } from "../modules/users/user.routes.js";
import { programRouter } from "../modules/programs/program.routes.js";
import { courseRouter } from "../modules/courses/course.routes.js";
import { hopProgramRouter } from "../modules/hop-programs/hopProgram.routes.js";
import { hopCourseRouter } from "../modules/hop-courses/hopCourse.routes.js";
import { enrollmentRouter } from "../modules/enrollments/enrollment.routes.js";
import { studentRouter } from "../modules/students/student.routes.js";
import { courseMaterialRouter, materialRouter } from "../modules/materials/material.routes.js";
import {
  assignmentRouter,
  courseAssignmentRouter,
  submissionRouter,
} from "../modules/assignments/assignment.routes.js";

import { uploadRouter } from "../modules/uploads/upload.routes.js";
import { recordRouter } from "../modules/records/record.routes.js";
import { paymentRouter } from "../modules/payments/payment.routes.js";
import { requisitionRouter } from "../modules/requisitions/requisition.routes.js";
import { archiveRouter } from "../modules/archive/archive.routes.js";
import { reportRouter } from "../modules/reports/report.routes.js";
import { communicationRouter } from "../modules/communications/communication.routes.js";
import { notificationRouter } from "../modules/notifications/notification.routes.js";
import { financeRouter } from "../modules/finance/finance.routes.js";
import { mailerRouter } from "../modules/mailer/mailer.routes.js";

export const apiRouter = Router();

apiRouter.use("/auth", authRouter);
apiRouter.use("/users", userRouter);
apiRouter.use("/programs", programRouter);
apiRouter.use("/courses", courseRouter);
apiRouter.use("/hop-programs", hopProgramRouter);
apiRouter.use("/hop-courses", hopCourseRouter);
apiRouter.use("/enrollments", enrollmentRouter);
apiRouter.use("/students", studentRouter);
apiRouter.use("/materials", materialRouter);
apiRouter.use("/assignments", assignmentRouter);
apiRouter.use("/submissions", submissionRouter);
apiRouter.use("/courses/:courseId", courseMaterialRouter);
apiRouter.use("/courses/:courseId", courseAssignmentRouter);
apiRouter.use("/payments", paymentRouter);
apiRouter.use("/admissions", admissionRouter);
apiRouter.use("/requisitions", requisitionRouter);
apiRouter.use("/archive", archiveRouter);
apiRouter.use("/reports", reportRouter);
apiRouter.use("/communications", communicationRouter);
apiRouter.use("/notifications", notificationRouter);
apiRouter.use("/finance", financeRouter);
apiRouter.use("/mailer", mailerRouter);

apiRouter.use("/uploads", uploadRouter);
apiRouter.use("/records", recordRouter);

