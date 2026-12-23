import { UsageError } from "./errors.js";
import { ordinaryDayAfter, type Moment } from "./moments.js";
import { COMMAND, LOAD, keyOf, run, tail, type Run, type TestResult } from "./run.js";

const DAY = 86_400_000;

/**
 * - `date`: only this date and hour, an ordinary later day is fine
 * - `hour`: this time zone, but only at this hour of the day
 * - `zone`: the time zone alone is enough, with today's clock
 * - `locale`: the locale alone is enough
 */
export type Cause = "date" | "hour" | "zone" | "locale";

export interface Finding {
  file: string;
  name: string;
  hits: { moment: string; cause: Cause; message: string }[];
}

/** Passes for some time and then fails on every later date that was tried. */
export interface Expired {
  file: string;
  name: string;
  message: string;
  passedAt: number;
  failedAt: number;
}

export interface MomentSummary extends Moment {
  seconds: number;
  /** Tests with a result at this moment. */
  tests: number;
  failed: number;
}

export interface Report {
  command: string;
  home: string;
  runners: string[];
  /** Tests that passed in every normal run. Only these can become findings. */
  steady: number;
  moments: MomentSummary[];
  findings: Finding[];
  expired: Expired[];
  /** Failed in every normal run. */
  alreadyFailing: TestResult[];
  /** Different results in the normal runs, or failed at a moment but not when that moment was repeated. */
  unsteady: { file: string; name: string; where: string }[];
  /** Fails in the normal runs and passes at a moment: the failure depends on the clock. */
  failsOnlyNow: { file: string; name: string; moments: string[] }[];
  notes: string[];
}

export interface CheckOptions {
  home: string;
  now: number;
  normalRuns: number;
  timeoutSeconds: number;
  onRun?: (label: string, result: Run | undefined) => void;
}

export async function check(command: string[], moments: Moment[], options: CheckOptions): Promise<Report> {
  const { home, now, normalRuns } = options;
  const attempt = async (label: string, moment: Moment | undefined) => {
    options.onRun?.(label, undefined);
    const result = await run(command, moment, options.timeoutSeconds);
    options.onRun?.(label, result);
    return result;
  };

  const normal: Run[] = [];
  for (let i = 1; i <= normalRuns; i++) {
    const result = await attempt(`normal run ${i} of ${normalRuns}`, undefined);
    if (result.timedOut) throw new UsageError(`The normal run took more than ${options.timeoutSeconds} seconds. Raise --timeout, or check that the command does not wait for changes.`);
    normal.push(result);
  }
  const { steady, failing, unsteady: flaky } = sortNormal(normal);
  const last = normal.at(-1)!;
  if (last.runners.length > 0 && ![...steady].some((key) => !isCommand(key))) {
    throw new UsageError(`No test passed in the normal runs, so there is nothing to compare.\n\n${tail(last.output)}`);
  }
  if (last.runners.length === 0 && !steady.has(commandKey)) {
    throw new UsageError(`The command fails without any change (exit code ${last.exitCode}), and no known test runner delivered results.\n\n${tail(last.output)}`);
  }

  const unsteady: Report["unsteady"] = flaky.map((test) => ({ ...test, where: "the normal runs" }));
  const summaries: MomentSummary[] = [];
  const notes: string[] = [];
  const results = new Map<string, Run>();
  const failures = new Map<string, Map<string, TestResult>>();

  const visit = async (moment: Moment) => {
    const result = await attempt(moment.id, moment);
    const found = newFailures(result, steady, last);
    if (found.size > 0) {
      const repeat = newFailures(await attempt(`${moment.id}, again`, moment), steady, last);
      for (const [key, test] of found) {
        if (repeat.has(key)) continue;
        found.delete(key);
        unsteady.push({ file: test.file, name: test.name, where: moment.id });
      }
    }
    results.set(moment.id, result);
    failures.set(moment.id, found);
    summaries.push({ ...moment, seconds: result.seconds, tests: result.tests.size - 1, failed: found.size });
    if (moment.lastsMinutes !== undefined && result.seconds > moment.lastsMinutes * 60) {
      notes.push(`${moment.id}: the run took ${Math.round(result.seconds / 60)} minutes, so part of it ran after the interesting ${moment.lastsMinutes} minutes.`);
    }
    if (moment.zone !== undefined && !result.zones.some((zone) => sameZone(zone, moment.zone!))) {
      notes.push(`${moment.id}: your tests set their own time zone (${result.zones.join(", ")}), so only the clock moved.`);
    }
    return found;
  };

  for (const moment of moments) await visit(moment);

  // Control 1: an ordinary day after every moment. What still fails there has expired.
  const isFar = (moment: Moment) => moment.start !== undefined && Math.abs(moment.start - now) > 2 * DAY;
  const dated = moments.filter(isFar).sort((a, b) => a.start! - b.start!);
  const latest = dated.at(-1);
  let later: Moment | undefined;
  if (latest && latest.start! > now) {
    later = ordinaryDayAfter(latest.start!, home);
    await visit(later);
    dated.push(later);
  }

  const expired: Expired[] = [];
  const handled = new Set<string>();
  for (const [key, test] of later ? failures.get(later.id)! : []) {
    const firstBad = dated.length - 1 - [...dated].reverse().findIndex((moment) => !failures.get(moment.id)!.has(key));
    // findIndex gives -1 when it failed on every date, which makes this dated.length.
    const good = firstBad === dated.length ? -1 : firstBad;
    expired.push({
      file: test.file, name: test.name, message: test.message,
      passedAt: good === -1 ? now : dated[good]!.start!,
      failedAt: dated[good + 1]!.start!,
    });
    for (const moment of dated.slice(good + 1)) handled.add(`${moment.id}\n${key}`);
  }

  // Control 2: the same place with today's clock, only where it can tell two causes apart.
  const findings = new Map<string, Finding>();
  for (const moment of moments) {
    const found = [...failures.get(moment.id)!].filter(([key]) => !handled.has(`${moment.id}\n${key}`));
    if (found.length === 0) continue;
    const hasPlace = moment.zone !== undefined || moment.locale !== undefined;
    let place: Map<string, TestResult> | undefined;
    if (hasPlace && moment.start !== undefined) {
      const { start: _start, lastsMinutes: _lasts, ...rest } = moment;
      place = newFailures(await attempt(`${moment.id}, with today's clock`, rest), steady, last);
    }
    for (const [key, test] of found) {
      const samePlace = moment.start === undefined || place?.has(key);
      const cause: Cause = !hasPlace || !samePlace ? (hasPlace && !isFar(moment) ? "hour" : "date") : moment.zone !== undefined ? "zone" : "locale";
      const finding = findings.get(key) ?? { file: test.file, name: test.name, hits: [] };
      finding.hits.push({ moment: moment.id, cause, message: test.message });
      findings.set(key, finding);
    }
  }

  const failsOnlyNow = failing
    .map(({ file, name }) => ({
      file, name,
      moments: [...results].filter(([, result]) => result.tests.get(keyOf({ file, name }))?.status === "pass").map(([id]) => id),
    }))
    .filter((test) => test.moments.length > 0);

  notes.push(...missingNotes(results, steady, failures));
  return {
    command: command.join(" "), home, runners: last.runners,
    steady: [...steady].filter((key) => !isCommand(key)).length,
    moments: summaries, findings: [...findings.values()], expired,
    alreadyFailing: failing, unsteady: dedupe(unsteady), failsOnlyNow, notes,
  };
}

