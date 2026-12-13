import assert from "node:assert/strict";
import { test } from "node:test";
import { errorMessage, isValidEmail, normalizeCode } from "./text.ts";

test("email check accepts normal addresses and trims spaces", () => {
  assert.equal(isValidEmail(" dana@example.com "), true);
  assert.equal(isValidEmail("dana@example"), false);
  assert.equal(isValidEmail("dana example.com"), false);
  assert.equal(isValidEmail(""), false);
});

test("code input keeps six digits, including digits typed on Arabic keyboards", () => {
  assert.equal(normalizeCode("123 456"), "123456");
  assert.equal(normalizeCode("12-34-56-78"), "123456");
  assert.equal(normalizeCode("١٢٣٤٥٦"), "123456");
  assert.equal(normalizeCode("abc"), "");
});

test("server error codes become Hebrew sentences", () => {
  assert.equal(errorMessage("code_expired"), "הקוד כבר לא בתוקף. אפשר לבקש קוד חדש.");
  assert.equal(errorMessage("wrong_code", 3), "הקוד שגוי. נשארו עוד 3 ניסיונות.");
  assert.equal(errorMessage("wrong_code", 1), "הקוד שגוי. נשאר עוד ניסיון אחד.");
  assert.equal(errorMessage("something_new"), "משהו השתבש. אפשר לנסות שוב.");
});
