import { expect, it, vi } from "vitest";
import probes from "../probes.cjs";
probes({ it });
it("vitest fake timers", () => {
  vi.useFakeTimers({ now: new Date("2020-02-29T12:00:00Z") });
  expect(new Date().toISOString()).toBe("2020-02-29T12:00:00.000Z");
  vi.advanceTimersByTime(1000);
  expect(Date.now()).toBe(Date.UTC(2020, 1, 29, 12, 0, 1));
  vi.useRealTimers();
  expect(Date.now()).toBeGreaterThan(1.7e12);
  vi.setSystemTime(0);
  expect(new Date().getTime()).toBeLessThan(1000);
  vi.useRealTimers();
  expect(new Date()).toEqual(expect.any(Date));
});
