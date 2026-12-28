import assert from "node:assert/strict";
import test from "node:test";
import { chooseCourseTerm, courseInPeriodWhere, periodForEnrollment, periodsForCourse } from "../../src/utils/coursePeriods.js";

test("a placed course lists every semester it is taught in", () => {
  const periods = periodsForCourse({
    academicPeriod: { id: "sem-2", name: "2026/2027 · Semester 2", academicYear: "2026/2027", semester: "Semester 2", isCurrent: true },
    yearClasses: [
      { termId: "sem-1", term: { id: "sem-1", name: "2026/2027 · Semester 1", academicYear: "2026/2027", semester: "Semester 1", isCurrent: false } },
      { termId: "sem-2", term: { id: "sem-2", name: "2026/2027 · Semester 2", academicYear: "2026/2027", semester: "Semester 2", isCurrent: true } },
    ],
  });
  assert.deepEqual(periods.map((period) => period.id), ["sem-1", "sem-2"]);
});

test("an unplaced course keeps its stamped academic period", () => {
  const periods = periodsForCourse({
    academicPeriod: { id: "legacy", name: "2026 · Semester 2", academicYear: "2026", semester: "Semester 2", isCurrent: false },
    yearClasses: [],
  });
  assert.equal(periods[0]?.id, "legacy");
});

test("period membership prefers the current open term when a course sits in more than one semester", () => {
  const chosen = chooseCourseTerm([
    { termId: "sem-1", isCurrent: false, startDate: new Date("2026-01-01"), closed: false },
    { termId: "sem-2", isCurrent: true, startDate: new Date("2026-07-01"), closed: false },
  ]);
  assert.equal(chosen, "sem-2");
});

test("an enrolled student without an intake still gets the semester the course is placed in", () => {
  const semester1 = {
    id: "sem-1",
    name: "2026/2027 · Semester 1",
    academicYear: "2026/2027",
    semester: "Semester 1",
    isCurrent: true,
    startDate: new Date("2026-01-01"),
  };
  const period = periodForEnrollment(
    [
      {
        courseId: "dt101",
        yearOfStudy: null,
        term: semester1,
        yearIntake: { name: "January Intake -2027-Diploma in Theology" },
        academicYear: { closedAt: null },
      },
    ],
    { intake: null, yearOfStudy: null },
    null,
  );
  assert.equal(period?.id, "sem-1");
});

test("semester filters look at year-class placements as well as a legacy course period", () => {
  assert.deepEqual(courseInPeriodWhere("sem-1"), {
    OR: [
      { yearClasses: { some: { termId: "sem-1" } } },
      {
        AND: [
          { yearClasses: { none: {} } },
          { OR: [{ academicPeriodId: "sem-1" }, { enrollments: { some: { academicPeriodId: "sem-1" } } }] },
        ],
      },
    ],
  });
});
