import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFormula } from "../lib/database/formula/evaluator.js";

test("Formula engine supports operators, conditional, text, math, date, and list functions", () => {
  const ctx = {
    recordId: "rec-1",
    props: {
      Price: 100,
      Tax: 0.14,
      Title: "  Nosha Notes  ",
      Items: [1, 2, 3, 4],
      StartDate: "2026-01-01",
      EndDate: "2026-01-11",
      Author: {
        name: "Taha",
        email: "phone.201012345678@phone.nosha.invalid",
        hasRealEmail: false,
      },
      RealEmailAuthor: {
        name: "Sara",
        email: "sara@example.com",
        hasRealEmail: true,
      },
    },
  };

  assert.equal(evaluateFormula('round(prop("Price") * (1 + prop("Tax")), 2)', ctx).value, 114);
  assert.equal(evaluateFormula('if(prop("Price") > 50, "High", "Low")', ctx).value, "High");
  assert.equal(evaluateFormula('upper(trim(prop("Title")))', ctx).value, "NOSHA NOTES");
  assert.equal(evaluateFormula('sum(map(prop("Items"), current * 2))', ctx).value, 20);
  assert.equal(evaluateFormula('dateBetween(prop("EndDate"), prop("StartDate"), "days")', ctx).value, 10);
  assert.equal(evaluateFormula("let(x, 7, x ^ 2 + 1)", ctx).value, 50);

  // Argon #3: synthetic .invalid email must NEVER be exposed by email()
  assert.equal(evaluateFormula('email(prop("Author"))', ctx).value, "");
  assert.equal(evaluateFormula('name(prop("Author"))', ctx).value, "Taha");
  assert.equal(evaluateFormula('email(prop("RealEmailAuthor"))', ctx).value, "sara@example.com");
});

test("Formula engine handles errors safely and blocks ReDoS", () => {
  const divZero = evaluateFormula("10 / 0");
  assert.equal(divZero.ok, false);

  const redos = evaluateFormula('test("aaaaaaaaaaaa!", "(a+)+$")');
  assert.equal(redos.ok, false);

  const syntaxErr = evaluateFormula("if(1, 2");
  assert.equal(syntaxErr.ok, false);
  assert.equal(typeof syntaxErr.position, "number");
});
