import assert from "node:assert/strict";
import test from "node:test";

import { passwordResetUrl, renderPasswordResetEmail } from "../../src/integrations/email/templates/passwordReset.js";

const data = {
  firstName: "<b>Ann</b>",
  surname: "Phiri",
  email: "ann@example.com",
  token: "abc123",
  expiresInMinutes: 60,
  siteUrl: "https://hosom.example.org/",
  supportEmail: "help@example.com",
};

test("reset link opens the login page with the token in the fragment", () => {
  assert.equal(passwordResetUrl(data.siteUrl, data.token), "https://hosom.example.org/login#reset=abc123");
});

test("reset email has the link in both versions, states the expiry and escapes names", () => {
  const email = renderPasswordResetEmail(data);
  for (const body of [email.html, email.text]) {
    assert.ok(body.includes("https://hosom.example.org/login#reset=abc123"));
    assert.ok(body.includes("expires in 60 minutes"));
  }
  assert.ok(!email.html.includes("<b>Ann</b>"));
});
