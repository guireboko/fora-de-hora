const { it, mock } = require("node:test");
const assert = require("node:assert");
require("../probes.cjs")({ it });
it("node's own mock timers", () => {
  mock.timers.enable({ apis: ["Date"], now: 1000 });
  assert.strictEqual(Date.now(), 1000);
  assert.strictEqual(new Date().getTime(), 1000);
  mock.timers.reset();
  assert.ok(Date.now() > 1e12);
});
