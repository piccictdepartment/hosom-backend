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
  if (
    appDatabase.host === testDatabase.host &&
    appDatabase.port === testDatabase.port &&
    appDatabase.database.toLowerCase() === testDatabase.database.toLowerCase()
  ) {
    throw new Error("TEST_DATABASE_URL must be different from DATABASE_URL");
  }
}
process.env.DATABASE_URL = testUrl;
process.env.NODE_ENV = "test";
process.env.RATE_LIMIT_MAX = "500";
process.env.RATE_LIMIT_WINDOW_MS = "60000";
process.env.SESSION_IDLE_TIMEOUT_MS = "60000";

const { app } = await import("../../src/app.js");
const { prisma } = await import("../../src/config/database.js");
const { hashPassword } = await import("../../src/core/security/password.js");
const { authService } = await import("../../src/modules/auth/auth.service.js");

const YOUTUBE_ID = "jNQXAC9IVRw";
const YOUTUBE_URL = `https://www.youtube.com/watch?v=${YOUTUBE_ID}`;
const OTHER_YOUTUBE_ID = "dQw4w9wgGcQ";

async function createAdminToken() {
  const passwordHash = await hashPassword("TestAdminPassword123!");
  const admin = await prisma.user.create({
    data: {
      firstName: "Test",
      surname: "Administrator",
      email: "youtube-admin@hosom.test",
      passwordHash,
      role: "SYSTEM_ADMIN",
    },
  });
  const session = await authService.createSessionToken(admin.id, admin.role);
  return session.token;
}

async function resetDb() {
  await prisma.videoWatchProgress.deleteMany();
  await prisma.materialProgress.deleteMany();
  await prisma.feeReceipt.deleteMany();
  await prisma.feePayment.deleteMany();
  await prisma.studentFeeAccount.deleteMany();
  await prisma.feeStructure.deleteMany();
  await prisma.assignmentSubmission.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.learningMaterial.deleteMany();
  await prisma.courseUnit.deleteMany();
  await prisma.enrollment.deleteMany();
  await prisma.courseLecturer.deleteMany();
  await prisma.liveClass.deleteMany();
  await prisma.course.deleteMany();
  await prisma.academicPeriod.deleteMany();
  await prisma.program.deleteMany();
  await prisma.passwordResetToken.deleteMany();
  await prisma.userSession.deleteMany();
  await prisma.student.deleteMany();
  await prisma.user.deleteMany();
}

async function setupCourse() {
  const adminToken = await createAdminToken();
  const lecturer = await request(app)
    .post("/api/auth/register")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      firstName: "YouTube",
      surname: "Lecturer",
      email: "youtube-lecturer@hosom.test",
      password: "Password123!",
      role: "LECTURER",
    })
    .expect(201);
  const lecturerToken = lecturer.body.data.token as string;
  const lecturerId = lecturer.body.data.user.id as string;

  const secretariat = await request(app)
    .post("/api/auth/register")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      firstName: "YouTube",
      surname: "Secretariat",
      email: "youtube-secretariat@hosom.test",
      password: "Password123!",
      role: "SECRETARIAT",
    })
    .expect(201);

  const enrolled = await request(app)
    .post("/api/students/register")
    .send({
      firstName: "YouTube",
      surname: "Student",
      email: "youtube-student@hosom.test",
      password: "Password123!",
    })
    .expect(201);
  const studentToken = enrolled.body.data.token as string;
  const studentId = enrolled.body.data.student.id as string;

  const outsider = await request(app)
    .post("/api/students/register")
    .send({
      firstName: "Outsider",
      surname: "Student",
      email: "youtube-outsider@hosom.test",
      password: "Password123!",
    })
    .expect(201);

  await request(app)
    .patch(`/api/students/${studentId}/status`)
    .set("Authorization", `Bearer ${secretariat.body.data.token}`)
    .send({ status: "ACTIVE" })
    .expect(200);

  const course = await prisma.course.create({
    data: { code: "DT101", title: "Old Testament Survey", credits: 3 },
  });
  await prisma.courseLecturer.create({ data: { courseId: course.id, lecturerId } });
  await prisma.enrollment.create({
    data: { studentId, courseId: course.id, status: "ACTIVE" },
  });

  return {
    course,
    lecturerToken,
    studentToken,
    outsiderToken: outsider.body.data.token as string,
    studentId,
  };
}

