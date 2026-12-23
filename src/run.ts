import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { UsageError } from "./errors.js";
import type { Moment } from "./moments.js";

export type Status = "pass" | "fail" | "skip";

export interface TestResult {
  /** Relative to the current folder, with forward slashes. Empty for the command itself. */
  file: string;
  name: string;
  status: Status;
  message: string;
}

export interface Run {
  /** By file and name. The command as a whole is in here too, under COMMAND. */
  tests: Map<string, TestResult>;
  /** Runners that delivered per-test results. */
  runners: string[];
  /** The time zones that test processes really used. */
  zones: string[];
  exitCode: number;
  timedOut: boolean;
  seconds: number;
  output: string;
}

export const COMMAND = "(command)";
export const LOAD = "(could not be loaded)";
const PRELOAD = fileURLToPath(new URL("./preload.cjs", import.meta.url));

export const keyOf = (test: Pick<TestResult, "file" | "name">) => `${test.file}\n${test.name}`;

const running = new Set<ChildProcess>();

export function stopAll(): void {
  for (const child of running) stop(child);
}

function stop(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

/** A single argument is a shell command line. Several are a program and its arguments. */
function start(command: string[], env: NodeJS.ProcessEnv, inherit: boolean): ChildProcess {
  const stdio = inherit ? "inherit" as const : ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"];
  const detached = process.platform !== "win32" && !inherit;
  if (command.length === 1) return spawn(command[0]!, { env, stdio, detached, shell: true });
  if (process.platform !== "win32") return spawn(command[0]!, command.slice(1), { env, stdio, detached });
  // npm, npx and local binaries are .cmd files on Windows, which only cmd.exe can start.
  const quoted = command.map((part) => (/^[\w@./\\:=+-]+$/.test(part) ? part : `"${part.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`));
  return spawn(quoted.join(" "), { env, stdio, shell: true });
}

function environment(moment: Moment | undefined, dir: string | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const offset = moment?.start === undefined ? 0 : moment.start - Date.now();
  env["FORA_DE_HORA"] = JSON.stringify({ dir, offset, locale: moment?.locale ?? null });
  // Inside the quotes of NODE_OPTIONS a backslash is an escape character.
  const preload = `--require "${PRELOAD.replace(/\\/g, "/")}"`;
  env["NODE_OPTIONS"] = env["NODE_OPTIONS"] ? `${env["NODE_OPTIONS"]} ${preload}` : preload;
  if (moment?.zone !== undefined) env["TZ"] = moment.zone;
  if (moment?.locale !== undefined) env["LC_ALL"] = env["LANG"] = `${moment.locale.replace("-", "_")}.UTF-8`;
  return env;
}

/** Runs the command with its output on screen and nothing collected. */
export function passThrough(command: string[], moment: Moment): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = start(command, environment(moment, null), true);
    child.on("error", (error) => reject(new UsageError(`Could not start ${command[0]}: ${error.message}`)));
    child.on("close", (code) => resolve(code ?? 1));
  });
}

