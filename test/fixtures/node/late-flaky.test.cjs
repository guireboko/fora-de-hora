// Passes in both normal runs, fails in the third run, passes again after that.
const { it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
it("fails once", () => {
  const runs = Number(fs.existsSync(process.env.COUNTER) ? fs.readFileSync(process.env.COUNTER, "utf8") : 0) + 1;
  fs.writeFileSync(process.env.COUNTER, String(runs));
  assert.notStrictEqual(runs, 3);
});
