import assert from "node:assert/strict";
import test from "node:test";
import {
  createRequisitionSchema,
  financeReviewSchema,
  listRequisitionPaymentsSchema,
  updateRequisitionSchema,
} from "../../src/modules/requisitions/requisition.validation.js";

test("non-payment requisitions can be created without destination details", () => {
  const result = createRequisitionSchema.safeParse({
    body: {
      title: "Student records review",
      description: "Review and organize the intake archive.",
      category: "OTHER",
      requiresPayment: "false",
      amount: "0",
    },
  });

  assert.equal(result.success, true);
});

test("payment requisitions require a positive amount and destination details", () => {
  const result = createRequisitionSchema.safeParse({
    body: {
      title: "Office supplies",
      description: "Purchase paper and printer toner.",
      category: "GOODS",
      requiresPayment: "true",
      amount: "0",
      beneficiaryName: "",
      destinationAccount: "",
    },
  });

  assert.equal(result.success, false);
});

test("Finance must provide a note when returning a requisition", () => {
  const result = financeReviewSchema.safeParse({
    params: { id: "f70b55ef-6513-44bf-86ea-28dd8f3552de" },
    body: { action: "RETURN" },
  });

  assert.equal(result.success, false);
});

test("requisition payment listing accepts valid categories and rejects unknown ones", () => {
  assert.equal(
    listRequisitionPaymentsSchema.safeParse({ query: { category: "GOODS" } }).success,
    true,
  );
  assert.equal(
    listRequisitionPaymentsSchema.safeParse({ query: { category: "INVALID" } }).success,
    false,
  );
});

test("editing a request without a payment toggle preserves the omitted value", () => {
  const result = updateRequisitionSchema.safeParse({
    params: { id: "f70b55ef-6513-44bf-86ea-28dd8f3552de" },
    body: { title: "Revised office supplies" },
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.body.requiresPayment, undefined);
  }
});
