import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import request from "supertest";
import "dotenv/config";
import { parseDatabaseUrl } from "../../src/config/databaseUrl.js";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("Set TEST_DATABASE_URL to a dedicated MySQL database ending in _test");
const testDatabase = parseDatabaseUrl(testUrl);
if (!testDatabase.database.toLowerCase().endsWith("_test")) {
  throw new Error("TEST_DATABASE_URL must use a dedicated database ending in _test");
}
if (process.env.DATABASE_URL) {
  const appDatabase = parseDatabaseUrl(process.env.DATABASE_URL);
  if (appDatabase.host === testDatabase.host && appDatabase.port === testDatabase.port && appDatabase.database.toLowerCase() === testDatabase.database.toLowerCase()) {
    throw new Error("TEST_DATABASE_URL must be different from DATABASE_URL");
  }
}
process.env.DATABASE_URL = testUrl;
process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_MAX = "500";
process.env.RATE_LIMIT_WINDOW_MS = "60000";
process.env.SESSION_IDLE_TIMEOUT_MS = "60000";
process.env.STORAGE_DRIVER = "local";
process.env.UPLOAD_DIR = "uploads-test";

const { app } = await import("../../src/app.js");
const { prisma } = await import("../../src/config/database.js");
const { hashPassword } = await import("../../src/core/security/password.js");
const { authService } = await import("../../src/modules/auth/auth.service.js");

const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFgABAQEAAAAAAAAAAAAAAAAABgUEB/aAAgBAQABPxD5H/9k=",
  "base64",
);

async function resetDb() {
  await prisma.assessmentSnapshot.deleteMany();
  await prisma.assessmentIntegrityEvent.deleteMany();
  await prisma.assessmentAttemptQuestion.deleteMany();
  await prisma.assessmentAnswer.deleteMany();
  await prisma.assessmentAttempt.deleteMany();
  await prisma.assessmentChoice.deleteMany();
  await prisma.assessmentQuestion.deleteMany();
  await prisma.assessmentSection.deleteMany();
  await prisma.assessment.deleteMany();
  await prisma.enrollment.deleteMany();
  await prisma.courseLecturer.deleteMany();
  await prisma.course.deleteMany();
  await prisma.academicPeriod.deleteMany();
  await prisma.program.deleteMany();
  await prisma.userSession.deleteMany();
  await prisma.student.deleteMany();
  await prisma.user.deleteMany();
}

async function tokenFor(userId: string, role: "LECTURER" | "HEAD_OF_PROGRAMS" | "STUDENT" | "SYSTEM_ADMIN") {
  return (await authService.createSessionToken(userId, role)).token;
}

async function seedPaper() {
  const passwordHash = await hashPassword("Password123!");
  const lecturer = await prisma.user.create({ data: { firstName: "Ada", surname: "Lecturer", email: "ada.lecturer@hosom.test", passwordHash, role: "LECTURER" } });
  const hop = await prisma.user.create({ data: { firstName: "Ruth", surname: "Hop", email: "ruth.hop@hosom.test", passwordHash, role: "HEAD_OF_PROGRAMS" } });
  const studentUser = await prisma.user.create({ data: { firstName: "Thoko", surname: "Banda", email: "thoko.student@hosom.test", passwordHash, role: "STUDENT" } });
  const student = await prisma.student.create({ data: { userId: studentUser.id, studentNumber: "HOSOM/2026/014", status: "ACTIVE" } });
  const course = await prisma.course.create({ data: { code: "TH101", title: "Theology", status: "ACTIVE" } });
  await prisma.courseLecturer.create({ data: { courseId: course.id, lecturerId: lecturer.id } });
  await prisma.enrollment.create({ data: { studentId: student.id, courseId: course.id, status: "ACTIVE" } });
  return {
    lecturerToken: await tokenFor(lecturer.id, "LECTURER"),
    hopToken: await tokenFor(hop.id, "HEAD_OF_PROGRAMS"),
    studentToken: await tokenFor(studentUser.id, "STUDENT"),
    studentUserId: studentUser.id,
    courseId: course.id,
  };
}

