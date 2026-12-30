import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import request from "supertest";
import "dotenv/config";
import { parseDatabaseUrl } from "../../src/config/databaseUrl.js";

// Never run destructive integration tests against the application database.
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

const { app } = await import("../../src/app.js");
const { prisma } = await import("../../src/config/database.js");
const { hashPassword } = await import("../../src/core/security/password.js");
const { authService } = await import("../../src/modules/auth/auth.service.js");

async function createAdminToken() {
  const passwordHash = await hashPassword("TestAdminPassword123!");
  const admin = await prisma.user.create({ data: { firstName: "Test", surname: "Administrator", email: "test-admin@hosom.test", passwordHash, role: "SYSTEM_ADMIN" } });
  const session = await authService.createSessionToken(admin.id, admin.role);
  return session.token;
}

async function resetDb() {
  await prisma.externalMailMessage.deleteMany();
  await prisma.externalOrganisation.deleteMany();
  await prisma.institutionalEventPayment.deleteMany();
  await prisma.institutionalEventLog.deleteMany();
  await prisma.eventAttachment.deleteMany();
  await prisma.eventRecipient.deleteMany();
  await prisma.institutionalEvent.deleteMany();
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
  await prisma.course.deleteMany();
  await prisma.academicPeriod.deleteMany();
  await prisma.program.deleteMany();
  await prisma.passwordResetToken.deleteMany();
  await prisma.userSession.deleteMany();
  await prisma.student.deleteMany();
  await prisma.user.deleteMany();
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

test("external mail directory is shared with lecturers and protected from students", async () => {
  const passwordHash = await hashPassword("TestPassword123!");
  const lecturer = await prisma.user.create({ data: { firstName: "Test", surname: "Lecturer", email: "lecturer-mail@hosom.test", passwordHash, role: "LECTURER" } });
  const student = await prisma.user.create({ data: { firstName: "Test", surname: "Student", email: "student-mail@hosom.test", passwordHash, role: "STUDENT" } });
  const lecturerToken = (await authService.createSessionToken(lecturer.id, lecturer.role)).token;
  const studentToken = (await authService.createSessionToken(student.id, student.role)).token;
  const organisation = { name: "Partner School", email: "Partner@Example.org", contact: "Office", phone: "", address: "", notes: "" };

  const created = await request(app).post("/api/external-mail/organisations")
    .set("Authorization", `Bearer ${lecturerToken}`).send(organisation).expect(201);
  assert.equal(created.body.data.email, "partner@example.org");

  const listed = await request(app).get("/api/external-mail/organisations")
    .set("Authorization", `Bearer ${lecturerToken}`).expect(200);
  assert.equal(listed.body.data.length, 1);

  await request(app).post("/api/external-mail/organisations")
    .set("Authorization", `Bearer ${lecturerToken}`).send({ ...organisation, email: "PARTNER@example.org" }).expect(409);
  await request(app).get("/api/external-mail/organisations")
    .set("Authorization", `Bearer ${studentToken}`).expect(403);

  const unavailable = await request(app).post("/api/external-mail/messages")
    .set("Authorization", `Bearer ${lecturerToken}`)
    .field("organisationIds", JSON.stringify([created.body.data.id]))
    .field("subject", "Partnership")
    .field("body", "Hello partner")
    .expect(409);
  assert.equal(unavailable.body.error.code, "EMAIL_NOT_CONFIGURED");

  await request(app).delete(`/api/external-mail/organisations/${created.body.data.id}`)
    .set("Authorization", `Bearer ${lecturerToken}`).expect(204);
});

test("event categories are saved and filterable in the event workspace", async () => {
  const token = await createAdminToken();
  const created = await request(app)
    .post("/api/communications/events")
    .set("Authorization", `Bearer ${token}`)
    .send({
      title: "Graduation rehearsal",
      description: "Rehearsal for graduating students.",
      location: "Main hall",
      spoc: "Mary Tembo",
      startsAt: "2030-07-14T09:00:00.000Z",
      category: "GRADUATION",
      audience: "ALL_USERS",
    })
    .expect(201);
  assert.equal(created.body.data.category, "GRADUATION");
  assert.equal(created.body.data.status, "SCHEDULED");
  assert.equal(created.body.data.requiresDirectorApproval, false);

  const matching = await request(app)
    .get("/api/communications/events?category=GRADUATION")
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  assert.equal(matching.body.data.items.length, 1);
  assert.equal(matching.body.data.items[0].category, "GRADUATION");

  const otherCategory = await request(app)
    .get("/api/communications/events?category=ACADEMIC")
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  assert.equal(otherCategory.body.data.items.length, 0);
});

test("event edits set the edited marker and reject stale changes", async () => {
  const token = await createAdminToken();
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "test-admin@hosom.test" } });
  const created = await request(app)
    .post("/api/communications/events")
    .set("Authorization", `Bearer ${token}`)
    .send({
      title: "Operations briefing",
      description: "Original event details.",
      location: "Main hall",
      spoc: "Test Administrator",
      spocUserId: admin.id,
      startsAt: "2030-07-14T09:00:00.000Z",
      audience: "SPECIFIC_USERS",
      recipientIds: [admin.id],
    })
    .expect(201);
  assert.equal(created.body.data.editedAt, null);

  const edit = {
    title: "Updated operations briefing",
    description: "Updated event details.",
    location: "Board room",
    spoc: "Test Administrator",
    spocUserId: admin.id,
    startsAt: "2030-07-15T09:00:00.000Z",
    endsAt: null,
    category: "GENERAL",
    expectedUpdatedAt: created.body.data.updatedAt,
  };
  const updated = await request(app)
    .patch(`/api/communications/events/${created.body.data.id}`)
    .set("Authorization", `Bearer ${token}`)
    .send(edit)
    .expect(200);
  assert.equal(updated.body.data.title, edit.title);
  assert.equal(updated.body.data.location, edit.location);
  assert.ok(updated.body.data.editedAt);

  await request(app)
    .patch(`/api/communications/events/${created.body.data.id}`)
    .set("Authorization", `Bearer ${token}`)
    .send(edit)
    .expect(409);
});

