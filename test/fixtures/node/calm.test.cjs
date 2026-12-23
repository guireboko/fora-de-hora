const { it } = require("node:test");
const assert = require("node:assert");
const { daysInMonth } = require("../dates.cjs");
it("knows the month length", () => assert.ok(daysInMonth(new Date()) >= 28));
