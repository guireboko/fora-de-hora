// Changes result on every run, whatever the clock says.
const { it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
it("steady", () => {});
it("flaky", () => {
  const runs = Number(fs.existsSync(process.env.COUNTER) ? fs.readFileSync(process.env.COUNTER, "utf8") : 0) + 1;
  fs.writeFileSync(process.env.COUNTER, String(runs));
  assert.strictEqual(runs % 2, 0);
});