test("payment events schedule immediately without a review step", async () => {
  const token = await createAdminToken();
  const created = await request(app)
    .post("/api/communications/events")
    .set("Authorization", `Bearer ${token}`)
    .send({
      title: "Staff retreat",
      description: "A retreat for the staff team.",
      location: "Main hall",
      spoc: "Mary Tembo",
      startsAt: "2030-08-14T09:00:00.000Z",
      audience: "ALL_USERS",
      requiresPayment: true,
      amount: 5000,
      beneficiaryName: "Retreat venue",
      destinationAccount: "123456789",
    })
    .expect(201);
  assert.equal(created.body.data.status, "SCHEDULED");
  assert.equal(created.body.data.requiresDirectorApproval, false);
  assert.equal(created.body.data.requiresPayment, true);
});

test("authenticated users can add missing profile details but cannot replace saved values", async () => {
  const passwordHash = await hashPassword("TestProfilePassword123!");
  const user = await prisma.user.create({
    data: {
      firstName: "Profile",
      surname: "User",
      email: "profile-user@hosom.test",
      passwordHash,
      role: "LECTURER",
    },
  });
  const session = await authService.createSessionToken(user.id, user.role);
  const auth = { Authorization: `Bearer ${session.token}` };

  const added = await request(app)
    .patch("/api/users/me")
    .set(auth)
    .send({ jobTitle: "Lecturer", profileDetails: { officePhone: "12345" } })
    .expect(200);
  assert.equal(added.body.data.jobTitle, "Lecturer");
  assert.equal(added.body.data.profileDetails.officePhone, "12345");

  const changedField = await request(app)
    .patch("/api/users/me")
    .set(auth)
    .send({ firstName: "Changed" })
    .expect(409);
  assert.equal(changedField.body.error.code, "PROFILE_FIELD_ALREADY_SET");

  const changedDetail = await request(app)
    .patch("/api/users/me")
    .set(auth)
    .send({ profileDetails: { officePhone: "54321" } })
    .expect(409);
  assert.equal(changedDetail.body.error.code, "PROFILE_DETAIL_ALREADY_SET");
});

