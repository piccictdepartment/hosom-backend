import assert from "node:assert/strict";
import test from "node:test";
import { gradeOf, inWindow, weightedFromPercents } from "../../src/modules/grading/grading.service.js";

const scheme = {
  assignmentsWeight: 30,
  quizzesWeight: 20,
  examsWeight: 50,
  passMark: 50,
  bands: [
    { grade: "A", min: 80, label: "Distinction" },
    { grade: "B", min: 70, label: "Very good" },
    { grade: "C", min: 60, label: "Good" },
    { grade: "D", min: 50, label: "Pass" },
    { grade: "F", min: 0, label: "Fail" },
  ],
};

test("a series of assignments is averaged, then weighted with quizzes and exams", () => {
  const result = weightedFromPercents(scheme, {
    assignments: [80, 60],
    quizzes: [90, 70],
    exams: [50],
  });
  assert.equal(result.assignments?.percent, 70);
  assert.equal(result.quizzes?.percent, 80);
  assert.equal(result.exams?.percent, 50);
  assert.equal(result.earned, 62);
  assert.equal(result.complete, true);
  assert.equal(result.percent, 62);
  assert.equal(result.grade, "C");
  assert.equal(result.passed, true);
});

test("until every weighted part has work, the mark is a running mark", () => {
  const result = weightedFromPercents(scheme, { assignments: [80], quizzes: [], exams: [] });
  assert.equal(result.complete, false);
  assert.equal(result.earned, 24);
  assert.equal(result.running, 80);
  assert.equal(result.percent, 80);
});

test("coursework is kept inside its semester window", () => {
  const window = { start: new Date("2026-12-14T00:00:00.000Z"), end: new Date("2027-06-07T00:00:00.000Z") };
  assert.equal(inWindow(new Date("2026-12-24T21:53:00.000Z"), window), true);
  assert.equal(inWindow(new Date("2026-12-01T00:00:00.000Z"), window), false);
  assert.equal(inWindow(new Date("2027-06-07T18:00:00.000Z"), window), true);
  assert.equal(inWindow(new Date("2027-06-09T00:00:00.000Z"), window), false);
});

test("letter grades follow the scheme bands", () => {
  assert.equal(gradeOf(scheme.bands, 80)?.grade, "A");
  assert.equal(gradeOf(scheme.bands, 49.9)?.grade, "F");
  assert.equal(gradeOf(scheme.bands, null), null);
});
