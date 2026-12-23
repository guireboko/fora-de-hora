import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cli, report, RUNNERS } from "./helpers.js";

const counter = () => ({ COUNTER: path.join(mkdtempSync(path.join(tmpdir(), "fora-de-hora-test-")), "runs") });
const node = (name: string) => RUNNERS["node:test"]!(name);
const title = (name: string) => name.replace("billing > ", "");

describe.each(["node:test", "mocha", "jest, node", "vitest, forks", "vitest, vmThreads"])("%s", (runner) => {
  it("finds each planted mistake at its moment, and nothing else", () => {
    const { code, report: result } = report(["--", ...RUNNERS[runner]!("billing")]);
    expect(code).toBe(1);
    // The hour matters for the two zones, so their cause depends on when this runs.
    const findings = Object.fromEntries(result.findings.map((finding) => [title(finding.name), finding.hits.map((hit) => hit.moment)]));
    expect(findings).toEqual({
      "renews one month later": ["month-end"],
      "ships tomorrow": ["fall-back"],
      "stores the local day": ["india", "los-angeles"],
      "formats the month": ["german"],
    });
    expect(result.expired.map((test) => title(test.name))).toEqual(["accepts the coupon"]);
    const { passedAt, failedAt } = result.expired[0]!;
    expect(passedAt).toBeLessThan(Date.UTC(2028, 0, 15));
    expect(failedAt).toBeGreaterThan(Date.UTC(2028, 0, 15));
    expect(result.alreadyFailing.map((test) => title(test.name))).toEqual(["was broken before"]);
    expect(result.steady).toBe(6);
    expect(result.unsteady).toEqual([]);
    expect(result.notes).toEqual([]);
  });
});

describe("a calm suite", () => {
  it("exits 0 and says what was tried", () => {
    const { code, stdout } = cli(["-o", "leap-day", "--", ...node("calm")]);
    expect(stdout).toContain("1 test (node) passed in every normal run.");
    expect(stdout).toContain("No test changed result at 2 moments: leap-day, later.");
    expect(code).toBe(0);
  });

  it("works when the command chooses its own reporter", () => {
    const { code, report: result } = report(["-o", "german", "--", "node", "--test", "--test-reporter=dot", "test/fixtures/node/calm.test.cjs"]);
    expect([code, result.steady]).toEqual([0, 1]);
  });

  it("works through npm-style shell command lines", () => {
    const { code, report: result } = report(["-o", "german", "--", `${node("calm").join(" ")} && ${node("calm").join(" ")}`]);
    expect([code, result.steady]).toEqual([0, 1]);
  });
});

describe("noise", () => {
  it("leaves out a test that flips between normal runs", () => {
    const { code, report: result } = report(["-o", "german", "--", ...node("flaky")], counter());
    expect(result.unsteady).toContainEqual(expect.objectContaining({ name: "flaky", where: "the normal runs" }));
    expect(result.findings).toEqual([]);
    expect(code).toBe(0);
  });

  it("repeats a failing moment before it believes it", () => {
    const { code, report: result } = report(["-o", "german", "--", ...node("late-flaky")], counter());
    expect(result.unsteady).toEqual([expect.objectContaining({ name: "fails once", where: "german" })]);
    expect(result.findings).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("other results", () => {
  it("shows a test that fails today and passes on a leap day, and one that changes name", () => {
    const { report: result } = report(["-o", "leap-day", "--", ...node("only-today")]);
    expect(result.failsOnlyNow).toEqual([expect.objectContaining({ name: "wants a leap day", moments: ["leap-day"] })]);
    expect(result.notes.join()).toMatch(/leap-day: 1 test did not run under the same name, for example "is named \d{4}"/);
  });

  it("reports a file that no longer loads", () => {
    const { code, report: result } = report(["-o", "leap-day", "--", ...RUNNERS["jest, node"]!("load")]);
    expect(result.findings).toEqual([expect.objectContaining({ file: "test/fixtures/jest/load.test.js", name: "(could not be loaded)" })]);
    expect(result.findings[0]!.hits[0]!.message).toContain("not in February");
    expect(code).toBe(1);
  });

  it("compares the exit code when the runner is unknown", () => {
    const { code, report: result } = report(["-o", "leap-day,german", "--", "node", "test/fixtures/plain.cjs"]);
    expect(result.runners).toEqual([]);
    expect(result.findings).toEqual([expect.objectContaining({ name: "(command)", hits: [expect.objectContaining({ moment: "leap-day", cause: "date" })] })]);
    expect(code).toBe(1);
  });

  it("says when the tests set their own time zone", () => {
    const { report: result } = report(["-o", "india", "--", "node", "node_modules/jest/bin/jest.js", "-c", "test/fixtures/jest/own-zone.config.js", "load.test"]);
    expect(result.notes).toEqual(["india: your tests set their own time zone (Asia/Tokyo), so only the clock moved."]);
  });
});

describe("could not run", () => {
  it.each([
    ["nothing ran in Node", ["--", "echo hello"], "The clock never moved"],
    ["no test passes", ["--", ...node("broken")], "No test passed in the normal runs"],
    ["the test file is missing", ["--", ...node("missing")], "Could not find"],
    ["the runner is happy with no tests", ["--", ...RUNNERS["vitest, forks"]!("nothing-here"), "--passWithNoTests"], "No test passed in the normal runs"],
    ["a script that always fails", ["--", "node", "-e", "process.exit(3)"], "The command fails without any change (exit code 3)"],
    ["snapshots would be overwritten, jest", ["--", ...RUNNERS["jest, node"]!("billing"), "-u"], "updates snapshots (-u)"],
    ["snapshots would be overwritten, vitest", ["--", ...RUNNERS["vitest, forks"]!("billing"), "--update"], "updates snapshots (--update)"],
    ["the command never ends", ["--timeout", "3", "--", "node", "-e", "setInterval(()=>{},1000)"], "took more than 3 seconds"],
    ["no command", [], "Put your test command after --"],
    ["unknown moment", ["-o", "noon", "--", "node", "x"], "Unknown moment: noon"],
    ["unknown zone", ["--tz", "Mars/Olympus", "--", "node", "x"], "Unknown time zone"],
  ])("%s", (_name, args, message) => {
    const { code, stderr } = cli(args);
    expect(stderr).toContain(message);
    expect(code).toBe(2);
  });
});
