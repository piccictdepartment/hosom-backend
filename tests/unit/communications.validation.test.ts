import assert from "node:assert/strict";
import test from "node:test";
import {
  createAnnouncementSchema,
  createEventSchema,
  updateEventSchema,
  eventListSchema,
} from "../../src/modules/communications/communication.validation.js";

test("announcements require selected recipients for a specific audience", () => {
  const result = createAnnouncementSchema.safeParse({
    body: {
      title: "Results are available",
      body: "Sign in to review your results.",
      category: "ACADEMIC_RESULTS",
      audience: "SPECIFIC_USERS",
    },
  });

  assert.equal(result.success, false);
});

test("announcements reject user IDs when a broad audience is selected", () => {
  const result = createAnnouncementSchema.safeParse({
    body: {
      title: "Academic calendar",
      body: "The updated academic calendar is available.",
      category: "ACADEMIC_CALENDAR",
      audience: "STUDENTS",
      recipientIds: ["f70b55ef-6513-44bf-86ea-28dd8f3552de"],
    },
  });

  test("Finance announcements use the persisted Finance category", () => {
    const result = createAnnouncementSchema.safeParse({
      body: {
        title: "Fee payment reminder",
        body: "Please review your current fee balance.",
        category: "FINANCE",
        audience: "STUDENTS",
      },
    });
    assert.equal(result.success, true);
  });

  assert.equal(result.success, false);
});

test("payment events require a positive budget and destination details", () => {
  const result = createEventSchema.safeParse({
    body: {
      title: "Graduation reception",
      description: "Reception for graduating students.",
      location: "Main hall",
      spoc: "Mary Tembo",
      startsAt: "2027-07-14T09:00:00.000Z",
      audience: "STUDENTS",
      requiresPayment: true,
      amount: 0,
    },
  });

  assert.equal(result.success, false);
});

test("events can be scheduled without approval or payment details", () => {
  const result = createEventSchema.safeParse({
    body: {
      title: "Academic planning meeting",
      description: "Planning meeting for the new intake.",
      location: "Board room",
      spoc: "Mary Tembo",
      startsAt: "2027-07-14T09:00:00.000Z",
      audience: "STAFF",
    },
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal("requiresDirectorApproval" in result.data.body, false);
    assert.equal(result.data.body.requiresPayment, false);
    assert.equal(result.data.body.category, "GENERAL");
  }
});

test("events accept only known categories and can be filtered by category", () => {
  const invalidCategory = createEventSchema.safeParse({
    body: {
      title: "Academic planning meeting",
      description: "Planning meeting for the new intake.",
      location: "Board room",
      spoc: "Mary Tembo",
      startsAt: "2027-07-14T09:00:00.000Z",
      audience: "STAFF",
      category: "UNRELATED",
    },
  });
  assert.equal(invalidCategory.success, false);
  assert.equal(eventListSchema.safeParse({ query: { category: "GRADUATION" } }).success, true);
  assert.equal(eventListSchema.safeParse({ query: { category: "UNRELATED" } }).success, false);
});

test("operational events can target roles without selecting individual recipients", () => {
  const base = {
    title: "Operations briefing",
    description: "Briefing for staff and students.",
    location: "Main hall",
    spoc: "Mary Tembo",
    spocUserId: "11111111-1111-4111-8111-111111111111",
    startsAt: "2027-07-14T09:00:00.000Z",
    audience: "SPECIFIC_USERS",
  };
  assert.equal(createEventSchema.safeParse({ body: { ...base, recipientRoles: ["STUDENT", "LECTURER"] } }).success, true);
  assert.equal(createEventSchema.safeParse({ body: { ...base, recipientRoles: [] } }).success, false);
  assert.equal(createEventSchema.safeParse({ body: { ...base, recipientRoles: ["UNKNOWN"] } }).success, false);
});

test("event edits accept a cleared end date and reject an end before the start", () => {
  const base = {
    title: "Operations briefing",
    description: "Updated briefing details.",
    location: "Main hall",
    spoc: "Mary Tembo",
    spocUserId: "11111111-1111-4111-8111-111111111111",
    startsAt: "2027-07-14T09:00:00.000Z",
    endsAt: null,
    category: "GENERAL",
    expectedUpdatedAt: "2027-07-01T09:00:00.000Z",
  };
  const params = { id: "22222222-2222-4222-8222-222222222222" };
  assert.equal(updateEventSchema.safeParse({ params, body: base }).success, true);
  assert.equal(updateEventSchema.safeParse({ params, body: { ...base, endsAt: "2027-07-14T08:00:00.000Z" } }).success, false);
});
