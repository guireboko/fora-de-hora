require("../probes.cjs")({ it });
it("jest fake timers", () => {
  jest.useFakeTimers({ now: new Date("2020-02-29T12:00:00Z") });
  expect(new Date().toISOString()).toBe("2020-02-29T12:00:00.000Z");
  jest.advanceTimersByTime(1000);
  expect(Date.now()).toBe(Date.UTC(2020, 1, 29, 12, 0, 1));
  jest.useRealTimers();
  expect(Date.now()).toBeGreaterThan(1.7e12);
  const spy = jest.spyOn(Date, "now").mockReturnValue(7);
  expect(Date.now()).toBe(7);
  spy.mockRestore();
  expect(new Date()).toEqual(expect.any(Date));
});