async function createNotes(lecturerToken: string, courseId: string) {
  const created = await request(app)
    .post(`/api/courses/${courseId}/materials`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({
      title: "Biblical Theology notes",
      type: "PDF_DOCUMENT",
      body: "Read the uploaded notes.",
    })
    .expect(201);
  await request(app)
    .patch(`/api/materials/${created.body.data.id}/status`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({ status: "PUBLISHED" })
    .expect(200);
  return created.body.data.id as string;
}

async function createAndPublishYouTubeLesson(lecturerToken: string, courseId: string, url = YOUTUBE_URL) {
  const created = await request(app)
    .post(`/api/courses/${courseId}/materials`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({
      title: "YouTube lesson verification",
      type: "LECTURE_NOTES",
      url,
      allowDownload: true,
      approvedExternal: true,
    })
    .expect(201);
  await request(app)
    .patch(`/api/materials/${created.body.data.id}/status`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({ status: "PUBLISHED" })
    .expect(200);
  return created.body.data as { id: string; type: string; url: string; youtubeVideoId: string; allowDownload: boolean };
}

async function watchThrough(studentToken: string, materialId: string, duration: number) {
  let last = { status: 0, body: { data: {} as Record<string, unknown> } };
  for (let second = 0; second <= duration; second += 1) {
    last = await request(app)
      .post(`/api/learning/materials/${materialId}/watch-progress`)
      .set("Authorization", `Bearer ${studentToken}`)
      .send({
        currentTime: second,
        duration,
        state: second === duration ? "ENDED" : "PLAYING",
        playbackRate: 1,
      })
      .expect(200);
  }
  return last.body.data as {
    percentWatched: number;
    completed: boolean;
    jumpRejected: boolean;
    watchedSeconds: number;
  };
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

test("lecturers can save a YouTube lesson, and the backend stores the video ID instead of an uploaded file", async () => {
  const { course, lecturerToken } = await setupCourse();

  const created = await request(app)
    .post(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({
      title: "Creation narrative",
      type: "LECTURE_NOTES",
      url: `https://youtu.be/${YOUTUBE_ID}`,
      allowDownload: true,
    })
    .expect(201);

  assert.equal(created.body.data.type, "VIDEO_LECTURE");
  assert.equal(created.body.data.youtubeVideoId, YOUTUBE_ID);
  assert.equal(created.body.data.url, YOUTUBE_URL);
  assert.equal(created.body.data.allowDownload, false);
});

test("YouTube lessons reject incomplete links, foreign video URLs, and uploaded lecture video files", async () => {
  const { course, lecturerToken } = await setupCourse();

  const incomplete = await request(app)
    .post(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({
      title: "Broken YouTube link",
      type: "VIDEO_LECTURE",
      url: "https://www.youtube.com/watch",
      approvedExternal: true,
    })
    .expect(400);
  assert.equal(incomplete.body.error.code, "INVALID_YOUTUBE_URL");

  const foreign = await request(app)
    .post(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({
      title: "Hosted elsewhere",
      type: "VIDEO_LECTURE",
      url: "https://vimeo.com/123456",
      approvedExternal: true,
    })
    .expect(400);
  assert.equal(foreign.body.error.code, "YOUTUBE_URL_REQUIRED");

  const draft = await request(app)
    .post(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({ title: "Draft notes", type: "PDF_DOCUMENT", body: "Notes" })
    .expect(201);

  const uploaded = await request(app)
    .patch(`/api/materials/${draft.body.data.id}/metadata`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({
      fileName: "lecture.mp4",
      mimeType: "video/mp4",
      fileSize: 2048,
      url: "/api/uploads/lecture.mp4",
    })
    .expect(400);
  assert.equal(uploaded.body.error.code, "YOUTUBE_HOSTING_REQUIRED");
});

test("a video lecture cannot be published without a YouTube link and external review", async () => {
  const { course, lecturerToken } = await setupCourse();

  const missingLink = await request(app)
    .post(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({
      title: "Unhosted lecture",
      type: "VIDEO_LECTURE",
      body: "Watch this later.",
      approvedExternal: true,
    })
    .expect(201);

  const publishMissing = await request(app)
    .patch(`/api/materials/${missingLink.body.data.id}/status`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({ status: "PUBLISHED" })
    .expect(400);
  assert.equal(publishMissing.body.error.code, "YOUTUBE_URL_REQUIRED");

  const unapproved = await request(app)
    .post(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({
      title: "Unreviewed lesson",
      type: "VIDEO_LECTURE",
      url: YOUTUBE_URL,
      approvedExternal: false,
    })
    .expect(201);

  const publishUnapproved = await request(app)
    .patch(`/api/materials/${unapproved.body.data.id}/status`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({ status: "PUBLISHED" })
    .expect(400);
  assert.equal(publishUnapproved.body.error.code, "EXTERNAL_APPROVAL_REQUIRED");
});

test("students cannot mark a YouTube lesson complete without watching it", async () => {
  const { course, lecturerToken, studentToken } = await setupCourse();
  const lesson = await createAndPublishYouTubeLesson(lecturerToken, course.id);

  const blocked = await request(app)
    .post(`/api/learning/materials/${lesson.id}/complete`)
    .set("Authorization", `Bearer ${studentToken}`)
    .send({})
    .expect(400);
  assert.equal(blocked.body.error.code, "VIDEO_WATCH_REQUIRED");
});

test("watch progress is recorded only for enrolled students on published YouTube lessons", async () => {
  const { course, lecturerToken, studentToken, outsiderToken } = await setupCourse();
  const lesson = await createAndPublishYouTubeLesson(lecturerToken, course.id);
  const notesId = await createNotes(lecturerToken, course.id);

  await request(app)
    .post(`/api/learning/materials/${lesson.id}/watch-progress`)
    .send({ currentTime: 1, duration: 19, state: "PLAYING", playbackRate: 1 })
    .expect(401);

  await request(app)
    .post(`/api/learning/materials/${lesson.id}/watch-progress`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({ currentTime: 1, duration: 19, state: "PLAYING", playbackRate: 1 })
    .expect(403);

  const outsider = await request(app)
    .post(`/api/learning/materials/${lesson.id}/watch-progress`)
    .set("Authorization", `Bearer ${outsiderToken}`)
    .send({ currentTime: 1, duration: 19, state: "PLAYING", playbackRate: 1 })
    .expect(403);
  assert.equal(outsider.body.error.code, "NOT_ENROLLED");

  const notes = await request(app)
    .post(`/api/learning/materials/${notesId}/watch-progress`)
    .set("Authorization", `Bearer ${studentToken}`)
    .send({ currentTime: 1, duration: 19, state: "PLAYING", playbackRate: 1 })
    .expect(400);
  assert.equal(notes.body.error.code, "NOT_A_YOUTUBE_LESSON");

  const invalid = await request(app)
    .post(`/api/learning/materials/${lesson.id}/watch-progress`)
    .set("Authorization", `Bearer ${studentToken}`)
    .send({ currentTime: -1, duration: 19, state: "PLAYING", playbackRate: 1 })
    .expect(400);
  assert.ok(invalid.body.error);
});

test("start-to-finish 1x watching completes the YouTube lesson and updates course progress", async () => {
  const { course, lecturerToken, studentToken } = await setupCourse();
  await createNotes(lecturerToken, course.id);
  const lesson = await createAndPublishYouTubeLesson(lecturerToken, course.id);

  const jumped = await request(app)
    .post(`/api/learning/materials/${lesson.id}/watch-progress`)
    .set("Authorization", `Bearer ${studentToken}`)
    .send({ currentTime: 18, duration: 19, state: "PLAYING", playbackRate: 1 })
    .expect(200);
  assert.equal(jumped.body.data.jumpRejected, true);
  assert.equal(jumped.body.data.watchedSeconds, 0);
  assert.equal(jumped.body.data.completed, false);

  const fast = await request(app)
    .post(`/api/learning/materials/${lesson.id}/watch-progress`)
    .set("Authorization", `Bearer ${studentToken}`)
    .send({ currentTime: 1, duration: 19, state: "PLAYING", playbackRate: 1.5 })
    .expect(200);
  assert.equal(fast.body.data.rateRejected, true);
  assert.equal(fast.body.data.watchedSeconds, 0);

  const finished = await watchThrough(studentToken, lesson.id, 19);
  assert.equal(finished.jumpRejected, false);
  assert.equal(finished.percentWatched, 100);
  assert.equal(finished.completed, true);

  const workspace = await request(app)
    .get(`/api/learning/courses/${course.id}`)
    .set("Authorization", `Bearer ${studentToken}`)
    .expect(200);
  const materials = [
    ...workspace.body.data.units.flatMap((unit: { materials: unknown[] }) => unit.materials),
    ...workspace.body.data.generalMaterials,
  ] as Array<{
    id: string;
    completedAt: string | null;
    watch: { percentWatched: number; completedAt: string | null } | null;
  }>;
  const watched = materials.find((item) => item.id === lesson.id);
  assert.ok(watched?.completedAt);
  assert.equal(watched?.watch?.percentWatched, 100);
  assert.ok(watched?.watch?.completedAt);
  assert.equal(workspace.body.data.progress, 50);

  const courses = await request(app)
    .get("/api/learning/my-courses")
    .set("Authorization", `Bearer ${studentToken}`)
    .expect(200);
  const mine = courses.body.data.find((row: { course: { id: string } }) => row.course.id === course.id);
  assert.equal(mine.progress, 50);
  assert.equal(mine.stats.materialsCompleted, 1);
});

test("changing the YouTube video resets student watch progress", async () => {
  const { course, lecturerToken, studentToken } = await setupCourse();
  const lesson = await createAndPublishYouTubeLesson(lecturerToken, course.id);
  await watchThrough(studentToken, lesson.id, 19);

  const updated = await request(app)
    .patch(`/api/materials/${lesson.id}`)
    .set("Authorization", `Bearer ${lecturerToken}`)
    .send({ url: `https://youtu.be/${OTHER_YOUTUBE_ID}` })
    .expect(200);
  assert.equal(updated.body.data.youtubeVideoId, OTHER_YOUTUBE_ID);
  assert.equal(updated.body.data.url, `https://www.youtube.com/watch?v=${OTHER_YOUTUBE_ID}`);

  const workspace = await request(app)
    .get(`/api/learning/courses/${course.id}`)
    .set("Authorization", `Bearer ${studentToken}`)
    .expect(200);
  const watched = workspace.body.data.generalMaterials.find((item: { id: string }) => item.id === lesson.id);
  assert.equal(watched.completedAt, null);
  assert.equal(watched.watch.percentWatched, 0);
  assert.equal(workspace.body.data.progress, 0);

  const remaining = await prisma.videoWatchProgress.findMany({ where: { materialId: lesson.id } });
  assert.equal(remaining.length, 0);
});
