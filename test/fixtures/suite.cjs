// The same tests for every runner. `it` and `describe` come from the runner.
const assert = require("node:assert");
const dates = require("./dates.cjs");

module.exports = ({ describe, it }) => {
  describe("billing", () => {
    it("renews one month later", () => {
      const now = new Date();
      const months = (dates.sameDayNextMonth(now).getMonth() - now.getMonth() + 12) % 12;
      assert.strictEqual(months, 1);
    });
    it("ships tomorrow", () => {
      const now = new Date();
      assert.notStrictEqual(dates.tomorrow(now).getDate(), now.getDate());
    });
    it("stores the local day", () => {
      const now = new Date();
      assert.strictEqual(Number(dates.dayKey(now).slice(8)), now.getDate());
    });
    it("accepts the coupon", () => assert.ok(dates.COUPON_EXPIRES > new Date()));
    it("formats the month", () => assert.notStrictEqual(new Date(2020, 0, 5).toLocaleDateString(undefined, { month: "long" }), "Januar"));
    it("knows the month length", () => {
      const days = dates.daysInMonth(new Date());
      assert.ok(days >= 28 && days <= 31);
    });
    it("was broken before", () => assert.fail("always"));
  });
};
