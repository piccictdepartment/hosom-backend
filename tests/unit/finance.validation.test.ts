import assert from "node:assert/strict";
import test from "node:test";
import {
  createFinanceDocumentSchema,
  financeReportCategorySchema,
  listFinanceDocumentsSchema,
  saveFinanceReportSchema,
} from "../../src/modules/finance/finance.validation.js";
import {
  createFeeStructureSchema,
  listFeePaymentsSchema,
} from "../../src/modules/payments/fee.validation.js";

test("Finance documents require an approved category and retain useful defaults", () => {
  const valid = createFinanceDocumentSchema.safeParse({
    body: {
      title: "Quarterly bank statement",
      category: "BANK_STATEMENT",
      description: "Statement for reconciliation.",
    },
  });
  assert.equal(valid.success, true);

  const invalid = createFinanceDocumentSchema.safeParse({
    body: { title: "Uncategorized record", category: "STUDENT_RECORD" },
  });
  assert.equal(invalid.success, false);

  const filters = listFinanceDocumentsSchema.safeParse({ query: {} });
  assert.equal(filters.success, true);
  if (filters.success) {
    assert.equal(filters.data.query.status, "ACTIVE");
    assert.equal(filters.data.query.page, 1);
  }
});

test("Finance report routes accept known categories and reject reversed dates", () => {
  assert.equal(
    financeReportCategorySchema.safeParse({
      params: { category: "PAYMENT_METHODS" },
      query: { from: "2026-01-01", to: "2026-12-31" },
    }).success,
    true,
  );
  assert.equal(
    financeReportCategorySchema.safeParse({
      params: { category: "STUDENT_RECORDS" },
      query: {},
    }).success,
    false,
  );
  assert.equal(
    saveFinanceReportSchema.safeParse({
      body: {
        title: "January collections",
        category: "COLLECTIONS",
        from: "2026-02-01",
        to: "2026-01-31",
      },
    }).success,
    false,
  );
});

test("fee structures and receipt filters accept persisted fee categories", () => {
  const structure = createFeeStructureSchema.safeParse({
    body: {
      name: "Semester tuition",
      category: "TUITION",
      amount: 125000,
      academicPeriodId: "f70b55ef-6513-44bf-86ea-28dd8f3552de",
    },
  });
  assert.equal(structure.success, true);

  const invalidCategory = createFeeStructureSchema.safeParse({
    body: {
      name: "Semester tuition",
      category: "MISCELLANEOUS",
      amount: 125000,
      academicPeriodId: "f70b55ef-6513-44bf-86ea-28dd8f3552de",
    },
  });
  assert.equal(invalidCategory.success, false);
  assert.equal(
    listFeePaymentsSchema.safeParse({ query: { category: "REGISTRATION" } }).success,
    true,
  );
});
