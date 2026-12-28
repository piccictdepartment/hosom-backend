import { prisma } from "../../config/database.js";
import { AppError } from "../../core/errors/AppError.js";
import type {
  AssignmentStatus,
  Prisma,
  Role,
  SubmissionStatus,
} from "../../generated/prisma/client.js";
import {
  assertCourseTeachingAccess,
  assertStudentEnrolled,
  isAcademicOversightRole,
  requireCourse,
  requireStudentForUser,
} from "../../utils/courseAccess.js";
import { assignmentRepository } from "./assignment.repository.js";
import type {
  CreateAssignmentInput,
  GradeSubmissionInput,
  ListAssignmentsQuery,
  ListSubmissionsQuery,
  SubmitAssignmentInput,
  UpdateAssignmentInput,
} from "./assignment.types.js";
import { storageService } from "../../integrations/storage/storage.service.js";
import { notifyLater } from "../notifications/notification.service.js";

function courseLabel(course: { code: string; title: string } | null | undefined) {
  return course ? `${course.code} ${course.title}` : "your course";
}

/** Tells enrolled students a new assignment is open. */
function announceAssignment(row: { id: string; title: string; courseId: string; deadline: Date; course?: { code: string; title: string } | null }, actorId: string) {
  notifyLater(
    { courseStudents: [row.courseId], except: [actorId] },
    {
      title: "New assignment",
      message: `"${row.title}" has been posted in ${courseLabel(row.course)}. Due ${row.deadline.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.`,
      entityType: "assignment",
      entityId: row.id,
      href: "/portal/student/learning-space",
    },
  );
}

const LOCKED_SUBMISSION_STATUSES: readonly SubmissionStatus[] = [
  "MARKED",
  "READY_FOR_REVIEW",
  "SUBMITTED_FOR_REVIEW",
  "APPROVED",
  "PUBLISHED",
];

function sanitizeSubmissionForStudent<
  T extends { status: SubmissionStatus; mark: number | null; feedback: string | null; gradedById: string | null; gradedAt: Date | null; gradedBy: unknown },
>(submission: T): T {
  if (submission.status === "PUBLISHED") {
    return submission;
  }
  return {
    ...submission,
    mark: null,
    feedback: null,
    gradedById: null,
    gradedAt: null,
    gradedBy: null,
  };
}