test("Tuesday Auth API: roles, protected staff registration, login, active check, session revocation on logout, and password reset", async () => {
  const adminToken = await createAdminToken();
  await request(app).get("/api/auth/me").set("Authorization", "Bearer invalid-token").expect(401);
  await request(app).get("/api/students").expect(401);
  await request(app).post("/api/auth/register").send({ firstName: "Bad", surname: "Actor", email: "attacker@hosom.test", password: "Password123!", role: "SYSTEM_ADMIN" }).expect(401);
  const rolesRes = await request(app).get("/api/auth/roles").expect(200);
  const roleValues = rolesRes.body.data.map((r: { value: string }) => r.value);
  assert.ok(roleValues.includes("HEAD_OF_HOSOM"));
  assert.ok(roleValues.includes("SYSTEM_ADMIN"));
  assert.equal(roleValues.length, 10);

  // Register a lecturer
  const regRes = await request(app)
    .post("/api/auth/register")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      firstName: "Daniel",
      surname: "Phiri",
      email: "daniel@hosom.edu",
      password: "Password123!",
      role: "LECTURER",
    })
    .expect(201);

  assert.ok(regRes.body.data.token);
  assert.ok(regRes.body.data.sessionId);

  // Invalid credentials are rejected.
  await request(app)
    .post("/api/auth/login")
    .send({ email: "daniel@hosom.edu", password: "WrongPassword123!" })
    .expect(401);

  // Login creates a second session
  const loginRes = await request(app)
    .post("/api/auth/login")
    .send({ email: "daniel@hosom.edu", password: "Password123!" })
    .expect(200);
  const loginToken = loginRes.body.data.token as string;
  assert.ok(loginToken);

  // /me and /sessions succeed
  await request(app)
    .get("/api/auth/me")
    .set("Authorization", `Bearer ${loginToken}`)
    .expect(200);

  const sessionsRes = await request(app)
    .get("/api/auth/sessions")
    .set("Authorization", `Bearer ${loginToken}`)
    .expect(200);
  assert.equal(sessionsRes.body.data.length, 2);

  // Logout revokes current session token
  await request(app)
    .post("/api/auth/logout")
    .set("Authorization", `Bearer ${loginToken}`)
    .expect(204);

  const revokedCheck = await request(app)
    .get("/api/auth/me")
    .set("Authorization", `Bearer ${loginToken}`)
    .expect(401);
  assert.equal(revokedCheck.body.error.code, "SESSION_REVOKED");

  // Forgot & reset password
  const forgotRes = await request(app)
    .post("/api/auth/forgot-password")
    .send({ email: "daniel@hosom.edu" })
    .expect(200);
  const resetToken = forgotRes.body.data.resetToken as string;
  assert.ok(resetToken);

  await request(app)
    .post("/api/auth/reset-password")
    .send({ token: resetToken, password: "NewPassword123!" })
    .expect(200);

  // Old password rejected, new password succeeds
  await request(app)
    .post("/api/auth/login")
    .send({ email: "daniel@hosom.edu", password: "Password123!" })
    .expect(401);

  const newLogin = await request(app)
    .post("/api/auth/login")
    .send({ email: "daniel@hosom.edu", password: "NewPassword123!" })
    .expect(200);

  // An inactive session is automatically revoked after the configured idle timeout.
  await prisma.userSession.update({
    where: { id: newLogin.body.data.sessionId },
    data: { lastUsedAt: new Date(Date.now() - 2 * 60 * 1000) },
  });
  const idleResponse = await request(app)
    .get("/api/auth/me")
    .set("Authorization", `Bearer ${newLogin.body.data.token}`)
    .expect(401);
  assert.equal(idleResponse.body.error.code, "SESSION_IDLE_TIMEOUT");

  // Deactivated user blocked on login and /me.
  const activeAgain = await request(app)
    .post("/api/auth/login")
    .send({ email: "daniel@hosom.edu", password: "NewPassword123!" })
    .expect(200);
  await prisma.user.update({
    where: { email: "daniel@hosom.edu" },
    data: { isActive: false },
  });

  await request(app)
    .get("/api/auth/me")
    .set("Authorization", `Bearer ${activeAgain.body.data.token}`)
    .expect(403);

  await request(app)
    .post("/api/auth/login")
    .send({ email: "daniel@hosom.edu", password: "NewPassword123!" })
    .expect(403);
});

