import assert from "node:assert/strict";
import test from "node:test";
import { defaultAnswerLines, resolveAnswerLines } from "../../src/modules/assessments/answerLines.js";

test("structured answer lines default from the marks on the question", () => {
  assert.equal(defaultAnswerLines(1), 4);
  assert.equal(defaultAnswerLines(5), 10);
  assert.equal(defaultAnswerLines(20), 24);
});

test("a lecturer's line count is kept, otherwise the default is used", () => {
  assert.equal(resolveAnswerLines("STRUCTURED", 5, 16), 16);
  assert.equal(resolveAnswerLines("STRUCTURED", 5, null), 10);
  assert.equal(resolveAnswerLines("MCQ", 1, 16), null);
  assert.equal(resolveAnswerLines("STRUCTURED", 5, 1), 10);
});