async function publishExam(tokens: Awaited<ReturnType<typeof seedPaper>>) {
  const opensAt = new Date(Date.now() - 60_000).toISOString();
  const closesAt = new Date(Date.now() + 3_600_000).toISOString();
  const created = await request(app)
    .post("/api/assessments")
    .set("Authorization", `Bearer ${tokens.lecturerToken}`)
    .send({
      courseId: tokens.courseId,
      kind: "EXAM",
      title: "Locked paper",
      durationMinutes: 30,
      opensAt,
      closesAt,
      maxAttempts: 1,
      shuffleQuestions: true,
      shuffleChoices: true,
      resultsRelease: "MANUAL",
      showAnswers: false,
      questions: [
        {
          type: "MCQ",
          text: "Which option is correct?",
          marks: 1,
          choices: [
            { text: "Yes", isCorrect: true },
            { text: "No", isCorrect: false },
          ],
        },
        {
          type: "MCQ",
          text: "Second question?",
          marks: 1,
          choices: [
            { text: "A", isCorrect: true },
            { text: "B", isCorrect: false },
          ],
        },
      ],
    });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.data.id as string;
  const submitted = await request(app).post(`/api/assessments/${id}/submit`).set("Authorization", `Bearer ${tokens.lecturerToken}`);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  const approved = await request(app).post(`/api/assessments/${id}/approve`).set("Authorization", `Bearer ${tokens.hopToken}`).send({});
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  return id;
}

beforeEach(async () => {
  await resetDb();
});
after(async () => {
  try {
    await resetDb();
  } finally {
    await prisma.$disconnect();
  }
});

test("locked sitting hides keys, returns one question, binds session, and allows an early hand-in only when complete", async () => {
  const tokens = await seedPaper();
  const paperId = await publishExam(tokens);

  const staffLive = await request(app).get(`/api/assessments/${paperId}`).set("Authorization", `Bearer ${tokens.lecturerToken}`);
  assert.equal(staffLive.status, 200);
  assert.equal(staffLive.body.data.questions[0].choices.some((choice: { isCorrect: boolean }) => choice.isCorrect), true);

  const started = await request(app).post(`/api/assessments/${paperId}/attempts`).set("Authorization", `Bearer ${tokens.studentToken}`);
  assert.equal(started.status, 201, JSON.stringify(started.body));
  const attemptId = started.body.data.attempt.id as string;
  assert.equal(started.body.data.questions.length, 1);
  assert.equal(started.body.data.sitting.questionCount, 2);
  assert.equal(started.body.data.questions[0].choices.some((choice: { isCorrect?: boolean }) => choice.isCorrect !== undefined), false);

  const otherSession = await tokenFor(tokens.studentUserId, "STUDENT");
  const locked = await request(app).get(`/api/assessment-attempts/${attemptId}`).set("Authorization", `Bearer ${otherSession}`);
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, "SITTING_LOCKED");

  const blocked = await request(app)
    .put(`/api/assessment-attempts/${attemptId}/answers`)
    .set("Authorization", `Bearer ${tokens.studentToken}`)
    .send({ answers: [{ questionId: started.body.data.questions[0].id, choiceId: started.body.data.questions[0].choices[0].id }] });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, "CAMERA_REQUIRED");

  const identity = await request(app)
    .post(`/api/assessment-attempts/${attemptId}/snapshots?kind=identity`)
    .set("Authorization", `Bearer ${tokens.studentToken}`)
    .attach("file", JPEG, { filename: "identity.jpg", contentType: "image/jpeg" });
  assert.equal(identity.status, 201, JSON.stringify(identity.body));

  const saved = await request(app)
    .put(`/api/assessment-attempts/${attemptId}/answers`)
    .set("Authorization", `Bearer ${tokens.studentToken}`)
    .send({ answers: [{ questionId: started.body.data.questions[0].id, choiceId: started.body.data.questions[0].choices[0].id }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  const early = await request(app).post(`/api/assessment-attempts/${attemptId}/submit`).set("Authorization", `Bearer ${tokens.studentToken}`).send({ answers: [] });
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, "ANSWERS_INCOMPLETE");

  const exited = await request(app).post(`/api/assessment-attempts/${attemptId}/exit`).set("Authorization", `Bearer ${tokens.studentToken}`);
  assert.equal(exited.status, 409);
  assert.equal(exited.body.error.code, "ANSWERS_INCOMPLETE");

  const second = await request(app)
    .post(`/api/assessment-attempts/${attemptId}/navigate`)
    .set("Authorization", `Bearer ${tokens.studentToken}`)
    .send({ index: 1 });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const secondQuestion = second.body.data.questions[0];
  const completed = await request(app)
    .post(`/api/assessment-attempts/${attemptId}/submit`)
    .set("Authorization", `Bearer ${tokens.studentToken}`)
    .send({ answers: [{ questionId: secondQuestion.id, choiceId: secondQuestion.choices[0].id }] });
  assert.equal(completed.status, 200, JSON.stringify(completed.body));
  assert.equal(completed.body.data.attempt.status, "SUBMITTED");
  assert.equal(completed.body.data.attempt.autoSubmitted, false);

  const stillOpen = await request(app).get(`/api/assessment-attempts/${attemptId}`).set("Authorization", `Bearer ${tokens.studentToken}`);
  assert.equal(stillOpen.status, 200);
  assert.equal(stillOpen.body.data.attempt.status, "SUBMITTED");

  const invigilation = await request(app).get(`/api/assessments/${paperId}/invigilate`).set("Authorization", `Bearer ${tokens.lecturerToken}`);
  assert.equal(invigilation.status, 200, JSON.stringify(invigilation.body));
  assert.equal(invigilation.body.data.sitters.length, 0);
});

