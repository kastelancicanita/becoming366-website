import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const dates = require("./consecutive-dates.js");

const early = new Date("2026-01-01T00:00:00.000Z");

test("five consecutive years keep the same month and day at noon UTC", () => {
  const plan = dates.fiveConsecutiveYears("2027-06-15", early);
  assert.equal(plan.ok, true);
  assert.equal(plan.adjusted, false);
  assert.deepEqual(plan.dates, [
    "2027-06-15T12:00:00.000Z",
    "2028-06-15T12:00:00.000Z",
    "2029-06-15T12:00:00.000Z",
    "2030-06-15T12:00:00.000Z",
    "2031-06-15T12:00:00.000Z",
  ]);
});

test("a year boundary stays on 31 December", () => {
  const plan = dates.fiveConsecutiveYears("2027-12-31", early);
  assert.equal(plan.ok, true);
  assert.equal(plan.dates[0], "2027-12-31T12:00:00.000Z");
  assert.equal(plan.dates[4], "2031-12-31T12:00:00.000Z");
});

test("29 February becomes 28 February in a common year", () => {
  const plan = dates.fiveConsecutiveYears("2028-02-29", early);
  assert.equal(plan.ok, true);
  assert.equal(plan.adjusted, true);
  assert.deepEqual(plan.dates, [
    "2028-02-29T12:00:00.000Z",
    "2029-02-28T12:00:00.000Z",
    "2030-02-28T12:00:00.000Z",
    "2031-02-28T12:00:00.000Z",
    "2032-02-29T12:00:00.000Z",
  ]);
});

test("29 February is rejected when the starting year is not a leap year", () => {
  const plan = dates.fiveConsecutiveYears("2027-02-29", early);
  assert.deepEqual(plan, { ok: false, code: "invalid_date" });
});

test("a starting date that is not still in the future is rejected", () => {
  const atNoon = new Date("2027-06-15T12:00:00.000Z");
  const plan = dates.fiveConsecutiveYears("2027-06-15", atNoon);
  assert.deepEqual(plan, { ok: false, code: "date_not_future" });
});

test("noon UTC on the starting day is allowed one second before that instant", () => {
  const justBefore = new Date("2027-06-15T11:59:59.000Z");
  const plan = dates.fiveConsecutiveYears("2027-06-15", justBefore);
  assert.equal(plan.ok, true);
  assert.equal(plan.dates[0], "2027-06-15T12:00:00.000Z");
});
