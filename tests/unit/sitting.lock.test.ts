import assert from "node:assert/strict";
import { test } from "node:test";
import { lockMatches, normaliseIp } from "../../src/modules/assessments/sittingLock.js";

test("normalises IPv4-mapped addresses", () => {
  assert.equal(normaliseIp("::ffff:127.0.0.1"), "127.0.0.1");
  assert.equal(normaliseIp("::1"), "127.0.0.1");
  assert.equal(normaliseIp(" 10.0.0.8 "), "10.0.0.8");
  assert.equal(normaliseIp(null), null);
});

test("locks a sitting to session and IP", () => {
  const bind = { sessionId: "sess-1", ip: "10.0.0.8", studentId: "stu", dueAt: Date.now(), bindSession: true, bindIp: true };
  assert.equal(lockMatches(bind, "sess-1", "10.0.0.8"), null);
  assert.equal(lockMatches(bind, "sess-2", "10.0.0.8"), "SESSION");
  assert.equal(lockMatches(bind, "sess-1", "10.0.0.9"), "IP");
});