const commandKey = keyOf({ file: "", name: COMMAND });
const isCommand = (key: string) => key === commandKey;

const canonicalZone = (zone: string) => new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
const sameZone = (a: string, b: string) => canonicalZone(a) === canonicalZone(b);

function sortNormal(runs: Run[]): { steady: Set<string>; failing: TestResult[]; unsteady: { file: string; name: string }[] } {
  const steady = new Set<string>();
  const failing: TestResult[] = [];
  const unsteady: { file: string; name: string }[] = [];
  const all = new Map(runs.flatMap((result) => [...result.tests]));
  for (const [key, test] of all) {
    const statuses = new Set(runs.map((result) => result.tests.get(key)?.status ?? "missing"));
    if (statuses.size > 1) unsteady.push({ file: test.file, name: test.name });
    else if (test.status === "pass") steady.add(key);
    else if (test.status === "fail" && !isCommand(key)) failing.push(test);
  }
  return { steady, failing, unsteady };
}

/**
 * Tests that fail now and passed in the normal runs. A test that the normal runs never had
 * also counts: a file that no longer loads, or a test with a date in its name.
 */
export function newFailures(result: Run, steady: Set<string>, normal: Run): Map<string, TestResult> {
  const found = new Map<string, TestResult>();
  for (const [key, test] of result.tests) {
    if (test.status !== "fail" || isCommand(key)) continue;
    if (steady.has(key) || !normal.tests.has(key)) found.set(key, test);
  }
  // The command only matters when no test explains its exit code.
  const command = result.tests.get(commandKey)!;
  const explained = [...result.tests].some(([key, test]) => !isCommand(key) && test.status === "fail");
  const lostTests = normal.runners.some((runner) => !result.runners.includes(runner));
  if (command.status === "fail" && ((steady.has(commandKey) && !explained) || lostTests || result.timedOut)) {
    const detail = result.runners.length === 0 || lostTests ? `${command.message}: ${tail(result.output, 1)}` : command.message;
    found.set(commandKey, { ...command, message: detail });
  }
  return found;
}

/** Tests that vanished without a failure that explains it. Usually they have a date in their name. */
function missingNotes(results: Map<string, Run>, steady: Set<string>, failures: Map<string, Map<string, TestResult>>): string[] {
  const notes: string[] = [];
  for (const [id, result] of results) {
    const failed = failures.get(id)!;
    if (failed.has(commandKey)) continue;
    const broken = new Set([...failed.values()].filter((test) => test.name === LOAD || test.name.includes(" hook")).map((test) => test.file));
    const missing = [...steady].filter((key) => !isCommand(key) && !broken.has(key.split("\n")[0]!) && (result.tests.get(key)?.status ?? "skip") === "skip");
    if (missing.length === 0) continue;
    const example = missing[0]!.split("\n")[1]!;
    notes.push(`${id}: ${missing.length} ${missing.length === 1 ? "test" : "tests"} did not run under the same name, for example "${example}".`);
  }
  return notes;
}

function dedupe<T extends object>(items: T[]): T[] {
  return [...new Map(items.map((item) => [JSON.stringify(item), item])).values()];
}