test("Wednesday Student API: registration, auto ID generation, admin create, search, status, and self profile", async () => {
  const adminToken = await createAdminToken();
  // Register Secretariat user
  const secReg = await request(app)
    .post("/api/auth/register")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      firstName: "Mary",
      surname: "Tembo",
      email: "sec@hosom.edu",
      password: "Password123!",
      role: "SECRETARIAT",
    })
    .expect(201);
  const secToken = secReg.body.data.token as string;

  // Student self-registration without studentNumber -> auto-generates HOSOM/YYYY/001
  const stu1 = await request(app)
    .post("/api/students/register")
    .send({
      firstName: "Thoko",
      surname: "Banda",
      email: "thoko@student.hosom.edu",
      password: "Password123!",
      program: "Diploma in Theology",
    })
    .expect(201);

  const year = new Date().getUTCFullYear();
  assert.equal(stu1.body.data.student.studentNumber, `HOSOM/${year}/001`);
  assert.equal(stu1.body.data.student.status, "PENDING");

  // Admin creates second student -> auto-generates HOSOM/YYYY/002
  const stu2 = await request(app)
    .post("/api/students")
    .set("Authorization", `Bearer ${secToken}`)
    .send({
      firstName: "Chisomo",
      surname: "Phiri",
      email: "chisomo@student.hosom.edu",
      program: "Certificate in Ministry",
      status: "PENDING",
    })
    .expect(201);

  assert.equal(stu2.body.data.student.studentNumber, `HOSOM/${year}/002`);
  assert.equal(stu2.body.data.student.status, "PENDING");

  // Search by studentNumber and filter by status
  const searchRes = await request(app)
    .get(`/api/students?search=${encodeURIComponent(`HOSOM/${year}/001`)}`)
    .set("Authorization", `Bearer ${secToken}`)
    .expect(200);
  assert.equal(searchRes.body.data.length, 1);
  assert.equal(searchRes.body.data[0].user.email, "thoko@student.hosom.edu");

  const pendingRes = await request(app)
    .get("/api/students?status=PENDING")
    .set("Authorization", `Bearer ${secToken}`)
    .expect(200);
  assert.equal(pendingRes.body.data.length, 2);

  // Update student status
  const statusUpdate = await request(app)
    .patch(`/api/students/${stu2.body.data.student.id}/status`)
    .set("Authorization", `Bearer ${secToken}`)
    .send({ status: "ACTIVE" })
    .expect(200);
  assert.equal(statusUpdate.body.data.status, "ACTIVE");

  // Student updates own contact details
  const mePatch = await request(app)
    .patch("/api/students/me")
    .set("Authorization", `Bearer ${stu1.body.data.token}`)
    .send({ district: "Lilongwe", phone: "+265999111222" })
    .expect(200);
  assert.equal(mePatch.body.data.district, "Lilongwe");
  assert.equal(mePatch.body.data.user.phone, "+265999111222");
});