test("time-up submits a partial sitting immediately and leaves unanswered questions at zero", async () => {
  const tokens = await seedPaper();
  const paperId = await publishExam(tokens);
  const started = await request(app).post(`/api/assessments/${paperId}/attempts`).set("Authorization", `Bearer ${tokens.studentToken}`);
  assert.equal(started.status, 201, JSON.stringify(started.body));
  const attemptId = started.body.data.attempt.id as string;
  const firstQuestion = started.body.data.questions[0];
  const storedQuestion = await prisma.assessmentQuestion.findUniqueOrThrow({ where: { id: firstQuestion.id }, include: { choices: true } });
  const correctChoice = storedQuestion.choices.find((choice) => choice.isCorrect);
  assert.ok(correctChoice);

  const identity = await request(app)
    .post(`/api/assessment-attempts/${attemptId}/snapshots?kind=identity`)
    .set("Authorization", `Bearer ${tokens.studentToken}`)
    .attach("file", JPEG, { filename: "identity.jpg", contentType: "image/jpeg" });
  assert.equal(identity.status, 201, JSON.stringify(identity.body));
  const saved = await request(app)
    .put(`/api/assessment-attempts/${attemptId}/answers`)
    .set("Authorization", `Bearer ${tokens.studentToken}`)
    .send({ answers: [{ questionId: firstQuestion.id, choiceId: correctChoice.id }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  await prisma.assessmentAttempt.update({ where: { id: attemptId }, data: { dueAt: new Date(Date.now() - 1_000) } });
  const submitted = await request(app).post(`/api/assessment-attempts/${attemptId}/submit`).set("Authorization", `Bearer ${tokens.studentToken}`).send({ answers: [] });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data.attempt.status, "SUBMITTED");
  assert.equal(submitted.body.data.attempt.autoSubmitted, true);

  const scored = await prisma.assessmentAttempt.findUniqueOrThrow({ where: { id: attemptId }, select: { score: true, maxScore: true } });
  assert.equal(scored.score, 1);
  assert.equal(scored.maxScore, 2);
  assert.equal(await prisma.assessmentAnswer.count({ where: { attemptId } }), 1);
});

test("lecturer unlock lets the next sitting request rebind", async () => {
  const tokens = await seedPaper();
  const paperId = await publishExam(tokens);
  const started = await request(app).post(`/api/assessments/${paperId}/attempts`).set("Authorization", `Bearer ${tokens.studentToken}`);
  const attemptId = started.body.data.attempt.id as string;
  const otherSession = await tokenFor(tokens.studentUserId, "STUDENT");
  const locked = await request(app).get(`/api/assessment-attempts/${attemptId}`).set("Authorization", `Bearer ${otherSession}`);
  assert.equal(locked.status, 409);

  const unlocked = await request(app)
    .post(`/api/assessments/${paperId}/attempts/${attemptId}/unlock`)
    .set("Authorization", `Bearer ${tokens.lecturerToken}`);
  assert.equal(unlocked.status, 200, JSON.stringify(unlocked.body));

  const rebound = await request(app).get(`/api/assessment-attempts/${attemptId}`).set("Authorization", `Bearer ${otherSession}`);
  assert.equal(rebound.status, 200, JSON.stringify(rebound.body));
  assert.equal(rebound.body.data.attempt.status, "IN_PROGRESS");
});
