import { describe, expect, it } from "vitest";
import { customMoment, knownMoments, nextClockChange, ordinaryDayAfter, toInstant, wallClock } from "../src/moments.js";
import { shorten } from "../src/run.js";

const at = (iso: string) => Date.parse(iso);
const starts = (now: string, home: string) =>
  Object.fromEntries(knownMoments(at(now), home).map((moment) => [moment.id, moment.start === undefined ? null : new Date(moment.start).toISOString()]));

describe("known moments", () => {
  it("are the next ones after now", () => {
    expect(starts("2026-12-23T12:00:00Z", "America/Sao_Paulo")).toEqual({
      "month-end": "2027-01-31T15:00:00.000Z",
      "year-end": "2026-12-31T23:50:00.000Z",
      "spring-forward": "2027-03-14T06:30:00.000Z",
      "fall-back": "2027-11-07T04:30:00.000Z",
      "leap-day": "2028-02-29T15:00:00.000Z",
      india: "2026-12-22T23:00:00.000Z",
      "los-angeles": "2026-12-24T05:00:00.000Z",
      german: null,
      turkish: null,
    });
  });

  it("move on once they have passed, and skip 2100", () => {
    expect(starts("2028-02-29T13:00:00Z", "UTC")["leap-day"]).toBe("2032-02-29T12:00:00.000Z");
    expect(starts("2097-01-01T00:00:00Z", "UTC")["leap-day"]).toBe("2104-02-29T12:00:00.000Z");
  });
});

describe("time zones", () => {
  it("go both ways", () => {
    const instant = toInstant("Asia/Kathmandu", { year: 2027, month: 3, day: 1, hour: 6 });
    expect(new Date(instant).toISOString()).toBe("2027-03-01T00:15:00.000Z");
    expect(wallClock("Asia/Kathmandu", instant)).toBe("2027-03-01 06:00");
  });

  it("find clock changes, also of half an hour", () => {
    expect(new Date(nextClockChange("Europe/Lisbon", at("2027-01-01T00:00:00Z"), true)).toISOString()).toBe("2027-03-28T01:00:00.000Z");
    expect(new Date(nextClockChange("Australia/Lord_Howe", at("2027-01-01T00:00:00Z"), false)).toISOString()).toBe("2027-04-03T15:00:00.000Z");
    expect(() => nextClockChange("Asia/Tokyo", at("2027-01-01T00:00:00Z"), true)).toThrow("no clock change");
  });
});

it("the control day is a Wednesday noon that is not near a month end", () => {
  for (let month = 0; month < 24; month++) {
    const start = ordinaryDayAfter(Date.UTC(2027, month, 28, 12), "UTC").start!;
    const day = new Date(start);
    expect([day.getUTCDay(), day.getUTCHours()]).toEqual([3, 12]);
    expect(day.getUTCDate()).toBeGreaterThanOrEqual(12);
    expect(day.getUTCDate()).toBeLessThanOrEqual(18);
    expect(start).toBeGreaterThan(Date.UTC(2027, month, 28, 12));
  }
});

describe("custom moments", () => {
  it("read the time in the given zone", () => {
    expect(customMoment({ at: "2028-02-29T23:50", zone: "Asia/Tokyo" }, "UTC").start).toBe(at("2028-02-29T14:50:00Z"));
    expect(customMoment({ at: "2028-02-29" }, "UTC").start).toBe(at("2028-02-29T00:00:00Z"));
  });

  it.each(["2027-02-29T10:00", "2027-13-01", "tomorrow", "2027-03-14T02:30"])("refuse %s in New York", (text) => {
    expect(() => customMoment({ at: text, zone: "America/New_York" }, "UTC")).toThrow("not a time that exists");
  });
});

it("error messages keep the values and lose the stack", () => {
  expect(shorten("Error: expect(received).toBe(expected)\n\nExpected: 2\nReceived: 1\n    at Object.<anonymous> (x.js:1:1)")).toBe(
    "Error: expect(received).toBe(expected)  Expected: 2  Received: 1",
  );
  expect(shorten("assert.strictEqual(received, expected)\n\nExpected value to strictly be equal to:\n  1\nReceived:\n  2\n")).toBe(
    "assert.strictEqual(received, expected)  Expected value to strictly be equal to: 1  Received: 2",
  );
});