test("Thursday & Friday APIs: Learning materials permissions and Assignment submission + grading workflow", async () => {
  const adminToken = await createAdminToken();
  // Setup users: Lecturer, Secretariat, HOP, Enrolled Student, Unenrolled Student
  const lecRes = await request(app)
    .post("/api/auth/register")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      firstName: "Daniel",
      surname: "Phiri",
      email: "lec@hosom.edu",
      password: "Password123!",
      role: "LECTURER",
    })
    .expect(201);
  const lecToken = lecRes.body.data.token as string;
  const lecId = lecRes.body.data.user.id as string;

  const hopRes = await request(app)
    .post("/api/auth/register")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      firstName: "Ruth",
      surname: "Mbewe",
      email: "hop@hosom.edu",
      password: "Password123!",
      role: "HEAD_OF_PROGRAMS",
    })
    .expect(201);
  const hopToken = hopRes.body.data.token as string;

  const secRes = await request(app)
    .post("/api/auth/register")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({
      firstName: "Mary",
      surname: "Tembo",
      email: "secretariat@hosom.edu",
      password: "Password123!",
      role: "SECRETARIAT",
    })
    .expect(201);
  const secToken = secRes.body.data.token as string;

  const enrolledStuRes = await request(app)
    .post("/api/students/register")
    .send({
      firstName: "Thoko",
      surname: "Banda",
      email: "enrolled@student.hosom.edu",
      password: "Password123!",
    })
    .expect(201);
  const enrolledToken = enrolledStuRes.body.data.token as string;
  const enrolledStudentId = enrolledStuRes.body.data.student.id as string;

  const outsiderStuRes = await request(app)
    .post("/api/students/register")
    .send({
      firstName: "Outsider",
      surname: "Student",
      email: "outsider@student.hosom.edu",
      password: "Password123!",
    })
    .expect(201);
  const outsiderToken = outsiderStuRes.body.data.token as string;

  // Approve the applicant before enrolling them, following the SRS student lifecycle.
  await request(app)
    .patch(`/api/students/${enrolledStudentId}/status`)
    .set("Authorization", `Bearer ${secToken}`)
    .send({ status: "ACTIVE" })
    .expect(200);

  // Create Course, Lecturer assignment, and Student enrollment
  const course = await prisma.course.create({
    data: { code: "TH201", title: "Foundations of Theology", credits: 3 },
  });
  await prisma.courseLecturer.create({
    data: { courseId: course.id, lecturerId: lecId },
  });
  await prisma.enrollment.create({
    data: { studentId: enrolledStudentId, courseId: course.id, status: "ACTIVE" },
  });

  // 1. Learning Materials: unit creation, draft material, metadata upload, publish
  const unitRes = await request(app)
    .post(`/api/courses/${course.id}/units`)
    .set("Authorization", `Bearer ${lecToken}`)
    .send({ title: "Unit 1 · Foundations", order: 1 })
    .expect(201);
  const unitId = unitRes.body.data.id as string;

  const matRes = await request(app)
    .post(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${lecToken}`)
    .send({
      title: "Theology Study Guide",
      type: "PDF_DOCUMENT",
      unitId,
      description: "Core reading guide",
    })
    .expect(201);
  const materialId = matRes.body.data.id as string;
  assert.equal(matRes.body.data.status, "DRAFT");

  // Publishing empty material fails
  await request(app)
    .patch(`/api/materials/${materialId}/status`)
    .set("Authorization", `Bearer ${lecToken}`)
    .send({ status: "PUBLISHED" })
    .expect(400);

  // Attach metadata & publish
  await request(app)
    .patch(`/api/materials/${materialId}/metadata`)
    .set("Authorization", `Bearer ${lecToken}`)
    .send({
      fileName: "th201-guide.pdf",
      mimeType: "application/pdf",
      fileSize: 102400,
      url: "/demo/courses/th201-outline.pdf",
    })
    .expect(200);

  await request(app)
    .patch(`/api/materials/${materialId}/status`)
    .set("Authorization", `Bearer ${lecToken}`)
    .send({ status: "PUBLISHED" })
    .expect(200);

  // Enrolled student can retrieve course materials; unenrolled student is blocked (403 NOT_ENROLLED)
  const enrolledMats = await request(app)
    .get(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${enrolledToken}`)
    .expect(200);
  assert.equal(enrolledMats.body.data.length, 1);

  const outsiderMats = await request(app)
    .get(`/api/courses/${course.id}/materials`)
    .set("Authorization", `Bearer ${outsiderToken}`)
    .expect(403);
  assert.equal(outsiderMats.body.error.code, "NOT_ENROLLED");

  // 2. Assignments: create, publish, student submission, grading, approval, publication
  const futureDeadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const asgRes = await request(app)
    .post(`/api/courses/${course.id}/assignments`)
    .set("Authorization", `Bearer ${lecToken}`)
    .send({
      title: "Servant Leadership Essay",
      instructions: "Write 1,000 words reflecting on servant leadership.",
      totalMarks: 100,
      deadline: futureDeadline,
      status: "PUBLISHED",
    })
    .expect(201);
  const assignmentId = asgRes.body.data.id as string;

  // Unenrolled student cannot submit
  await request(app)
    .post(`/api/assignments/${assignmentId}/submissions`)
    .set("Authorization", `Bearer ${outsiderToken}`)
    .send({ answerText: "Unauthorized attempt" })
    .expect(403);

  // Enrolled student submits
  const subRes = await request(app)
    .post(`/api/assignments/${assignmentId}/submissions`)
    .set("Authorization", `Bearer ${enrolledToken}`)
    .send({
      answerText: "My reflection on servant leadership.",
      attachmentName: "reflection.pdf",
      attachmentUrl: "/uploads/reflection.pdf",
    })
    .expect(201);
  const submissionId = subRes.body.data.id as string;
  assert.equal(subRes.body.data.status, "SUBMITTED");

  // Lecturer grades submission
  const gradedRes = await request(app)
    .patch(`/api/submissions/${submissionId}/grade`)
    .set("Authorization", `Bearer ${lecToken}`)
    .send({ mark: 85, feedback: "Well structured reflection.", status: "MARKED" })
    .expect(200);
  assert.equal(gradedRes.body.data.mark, 85);

  // Student cannot see unpublished mark yet
  const hiddenMark = await request(app)
    .get(`/api/assignments/${assignmentId}/submissions/me`)
    .set("Authorization", `Bearer ${enrolledToken}`)
    .expect(200);
  assert.equal(hiddenMark.body.data.mark, null);
  assert.equal(hiddenMark.body.data.feedback, null);

  // HOP approves, Secretariat publishes -> student sees mark & feedback
  await request(app)
    .patch(`/api/submissions/${submissionId}/status`)
    .set("Authorization", `Bearer ${hopToken}`)
    .send({ status: "APPROVED" })
    .expect(200);

  await request(app)
    .patch(`/api/submissions/${submissionId}/status`)
    .set("Authorization", `Bearer ${secToken}`)
    .send({ status: "PUBLISHED" })
    .expect(200);

  const releasedMark = await request(app)
    .get(`/api/assignments/${assignmentId}/submissions/me`)
    .set("Authorization", `Bearer ${enrolledToken}`)
    .expect(200);
  assert.equal(releasedMark.body.data.mark, 85);
  assert.equal(releasedMark.body.data.feedback, "Well structured reflection.");

  // Past-deadline assignment blocks late submissions when allowLate is false
  const closedAsg = await request(app)
    .post(`/api/courses/${course.id}/assignments`)
    .set("Authorization", `Bearer ${lecToken}`)
    .send({
      title: "Closed Assignment",
      instructions: "Deadline already passed.",
      deadline: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      allowLate: false,
      status: "PUBLISHED",
    })
    .expect(201);

  const lateRes = await request(app)
    .post(`/api/assignments/${closedAsg.body.data.id}/submissions`)
    .set("Authorization", `Bearer ${enrolledToken}`)
    .send({ answerText: "Too late" })
    .expect(400);
  assert.equal(lateRes.body.error.code, "DEADLINE_PASSED");
});


