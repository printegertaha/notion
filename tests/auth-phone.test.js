import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeEgyptianPhone,
  resolveIdentifier,
  sanitizeUserForClient,
} from "../lib/auth/phone.js";
import { loginSchema, signupSchema } from "../lib/auth/schemas.js";

test("Egyptian phone normalization accepts 010/011/012/015 formats only", () => {
  assert.equal(normalizeEgyptianPhone("010-1234-5678"), "+201012345678");
  assert.equal(normalizeEgyptianPhone("+20 101 234 5678"), "+201012345678");
  assert.equal(normalizeEgyptianPhone("1012345678"), "+201012345678");
  assert.equal(normalizeEgyptianPhone("01198765432"), "+201198765432");
  assert.equal(normalizeEgyptianPhone("01298765432"), "+201298765432");
  assert.equal(normalizeEgyptianPhone("01598765432"), "+201598765432");

  // Invalid prefixes or non-Egyptian numbers
  assert.equal(normalizeEgyptianPhone("01912345678"), null);
  assert.equal(normalizeEgyptianPhone("+966501234567"), null);
  assert.equal(normalizeEgyptianPhone("0101234"), null);
});

test("resolveIdentifier rejects manual .invalid emails", () => {
  assert.equal(resolveIdentifier("fake@phone.nosha.invalid").type, "invalid");
  assert.equal(resolveIdentifier("user@example.com").type, "email");
  const phoneRes = resolveIdentifier("01012345678");
  assert.equal(phoneRes.type, "phone");
  assert.equal(phoneRes.phone, "+201012345678");
});

test("sanitizeUserForClient never leaks synthetic .invalid email", () => {
  const phoneUser = sanitizeUserForClient({
    id: "u1",
    name: "Taha",
    email: "phone.201012345678@phone.nosha.invalid",
    hasRealEmail: false,
    phone: "+201012345678",
  });
  assert.equal(phoneUser.email, null);
  assert.equal(phoneUser.phone, "+201012345678");
});

test("signupSchema enforces 4 fields and password match", () => {
  const bad = signupSchema.safeParse({
    name: " ",
    identifier: "01912345678",
    password: "password123",
    confirmPassword: "password456",
  });
  assert.equal(bad.success, false);

  const ok = signupSchema.safeParse({
    name: "Taha",
    identifier: "1012345678",
    password: "password123",
    confirmPassword: "password123",
  });
  assert.equal(ok.success, true);

  const loginOk = loginSchema.safeParse({
    identifier: "010-1234-5678",
    password: "password123",
  });
  assert.equal(loginOk.success, true);
});