export const assignmentService = {
  async create(userId: string, role: Role, input: CreateAssignmentInput) {
    await requireCourse(input.courseId);
    await assertCourseTeachingAccess(userId, role, input.courseId);

    const status = input.status ?? "DRAFT";
    const created = await assignmentRepository.create({
      courseId: input.courseId,
      createdById: userId,
      title: input.title,
      instructions: input.instructions,
      totalMarks: input.totalMarks ?? 100,
      submissionFormat: input.submissionFormat ?? "BOTH",
      attachmentName: input.attachmentName ?? null,
      attachmentUrl: input.attachmentUrl ?? null,
      deadline: new Date(input.deadline),
      allowLate: input.allowLate ?? false,
      status,
      publishedAt: status === "PUBLISHED" ? new Date() : null,
    });
    if (status === "PUBLISHED") announceAssignment(created, userId);
    return created;
  },

  async list(userId: string, role: Role, query: ListAssignmentsQuery) {
    if (query.courseId) {
      await requireCourse(query.courseId);
    }

    const extraWhere: Prisma.AssignmentWhereInput = {};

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
            assignments: [],
            pagination: { page: query.page || 1, limit: query.limit || 20, total: 0, totalPages: 0 },
          };
        }
        extraWhere.courseId = { in: courseIds };
      }

      extraWhere.status = { in: ["PUBLISHED", "CLOSED"] };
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
            assignments: [],
            pagination: { page: query.page || 1, limit: query.limit || 20, total: 0, totalPages: 0 },
          };
        }
        extraWhere.courseId = { in: courseIds };
      }
    } else if (!isAcademicOversightRole(role)) {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to view assignments");
    }

    const { assignments, total, page, limit } = await assignmentRepository.findMany(
      role === "STUDENT" ? { ...query, status: undefined } : query,
      extraWhere,
    );

    return {
      assignments,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  },

  async getById(userId: string, role: Role, id: string) {
    const assignment = await assignmentRepository.findById(id);
    if (!assignment) {
      throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "Assignment not found");
    }

    if (role === "STUDENT") {
      await assertStudentEnrolled(userId, assignment.courseId);
      if (assignment.status !== "PUBLISHED" && assignment.status !== "CLOSED") {
        throw new AppError(403, "ASSIGNMENT_UNAVAILABLE", "This assignment is not published");
      }
      return assignment;
    }

    await assertCourseTeachingAccess(userId, role, assignment.courseId);
    return assignment;
  },

  async update(userId: string, role: Role, id: string, input: UpdateAssignmentInput) {
    const existing = await assignmentRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "Assignment not found");
    }
    await assertCourseTeachingAccess(userId, role, existing.courseId);

    const nextStatus = input.status ?? existing.status;
    const updated = await assignmentRepository.update(id, {
      ...input,
      ...(input.deadline !== undefined ? { deadline: new Date(input.deadline) } : {}),
      publishedAt:
        nextStatus === "PUBLISHED" && !existing.publishedAt ? new Date() : existing.publishedAt,
    });
    if (input.attachmentUrl !== undefined && existing.attachmentUrl && existing.attachmentUrl !== input.attachmentUrl) {
      await storageService.discard(existing.attachmentUrl);
    }
    if (nextStatus === "PUBLISHED" && existing.status !== "PUBLISHED") {
      announceAssignment(updated, userId);
    } else if (nextStatus === "PUBLISHED" && input.deadline !== undefined && new Date(input.deadline).getTime() !== existing.deadline.getTime()) {
      notifyLater(
        { courseStudents: [existing.courseId], except: [userId] },
        {
          title: "Assignment deadline changed",
          message: `"${updated.title}" in ${courseLabel(updated.course)} is now due ${updated.deadline.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.`,
          entityType: "assignment",
          entityId: id,
          href: "/portal/student/learning-space",
        },
      );
    }
    return updated;
  },

  async updateStatus(userId: string, role: Role, id: string, status: AssignmentStatus) {
    const existing = await assignmentRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "Assignment not found");
    }
    await assertCourseTeachingAccess(userId, role, existing.courseId);

    const updated = await assignmentRepository.update(id, {
      status,
      publishedAt: status === "PUBLISHED" ? existing.publishedAt ?? new Date() : existing.publishedAt,
    });
    if (status === "PUBLISHED" && existing.status !== "PUBLISHED") announceAssignment(updated, userId);
    if (status === "CLOSED" && existing.status === "PUBLISHED") {
      notifyLater(
        { courseStudents: [existing.courseId], except: [userId] },
        { title: "Assignment closed", message: `"${updated.title}" in ${courseLabel(updated.course)} is no longer accepting submissions.`, entityType: "assignment", entityId: id, href: "/portal/student/learning-space" },
      );
    }
    return updated;
  },

  async delete(userId: string, role: Role, id: string) {
    const existing = await assignmentRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "Assignment not found");
    }
    await assertCourseTeachingAccess(userId, role, existing.courseId);
    const submissionFiles = await prisma.assignmentSubmission.findMany({
      where: { assignmentId: id, attachmentUrl: { not: null } },
      select: { attachmentUrl: true },
    });
    await assignmentRepository.delete(id);
    await Promise.all([existing.attachmentUrl, ...submissionFiles.map((row) => row.attachmentUrl)].map((url) => storageService.discard(url)));
  },

  async submit(userId: string, assignmentId: string, input: SubmitAssignmentInput) {
    const assignment = await assignmentRepository.findById(assignmentId);
    if (!assignment) {
      throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "Assignment not found");
    }

    const student = await assertStudentEnrolled(userId, assignment.courseId);

    if (assignment.status !== "PUBLISHED") {
      throw new AppError(
        400,
        "ASSIGNMENT_NOT_OPEN",
        "Submissions are only accepted for published assignments",
      );
    }

    if (assignment.submissionFormat === "FILE" && !input.attachmentName && !input.attachmentUrl) {
      throw new AppError(400, "ATTACHMENT_REQUIRED", "This assignment requires a file attachment");
    }
    if (assignment.submissionFormat === "TEXT" && !input.answerText?.trim()) {
      throw new AppError(400, "ANSWER_TEXT_REQUIRED", "This assignment requires a written answer");
    }

    const now = new Date();
    const isPastDeadline = now > assignment.deadline;
    if (input.status !== "DRAFT" && isPastDeadline && !assignment.allowLate) {
      throw new AppError(400, "DEADLINE_PASSED", "Assignment submission deadline has passed");
    }

    const existing = await assignmentRepository.findSubmissionByAssignmentAndStudent(
      assignmentId,
      student.id,
    );
    if (existing && LOCKED_SUBMISSION_STATUSES.includes(existing.status)) {
      throw new AppError(
        409,
        "SUBMISSION_LOCKED",
        "Submission has already been marked or locked for review",
      );
    }

    const nextStatus: SubmissionStatus = input.status === "DRAFT" ? "DRAFT" : "SUBMITTED";
    const submission = await assignmentRepository.upsertSubmission(
      assignmentId,
      student.id,
      {
        assignmentId,
        studentId: student.id,
        answerText: input.answerText ?? null,
        attachmentName: input.attachmentName ?? null,
        attachmentUrl: input.attachmentUrl ?? null,
        attachmentMimeType: input.attachmentMimeType ?? null,
        attachmentSize: input.attachmentSize ?? null,
        status: nextStatus,
        submittedAt: now,
        isLate: isPastDeadline,
      },
      {
        answerText: input.answerText ?? null,
        attachmentName: input.attachmentName ?? null,
        attachmentUrl: input.attachmentUrl ?? null,
        attachmentMimeType: input.attachmentMimeType ?? null,
        attachmentSize: input.attachmentSize ?? null,
        status: nextStatus,
        submittedAt: now,
        isLate: isPastDeadline,
      },
    );

    // A resubmitted file replaces the old one.
    if (existing?.attachmentUrl && existing.attachmentUrl !== (input.attachmentUrl ?? null)) {
      await storageService.discard(existing.attachmentUrl);
    }
    if (nextStatus === "SUBMITTED") {
      const name = `${submission.student.user.firstName} ${submission.student.user.surname}`;
      const resubmitted = existing && existing.status !== "DRAFT";
      notifyLater(
        { courseLecturers: [assignment.courseId], users: [assignment.createdById], except: [userId] },
        {
          title: resubmitted ? "Assignment resubmitted" : "New assignment submission",
          message: `${name} ${resubmitted ? "updated their submission for" : "submitted"} "${assignment.title}" (${courseLabel(assignment.course)})${isPastDeadline ? " after the deadline" : ""}.`,
          entityType: "assignment-submission",
          entityId: submission.id,
          href: "/portal/lecturer/submissions",
        },
      );
      notifyLater(
        { users: [userId] },
        {
          title: "Submission received",
          message: `Your work for "${assignment.title}" was received${isPastDeadline ? " (late)" : ""}. You'll be notified when it's marked.`,
          entityType: "assignment-submission",
          entityId: submission.id,
          href: "/portal/student/learning-space",
        },
      );
    }
    return sanitizeSubmissionForStudent(submission);
  },

  async getMySubmission(userId: string, assignmentId: string) {
    const assignment = await assignmentRepository.findById(assignmentId);
    if (!assignment) {
      throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "Assignment not found");
    }

    const student = await assertStudentEnrolled(userId, assignment.courseId);
    const submission = await assignmentRepository.findSubmissionByAssignmentAndStudent(
      assignmentId,
      student.id,
    );
    if (!submission) {
      throw new AppError(404, "SUBMISSION_NOT_FOUND", "You have not submitted this assignment yet");
    }

    return sanitizeSubmissionForStudent(submission);
  },

  async listSubmissions(
    userId: string,
    role: Role,
    assignmentId: string,
    query: ListSubmissionsQuery,
  ) {
    const assignment = await assignmentRepository.findById(assignmentId);
    if (!assignment) {
      throw new AppError(404, "ASSIGNMENT_NOT_FOUND", "Assignment not found");
    }

    await assertCourseTeachingAccess(userId, role, assignment.courseId);

    const { submissions, total, page, limit } =
      await assignmentRepository.findSubmissionsByAssignment(assignmentId, query);

    return {
      submissions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  },

  async getSubmissionById(userId: string, role: Role, submissionId: string) {
    const submission = await assignmentRepository.findSubmissionById(submissionId);
    if (!submission) {
      throw new AppError(404, "SUBMISSION_NOT_FOUND", "Submission not found");
    }

    if (role === "STUDENT") {
      const student = await requireStudentForUser(userId);
      if (submission.studentId !== student.id) {
        throw new AppError(403, "FORBIDDEN", "You can only view your own submissions");
      }
      return sanitizeSubmissionForStudent(submission);
    }

    await assertCourseTeachingAccess(userId, role, submission.assignment.courseId);
    return submission;
  },

  async gradeSubmission(
    userId: string,
    role: Role,
    submissionId: string,
    input: GradeSubmissionInput,
  ) {
    const submission = await assignmentRepository.findSubmissionById(submissionId);
    if (!submission) {
      throw new AppError(404, "SUBMISSION_NOT_FOUND", "Submission not found");
    }

    await assertCourseTeachingAccess(userId, role, submission.assignment.courseId);

    if (submission.status === "DRAFT") {
      throw new AppError(400, "SUBMISSION_NOT_SUBMITTED", "Cannot grade a draft submission");
    }

    if (input.mark > submission.assignment.totalMarks) {
      throw new AppError(
        400,
        "MARK_EXCEEDS_TOTAL",
        `Mark cannot exceed total marks (${submission.assignment.totalMarks})`,
      );
    }

    const graded = await assignmentRepository.updateSubmission(submissionId, {
      mark: input.mark,
      feedback: input.feedback ?? null,
      status: input.status ?? "MARKED",
      gradedById: userId,
      gradedAt: new Date(),
    });
    const wasMarked = submission.mark !== null;
    notifyLater(
      { users: [submission.student.user.id] },
      {
        title: wasMarked ? "Assignment re-marked" : "Assignment marked",
        message: `Your lecturer has ${wasMarked ? "updated the mark for" : "marked"} "${submission.assignment.title}": ${input.mark}/${submission.assignment.totalMarks}. Open it to see their comments.`,
        entityType: "assignment-submission",
        entityId: submissionId,
        href: "/portal/student/learning-space",
      },
    );
    if (graded.status === "READY_FOR_REVIEW" || graded.status === "SUBMITTED_FOR_REVIEW") {
      notifyLater(
        { roles: ["HEAD_OF_PROGRAMS"], except: [userId] },
        { title: "Marks ready for review", message: `Marks for "${submission.assignment.title}" (${courseLabel(submission.assignment.course)}) are waiting for your approval.`, entityType: "assignment-submission", entityId: submissionId, href: "/portal/head-of-programs/results-approval" },
      );
    }
    return graded;
  },

  async updateSubmissionStatus(
    userId: string,
    role: Role,
    submissionId: string,
    status: SubmissionStatus,
  ) {
    const submission = await assignmentRepository.findSubmissionById(submissionId);
    if (!submission) {
      throw new AppError(404, "SUBMISSION_NOT_FOUND", "Submission not found");
    }

    if (status === "APPROVED" || status === "CHANGES_REQUESTED") {
      if (!["HEAD_OF_PROGRAMS", "DIRECTOR", "SYSTEM_ADMIN"].includes(role)) {
        throw new AppError(403, "FORBIDDEN", "Only Head of Programs or leadership can approve results");
      }
    } else if (status === "PUBLISHED") {
      if (!["SECRETARIAT", "HEAD_OF_PROGRAMS", "SYSTEM_ADMIN"].includes(role)) {
        throw new AppError(403, "FORBIDDEN", "Only Secretariat or Head of Programs can publish results");
      }
    } else {
      await assertCourseTeachingAccess(userId, role, submission.assignment.courseId);
    }

    const updated = await assignmentRepository.updateSubmission(submissionId, { status });
    if (status !== submission.status) notifySubmissionStatus(submission, status, userId);
    return updated;
  },
};

