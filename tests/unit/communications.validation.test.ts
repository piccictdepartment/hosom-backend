import assert from "node:assert/strict";
import test from "node:test";
import {
  createAnnouncementSchema,
  createEventSchema,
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

test("events default to Director review and can be created without payment details", () => {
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
    assert.equal(result.data.body.requiresDirectorApproval, true);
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
