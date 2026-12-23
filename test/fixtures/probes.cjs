// Must pass at every moment. Fake timers and separate contexts keep working on a moved clock.
const assert = require("node:assert");
const vm = require("node:vm");
const FakeTimers = require("@sinonjs/fake-timers");

module.exports = ({ it }) => {
  // fora-de-hora/test/preload.test.ts says what time it should be; without that the real clock counts.
  const expected = () => (process.env.EXPECT_START ? Number(process.env.EXPECT_START) : NaN);
  const near = (value) => {
    if (!Number.isNaN(expected())) assert.ok(value >= expected() - 1000 && value < expected() + 900_000, `${new Date(value).toISOString()} is not the moved time`);
  };

  it("every way to read the clock agrees", () => {
    near(Date.now());
    near(+new Date());
    near(Date.parse(Date()));
    near(performance.timeOrigin + performance.now());
    near(new (class extends Date {})().getTime());
    const year = String(new Date().getFullYear());
    assert.strictEqual(new Intl.DateTimeFormat("en", { year: "numeric" }).format(), year);
    assert.strictEqual(new Intl.DateTimeFormat("en", { year: "numeric" }).formatToParts()[0].value, year);
    if (typeof Temporal !== "undefined") {
      near(Temporal.Now.instant().epochMilliseconds);
      assert.strictEqual(String(Temporal.Now.plainDateISO().year), year);
    }
  });
  it("dates are ordinary dates", () => {
    const date = new Date();
    assert.ok(date instanceof Date);
    assert.strictEqual(date.constructor, Date);
    assert.strictEqual(Object.prototype.toString.call(date), "[object Date]");
    assert.strictEqual(Date.name, "Date");
    assert.strictEqual(Date.length, 7);
    assert.match(Function.prototype.toString.call(Date), /\[native code\]/);
    assert.deepStrictEqual(Object.keys(globalThis).filter((key) => key === "Date"), []);
    assert.strictEqual(new Date(2020, 1, 29).getMonth(), 1);
    assert.strictEqual(Date.UTC(2020, 0, 1), 1577836800000);
    class Mine extends Date {}
    assert.ok(new Mine(0) instanceof Mine);
    const format = new Intl.DateTimeFormat("en");
    assert.strictEqual(format.format, format.format);
  });
  it("time advances", async () => {
    const before = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const passed = Date.now() - before;
    assert.ok(passed >= 25 && passed < 5000, String(passed));
  });
  it("new contexts are moved, and sandboxes stay clean", () => {
    near(vm.runInNewContext("Date.now()"));
    near(vm.runInContext("+new Date()", vm.createContext({})));
    near(new vm.Script("Date.now()").runInNewContext({}));
    const sandbox = { a: 1 };
    vm.runInNewContext("b = a + 1", sandbox);
    assert.deepStrictEqual(sandbox, { a: 1, b: 2 });
    assert.strictEqual(vm.runInNewContext("Date.now()", { Date: { now: () => 5 } }), 5);
  });
  it("sinon fake timers", () => {
    const before = Date.now();
    const clock = FakeTimers.withGlobal(globalThis).install({ now: new Date("2020-02-29T12:00:00Z") });
    try {
      assert.strictEqual(new Date().toISOString(), "2020-02-29T12:00:00.000Z");
      assert.strictEqual(new Intl.DateTimeFormat("en", { year: "numeric" }).format(), "2020");
      clock.tick(1000);
      assert.strictEqual(Date.now(), Date.UTC(2020, 1, 29, 12, 0, 1));
      assert.ok(new Date() instanceof Date);
    } finally {
      clock.uninstall();
    }
    assert.ok(Date.now() >= before);
    near(Date.now());
  });
};
