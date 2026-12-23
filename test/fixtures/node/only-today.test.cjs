const { it } = require("node:test");
const assert = require("node:assert");
it("steady", () => {});
it("wants a leap day", () => assert.strictEqual(new Date().getDate(), 29));
it(`is named ${new Date().getFullYear()}`, () => {});
