import { describe, expect, it } from "vitest";
import { cli, RUNNERS } from "./helpers.js";

// test/fixtures/probes.cjs checks, inside each runner, that every way to read the time was moved
// and that fake timers, subclasses and vm contexts still work.
describe.each(Object.entries(RUNNERS))("%s", (_name, command) => {
  const start = Date.UTC(2028, 1, 29, 23, 50);

  it("runs on a moved clock, with working fake timers", () => {
    const { code, stdout, stderr } = cli(["at", "--at", "2028-02-29T23:50", "--tz", "UTC", "--", ...command("probes")], { EXPECT_START: String(start) });
    expect(code, stdout + stderr).toBe(0);
  });

  it("notices when the clock is somewhere else", () => {
    const { code, stdout, stderr } = cli(["at", "--at", "2028-02-28T23:50", "--tz", "UTC", "--", ...command("probes")], { EXPECT_START: String(start) });
    expect(stdout + stderr).toContain("is not the moved time");
    expect(code).not.toBe(0);
  });
});

describe("locale", () => {
  const print = (locale: string, code: string) => cli(["at", "--locale", locale, "--", "node", "-p", code]).stdout.trim();

  it("changes every default", () => {
    expect(print("de-DE", "(1234.5).toLocaleString()")).toBe("1.234,5");
    expect(print("de-DE", "new Intl.NumberFormat().format(1234.5)")).toBe("1.234,5");
    expect(print("de-DE", "new Date(2020,0,31).toLocaleDateString()")).toBe("31.1.2020");
    expect(print("tr-TR", "'I'.localeCompare('i', undefined, { sensitivity: 'base' }) !== 0")).toBe("true");
    expect(print("de-DE", "require('vm').runInNewContext('(1234.5).toLocaleString()')")).toBe("1.234,5");
  });

  it("copies Node, which ignores the locale here", () => {
    expect(print("tr-TR", "'i'.toLocaleUpperCase()")).toBe("I");
  });

  it("leaves an explicit locale alone", () => {
    expect(print("de-DE", "(1234.5).toLocaleString('en-US')")).toBe("1,234.5");
    expect(print("tr-TR", "'i'.toUpperCase()")).toBe("I");
  });
});

it("moves worker threads and child processes", () => {
  const code = "const w=require('worker_threads');new w.Worker('console.log(new Date().getFullYear())',{eval:true});console.log(require('child_process').execFileSync(process.execPath,['-p','new Date().getFullYear()'],{encoding:'utf8'}).trim())";
  const { stdout } = cli(["at", "--at", "2031-05-05T12:00", "--", "node", "-e", code]);
  expect(stdout.trim().split(/\s+/)).toEqual(["2031", "2031"]);
});