test("Programme, course and enrolment APIs enforce the student lifecycle and course access", async () => {
  const adminToken = await createAdminToken();
  const programResponse = await request(app)
    .post("/api/programs")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ code: "DTH", name: "Diploma in Theology", awardType: "Diploma", duration: "2 years" })
    .expect(201);
  const programId = programResponse.body.data.id as string;

  const courseResponse = await request(app)
    .post("/api/courses")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ code: "TH101", title: "Introduction to Theology", programId, credits: 3 })
    .expect(201);
  const courseId = courseResponse.body.data.id as string;

  const studentResponse = await request(app)
    .post("/api/students/register")
    .send({ firstName: "Grace", surname: "Banda", email: "grace@student.hosom.edu", password: "Password123!", program: "Diploma in Theology" })
    .expect(201);
  const studentToken = studentResponse.body.data.token as string;
  const studentId = studentResponse.body.data.student.id as string;
  assert.equal(studentResponse.body.data.student.status, "PENDING");

  await request(app)
    .post("/api/enrollments")
    .set("Authorization", `Bearer ${studentToken}`)
    .send({ studentId, courseId })
    .expect(403);

  await request(app)
    .patch(`/api/students/${studentId}/status`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ status: "ACTIVE" })
    .expect(200);

  await request(app)
    .post("/api/enrollments")
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ studentId, courseId })
    .expect(201);

  const myEnrollments = await request(app)
    .get("/api/enrollments/me")
    .set("Authorization", `Bearer ${studentToken}`)
    .expect(200);
  assert.equal(myEnrollments.body.data.length, 1);
  assert.equal(myEnrollments.body.data[0].course.id, courseId);

  const myCourses = await request(app)
    .get("/api/courses")
    .set("Authorization", `Bearer ${studentToken}`)
    .expect(200);
  assert.equal(myCourses.body.data.length, 1);
  assert.equal(myCourses.body.data[0].id, courseId);
});

