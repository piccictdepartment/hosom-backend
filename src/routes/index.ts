
import { Router } from "express";
import { maintenanceGuard } from "../middleware/maintenance.js";
import { auditTrail } from "../modules/audit-logs/audit.service.js";
import { auditRouter } from "../modules/audit-logs/audit.routes.js";
import { adminMounts } from "../modules/system-admin/admin.routes.js";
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

// TODO: restore once src/modules/uploads is pushed (was ignored by .gitignore)
// import { uploadRouter } from "../modules/uploads/upload.routes.js";
import { recordRouter } from "../modules/records/record.routes.js";
import { paymentRouter } from "../modules/payments/payment.routes.js";
import { liveClassRouter } from "../modules/live-classes/liveClass.routes.js";
import { lecturerRouter } from "../modules/lecturers/lecturer.routes.js";
import { academicPeriodRouter } from "../modules/academic-periods/academicPeriod.routes.js";
import { academicYearRouter } from "../modules/academic-years/academicYear.routes.js";
import { timetableRouter } from "../modules/timetable/timetable.routes.js";
import { questionBankRouter } from "../modules/question-bank/questionBank.routes.js";
import { gradingRouter } from "../modules/grading/grading.routes.js";
import { learningRouter } from "../modules/learning/learning.routes.js";
import { fileRouter } from "../modules/files/file.routes.js";
import { assessmentRouter, attemptRouter } from "../modules/assessments/assessment.routes.js";
import { requisitionRouter } from "../modules/requisitions/requisition.routes.js";
import { archiveRouter } from "../modules/archive/archive.routes.js";
import { reportRouter } from "../modules/reports/report.routes.js";
import { communicationRouter } from "../modules/communications/communication.routes.js";
import { notificationRouter } from "../modules/notifications/notification.routes.js";
import { financeRouter } from "../modules/finance/finance.routes.js";
import { externalMailRouter } from "../modules/external-mail/external-mail.routes.js";
import { mailerRouter } from "../modules/mailer/mailer.routes.js";

export const apiRouter = Router();

/** Every mounted router, in order. Also read by the permission matrix. */
export const apiMounts = [
  ["/auth", authRouter],
  ["/users", userRouter],
  ["/programs", programRouter],
  ["/courses", courseRouter],
  ["/hop-programs", hopProgramRouter],
  ["/hop-courses", hopCourseRouter],
  ["/enrollments", enrollmentRouter],
  ["/students", studentRouter],
  ["/materials", materialRouter],
  ["/assignments", assignmentRouter],
  ["/submissions", submissionRouter],
  ["/courses/:courseId", courseMaterialRouter],
  ["/courses/:courseId", courseAssignmentRouter],
  ["/payments", paymentRouter],
  ["/admissions", admissionRouter],
  ["/requisitions", requisitionRouter],
  ["/archive", archiveRouter],
  ["/reports", reportRouter],
  ["/communications", communicationRouter],
  ["/notifications", notificationRouter],
  ["/finance", financeRouter],
  ["/external-mail", externalMailRouter],
  ["/mailer", mailerRouter],
  ["/live-classes", liveClassRouter],
  ["/lecturers", lecturerRouter],
  ["/academic-periods", academicPeriodRouter],
  ["/academic-years", academicYearRouter],
  ["/timetable", timetableRouter],
  ["/question-bank", questionBankRouter],
  ["/grading", gradingRouter],
  ["/learning", learningRouter],
  // Multiple-choice quizzes and exams, and students' sittings of them.
  ["/assessments", assessmentRouter],
  ["/assessment-attempts", attemptRouter],
  // Authenticated downloads for course materials, assignment briefs and submissions.
  ["/uploads", fileRouter],
  ["/records", recordRouter],
  ["/audit-logs", auditRouter],
  ...adminMounts,
] as const satisfies ReadonlyArray<readonly [string, Router]>;

// Maintenance mode and the audit trail apply to every API route.
apiRouter.use(maintenanceGuard);
apiRouter.use(auditTrail);

// TODO: restore once src/modules/uploads is pushed (was ignored by .gitignore)
// apiRouter.use("/uploads", uploadRouter);

for (const [path, router] of apiMounts) {
  apiRouter.use(path, router);
}