export async function run(command: string[], moment: Moment | undefined, timeoutSeconds: number): Promise<Run> {
  const dir = mkdtempSync(path.join(tmpdir(), "fora-de-hora-"));
  mkdirSync(dir, { recursive: true });
  const started = performance.now();
  try {
    const { exitCode, timedOut, output } = await new Promise<Pick<Run, "exitCode" | "timedOut" | "output">>((resolve, reject) => {
      const child = start(command, environment(moment, dir), false);
      running.add(child);
      let output = "";
      let timedOut = false;
      const collect = (chunk: string) => (output = (output + chunk).slice(-200_000));
      child.stdout!.setEncoding("utf8").on("data", collect);
      child.stderr!.setEncoding("utf8").on("data", collect);
      const timer = setTimeout(() => {
        timedOut = true;
        stop(child);
      }, timeoutSeconds * 1000);
      child.on("error", (error) => {
        clearTimeout(timer);
        running.delete(child);
        reject(new UsageError(`Could not start ${command[0]}: ${error.message}`));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        running.delete(child);
        resolve({ exitCode: code ?? 1, timedOut, output: stripVTControlCharacters(output) });
      });
    });
    const seconds = (performance.now() - started) / 1000;
    return { ...collectResults(dir, exitCode, timedOut, output), exitCode, timedOut, output, seconds };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

interface ProcessNote {
  kind: "process" | "context";
  pid: number;
  zone: string;
  vitestWorker?: boolean;
}

type Note =
  | ProcessNote
  | { kind: "runner"; runner: string; file: string }
  | { kind: "refused"; flag: string };

function collectResults(dir: string, exitCode: number, timedOut: boolean, output: string): Pick<Run, "tests" | "runners" | "zones"> {
  const file = path.join(dir, "notes.jsonl");
  const notes = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Note) : [];
  const processes = notes.filter((note): note is ProcessNote => note.kind === "process" || note.kind === "context");
  const refused = notes.find((note) => note.kind === "refused");
  if (refused) {
    throw new UsageError(`Your command updates snapshots (${refused.flag}). Remove that: it would store the results of an odd moment.`);
  }
  if (processes.length === 0 && !timedOut) {
    throw new UsageError(`The clock never moved: your command started no Node process that could be reached.\n\n${tail(output)}`);
  }

  const tests = new Map<string, TestResult>();
  const add = (test: TestResult) => {
    const key = keyOf(test);
    const known = tests.get(key);
    // The same name twice, for instance in two vitest projects: one failure is enough.
    if (!known || test.status === "fail" || known.status === "skip") tests.set(key, test);
  };

  const runners = notes.filter((note) => note.kind === "runner");
  const unfinished: string[] = [];
  for (const { runner, file } of runners) {
    const report = path.join(dir, file);
    if (!existsSync(report)) {
      unfinished.push(runner);
      continue;
    }
    const data = JSON.parse(readFileSync(report, "utf8")) as FlatReport & JestReport;
    const found = data.testResults ? fromJest(data) : data.tests!;
    for (const test of found) add({ ...test, file: relative(test.file), message: shorten(test.message) });
  }
  if (tests.size > 0 && runners.every((note) => note.runner === "vitest") && !processes.some((note) => note.vitestWorker)) {
    throw new UsageError("Vitest ran the tests outside Node, probably in browser mode. The clock of a browser cannot be moved from here.");
  }

  const problem = timedOut ? "stopped after the time limit" : unfinished.length > 0 ? `${unfinished.join(", ")} did not finish` : `exit code ${exitCode}`;
  add({ file: "", name: COMMAND, status: exitCode === 0 && !timedOut ? "pass" : "fail", message: problem });
  return {
    tests,
    runners: [...new Set(runners.map((note) => note.runner))].filter((runner) => !unfinished.includes(runner)),
    zones: testZones(processes),
  };
}

/** Runner processes come first and may change TZ for their workers, so prefer what the workers saw. */
function testZones(notes: ProcessNote[]): string[] {
  const inner = notes.filter((note) => note.kind === "context" || note.vitestWorker);
  return [...new Set((inner.length > 0 ? inner : notes).map((note) => note.zone))];
}

interface FlatReport {
  tests?: TestResult[];
}

/** The format of `jest --json`, which vitest's json reporter follows. */
interface JestReport {
  testResults?: {
    name: string;
    status: string;
    message?: string;
    assertionResults: { ancestorTitles: string[]; title: string; status: string; failureMessages?: string[] | null }[];
  }[];
}

function fromJest(report: JestReport): TestResult[] {
  return report.testResults!.flatMap((suite) => {
    const tests = suite.assertionResults.map((test): TestResult => ({
      file: suite.name,
      name: [...test.ancestorTitles, test.title].filter(Boolean).join(" > "),
      status: test.status === "passed" ? "pass" : test.status === "failed" ? "fail" : "skip",
      message: test.failureMessages?.[0] ?? "",
    }));
    if (suite.status === "failed" && !tests.some((test) => test.status === "fail")) {
      tests.push({ file: suite.name, name: LOAD, status: "fail", message: suite.message ?? "" });
    }
    return tests;
  });
}

function relative(file: string): string {
  if (file === "") return "";
  return path.relative(process.cwd(), path.resolve(file)).replace(/\\/g, "/");
}

/** The first line of an error, plus the expected and received values. */
export function shorten(message: string): string {
  const raw = stripVTControlCharacters(message).split(/\n\s+at /)[0]!.split("\n").map((line) => line.trim()).filter(Boolean);
  // Jest puts a title above the error when a file does not load.
  if (raw.length > 1 && raw[0]!.startsWith("● ")) raw.shift();
  const lines: string[] = [];
  // Some assertion libraries put the value on the line after "Received:".
  for (const line of raw) {
    if (lines.at(-1)?.endsWith(":")) lines[lines.length - 1] += ` ${line}`;
    else lines.push(line);
  }
  const isValue = /^(Expected|Received)\b.*:|^[+-] (?!Expected|Received|actual|expected)|^\S.* !== /;
  const text = [lines[0] ?? "", ...lines.slice(1).filter((line) => isValue.test(line)).slice(0, 2)].join("  ");
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

export function tail(output: string, count = 25): string {
  return output.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean).slice(-count).join("\n");
}