test("Finance fee scopes include admissions-enrolled students and students see only their own balances", async () => {
  const passwordHash = await hashPassword("TestFinancePassword123!");
  const financeUser = await prisma.user.create({
    data: {
      firstName: "Test",
      surname: "Finance",
      email: "test-finance@hosom.test",
      passwordHash,
      role: "FINANCE",
    },
  });
  const financeToken = (await authService.createSessionToken(
    financeUser.id,
    financeUser.role,
  )).token;

  const program = await prisma.program.create({
    data: {
      code: "FEE-TEST",
      name: "Fee Test Programme",
      awardType: "Certificate",
    },
  });
  const academicPeriod = await prisma.academicPeriod.create({
    data: {
      name: "Fee Test Semester",
      academicYear: "2026",
      semester: "Semester 2",
      isCurrent: true,
    },
  });

  async function createStudent(
    firstName: string,
    email: string,
    studentNumber: string,
  ) {
    const user = await prisma.user.create({
      data: {
        firstName,
        surname: "Student",
        email,
        passwordHash,
        role: "STUDENT",
      },
    });
    const student = await prisma.student.create({
      data: {
        userId: user.id,
        studentNumber,
        program: program.name,
        status: "ACTIVE",
      },
    });
    const token = (await authService.createSessionToken(
      user.id,
      user.role,
    )).token;

    return { student, token };
  }

  const firstStudent = await createStudent(
    "First",
    "first-fee-student@hosom.test",
    "FEE-TEST-001",
  );
  const secondStudent = await createStudent(
    "Second",
    "second-fee-student@hosom.test",
    "FEE-TEST-002",
  );

  const programmeFee = await request(app)
    .post("/api/payments/fee-structures")
    .set("Authorization", `Bearer ${financeToken}`)
    .send({
      name: "Programme fee",
      amount: 120000,
      academicPeriodId: academicPeriod.id,
      programId: program.id,
    })
    .expect(201);
  const individualFee = await request(app)
    .post("/api/payments/fee-structures")
    .set("Authorization", `Bearer ${financeToken}`)
    .send({
      name: "Individual materials fee",
      amount: 25000,
      academicPeriodId: academicPeriod.id,
      studentId: firstStudent.student.id,
    })
    .expect(201);

  await request(app)
    .post("/api/payments/fee-structures")
    .set("Authorization", `Bearer ${financeToken}`)
    .send({
      name: "Invalid overlapping scope",
      amount: 1000,
      academicPeriodId: academicPeriod.id,
      programId: program.id,
      studentId: firstStudent.student.id,
    })
    .expect(400);

  const programmeGeneration = await request(app)
    .post(
      `/api/payments/fee-structures/${programmeFee.body.data.id}/generate-accounts`,
    )
    .set("Authorization", `Bearer ${financeToken}`)
    .send({})
    .expect(200);
  assert.equal(programmeGeneration.body.data.eligibleStudents, 2);
  assert.equal(programmeGeneration.body.data.created, 2);

  await request(app)
    .patch(`/api/payments/fee-structures/${programmeFee.body.data.id}`)
    .set("Authorization", `Bearer ${financeToken}`)
    .send({ programId: null, studentId: firstStudent.student.id })
    .expect(409);

  const individualGeneration = await request(app)
    .post(
      `/api/payments/fee-structures/${individualFee.body.data.id}/generate-accounts`,
    )
    .set("Authorization", `Bearer ${financeToken}`)
    .send({})
    .expect(200);
  assert.equal(individualGeneration.body.data.eligibleStudents, 1);
  assert.equal(individualGeneration.body.data.created, 1);

  const firstAccounts = await request(app)
    .get("/api/payments/my-fee-accounts")
    .query({ studentId: secondStudent.student.id })
    .set("Authorization", `Bearer ${firstStudent.token}`)
    .expect(200);
  assert.equal(firstAccounts.body.data.length, 2);
  assert.ok(
    firstAccounts.body.data.every(
      (account: { student: { studentNumber: string } }) =>
        account.student.studentNumber === firstStudent.student.studentNumber,
    ),
  );
  assert.equal(
    firstAccounts.body.data.reduce(
      (total: number, account: { amountDue: string }) =>
        total + Number(account.amountDue),
      0,
    ),
    145000,
  );

  const secondAccounts = await request(app)
    .get("/api/payments/my-fee-accounts")
    .set("Authorization", `Bearer ${secondStudent.token}`)
    .expect(200);
  assert.equal(secondAccounts.body.data.length, 1);
  assert.equal(
    secondAccounts.body.data[0].student.studentNumber,
    secondStudent.student.studentNumber,
  );
  assert.equal(
    Number(secondAccounts.body.data[0].amountDue),
    120000,
  );

  await request(app)
    .post(
      `/api/payments/fee-accounts/${firstAccounts.body.data[0].id}/payments`,
    )
    .set("Authorization", `Bearer ${financeToken}`)
    .send({ amount: 1000, method: "CASH", reference: "FEE-TEST-RECEIPT" })
    .expect(201);

  const refreshedFirstAccounts = await request(app)
    .get("/api/payments/my-fee-accounts")
    .set("Authorization", `Bearer ${firstStudent.token}`)
    .expect(200);
  const recordedPayment = refreshedFirstAccounts.body.data
    .flatMap((account: { payments: { receipt: { receiptNumber: string } }[] }) =>
      account.payments,
    )[0];
  assert.ok(recordedPayment?.receipt?.receiptNumber);

  await request(app)
    .get("/api/payments/fee-accounts")
    .set("Authorization", `Bearer ${firstStudent.token}`)
    .expect(403);
});