/** Moves marks through review: lecturer → Head of Programs → Secretariat → student. */
function notifySubmissionStatus(
  submission: {
    id: string;
    assignment: { title: string; courseId: string; course: { code: string; title: string } | null };
    student: { user: { id: string; firstName: string; surname: string } };
  },
  status: SubmissionStatus,
  actorId: string,
) {
  const what = `"${submission.assignment.title}" (${courseLabel(submission.assignment.course)})`;
  const student = `${submission.student.user.firstName} ${submission.student.user.surname}`;
  const base = { entityType: "assignment-submission", entityId: submission.id };
  if (status === "READY_FOR_REVIEW" || status === "SUBMITTED_FOR_REVIEW") {
    notifyLater({ roles: ["HEAD_OF_PROGRAMS"], except: [actorId] }, { ...base, title: "Marks submitted for review", message: `Marks for ${student} on ${what} are waiting for your approval.`, href: "/portal/head-of-programs/results-approval" });
  } else if (status === "CHANGES_REQUESTED") {
    notifyLater({ courseLecturers: [submission.assignment.courseId], except: [actorId] }, { ...base, title: "Changes requested on marks", message: `Head of Programs asked for changes to ${student}'s marks on ${what}.`, href: "/portal/lecturer/marks" });
  } else if (status === "APPROVED") {
    notifyLater({ courseLecturers: [submission.assignment.courseId], except: [actorId] }, { ...base, title: "Marks approved", message: `${student}'s marks on ${what} were approved.`, href: "/portal/lecturer/marks" });
    notifyLater({ roles: ["SECRETARIAT"], except: [actorId] }, { ...base, title: "Results ready to publish", message: `Approved marks for ${what} are ready to publish to students.`, href: "/portal/secretariat/results-publication" });
  } else if (status === "PUBLISHED") {
    notifyLater({ users: [submission.student.user.id] }, { ...base, title: "Result published", message: `Your final result for ${what} has been published.`, href: "/portal/student/results" });
  }
}
