#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { check } from "./check.js";
import { UsageError } from "./errors.js";
import { customMoment, DEFAULT_MOMENTS, knownMoments, wallClock, type Moment } from "./moments.js";
import { renderText } from "./report.js";
import { passThrough, stopAll } from "./run.js";

const HELP = `Usage: fora-de-hora [options] -- <test command>
       fora-de-hora at <moment> -- <test command>
       fora-de-hora list

Runs your test command several times, each time with the clock started at an awkward
moment, and lists the tests that change result.

  at <moment>            run once at that moment, with the normal output of your tests
  list                   show the moments

Options:
  -o, --only <list>      use these moments (comma-separated) instead of the default ones
      --at <time>        use this local time, such as 2028-02-29T23:50
      --tz <zone>        use this time zone, such as Europe/Lisbon
      --locale <name>    use this locale, such as pt-BR
      --normal-runs <n>  normal runs to find flaky tests first (default 2)
      --timeout <sec>    stop a run after this long (default 600)
      --all              list every test instead of the first 20 of each group
      --json             print the report as JSON
  -h, --help             show this help
  -v, --version          show the version

Exit codes: 0 no test changed result, 1 some did, 2 could not run.
`;

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const split = argv.indexOf("--");
  const command = split === -1 ? [] : argv.slice(split + 1);
  let parsed;
  try {
    parsed = parseArgs({
      args: split === -1 ? argv : argv.slice(0, split),
      allowPositionals: true,
      options: {
        only: { type: "string", short: "o", multiple: true },
        at: { type: "string" },
        tz: { type: "string" },
        locale: { type: "string" },
        "normal-runs": { type: "string", default: "2" },
        timeout: { type: "string", default: "600" },
        all: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    process.stdout.write(`${version}\n`);
    return 0;
  }

  const now = Date.now();
  const home = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const known = knownMoments(now, home);
  const find = (id: string): Moment => {
    const moment = known.find((each) => each.id === id);
    if (!moment) throw new UsageError(`Unknown moment: ${id}. Known: ${known.map((each) => each.id).join(", ")}.`);
    return moment;
  };
  const asked = { ...(values.at && { at: values.at }), ...(values.tz && { zone: values.tz }), ...(values.locale && { locale: values.locale }) };
  const custom = Object.keys(asked).length > 0 ? customMoment(asked, home) : undefined;
  const [action, ...others] = positionals;

  if (action === "list" && others.length === 0) {
    for (const moment of known) {
      const zone = moment.zone ?? home;
      const when = moment.start === undefined ? moment.locale! : `${wallClock(zone, moment.start)} ${zone}`;
      process.stdout.write(`${moment.id.padEnd(15)} ${when}${DEFAULT_MOMENTS.includes(moment.id) ? "" : "  (only with --only)"}\n${" ".repeat(16)}${moment.why}\n`);
    }
    return 0;
  }
  if (command.length === 0) throw new UsageError("Put your test command after --, for example: fora-de-hora -- npm test");
  if (action === "at" && others.length <= 1) {
    const moment = others[0] !== undefined ? find(others[0]) : custom;
    if (!moment) throw new UsageError("Which moment? For example: fora-de-hora at leap-day -- npm test");
    return passThrough(command, moment);
  }
  if (action !== undefined) throw new UsageError(`Unexpected argument: ${action}. Put your test command after --.`);

  const only = values.only?.flatMap((list) => list.split(",")).map((id) => id.trim()).filter(Boolean);
  const chosen = [...new Set(only ?? (custom ? [] : DEFAULT_MOMENTS))].map(find);
  if (custom) chosen.push(custom);
  if (chosen.length === 0) throw new UsageError("--only needs at least one moment.");

  const report = await check(command, chosen, {
    home, now,
    normalRuns: positive("--normal-runs", values["normal-runs"]),
    timeoutSeconds: positive("--timeout", values.timeout),
    onRun: (label, result) => {
      if (result) process.stderr.write(`${label}: ${result.seconds.toFixed(1)} s\n`);
    },
  });
  process.stdout.write(values.json ? `${JSON.stringify(report, null, 2)}\n` : `\n${renderText(report, values.all)}`);
  return report.findings.length + report.expired.length > 0 ? 1 : 0;
}

function positive(name: string, text: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) throw new UsageError(`${name} needs a whole number above 0, not ${text}.`);
  return value;
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopAll();
    process.exit(130);
  });
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`fora-de-hora: ${error instanceof UsageError ? error.message : (error as Error).stack}\n`);
    process.exitCode = 2;
  },
);
