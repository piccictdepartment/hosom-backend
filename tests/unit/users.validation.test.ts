import assert from "node:assert/strict";
import test from "node:test";
import { updateMyProfileSchema } from "../../src/modules/users/user.validation.js";

test("profile updates accept editable professional details", () => {
  const result = updateMyProfileSchema.safeParse({
    body: {
      jobTitle: "Programme Coordinator",
      department: "Academic Affairs",
      profileDetails: { officePhone: "12345" },
    },
  });

  assert.equal(result.success, true);
});

test("profile updates reject empty changes and account-role fields", () => {
  assert.equal(updateMyProfileSchema.safeParse({ body: {} }).success, false);
  assert.equal(
    updateMyProfileSchema.safeParse({ body: { role: "SYSTEM_ADMIN" } }).success,
    false,
  );
});

test("profile updates cap custom fields and their values", () => {
  const tooManyDetails = Object.fromEntries(
    Array.from({ length: 21 }, (_, index) => [`detail${index}`, "value"]),
  );
  assert.equal(
    updateMyProfileSchema.safeParse({ body: { profileDetails: tooManyDetails } }).success,
    false,
  );
  assert.equal(
    updateMyProfileSchema.safeParse({
      body: { profileDetails: { detail: "x".repeat(501) } },
    }).success,
    false,
  );
});
