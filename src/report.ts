import type { Cause, Report } from "./check.js";
import { wallClock, type Moment } from "./moments.js";

const CAUSES: Record<Cause, string> = {
  date: "this date and hour",
  hour: "this time zone at this hour",
  zone: "the time zone alone",
  locale: "the locale alone",
};

const LIMIT = 20;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const label = (test: { file: string; name: string }) => (test.file === "" ? test.name : `${test.file} > ${test.name}`);

/** Arguments of `fora-de-hora at` that show the first finding. */
function example({ findings, expired, moments, home }: Report): string {
  const id = findings[0]?.hits[0]?.moment;
  if (id !== undefined && id !== "custom") return id;
  const custom = id === undefined ? { start: expired[0]!.failedAt } as Moment : moments.find((moment) => moment.id === id)!;
  const parts = [];
  if (custom.start !== undefined) parts.push(`--at ${wallClock(custom.zone ?? home, custom.start).replace(" ", "T")}`);
  if (custom.zone !== undefined) parts.push(`--tz ${custom.zone}`);
  if (custom.locale !== undefined) parts.push(`--locale ${custom.locale}`);
  return parts.join(" ");
}

export function renderText(report: Report, all = false): string {
  const lines: string[] = [];
  const list = <T>(items: T[], show: (item: T) => string[]) => {
    const shown = all ? items : items.slice(0, LIMIT);
    for (const item of shown) lines.push(...show(item));
    if (shown.length < items.length) lines.push(`  ... and ${items.length - shown.length} more, use --all to see them`);
    lines.push("");
  };

  lines.push(report.runners.length > 0
    ? `${count(report.steady, "test")} (${report.runners.join(", ")}) passed in every normal run.`
    : "No known test runner found, so only the exit code of the command was compared.");
  lines.push("");

  for (const moment of report.moments) {
    const found = report.findings.filter((finding) => finding.hits.some((hit) => hit.moment === moment.id));
    if (found.length === 0) continue;
    const zone = moment.zone ?? report.home;
    const when = moment.start === undefined ? "" : `, ${wallClock(zone, moment.start)} ${zone}`;
    lines.push(`${moment.id}: ${count(found.length, "test")} fail${found.length === 1 ? "s" : ""}  (${moment.title}${when})`, `  ${moment.why}`, "");
    list(found, (finding) => {
      const hit = finding.hits.find((each) => each.moment === moment.id)!;
      return [`  ${label(finding)}`, `    ${hit.message}`, `    cause: ${CAUSES[hit.cause]}`];
    });
  }

  if (report.expired.length > 0) {
    lines.push("Expires: passes today, fails on any date after some point", "");
    list(report.expired, (test) => [
      `  ${label(test)}`,
      `    ${test.message}`,
      `    passes on ${wallClock(report.home, test.passedAt).slice(0, 10)}, fails from ${wallClock(report.home, test.failedAt).slice(0, 10)} or earlier`,
    ]);
  }
  if (report.failsOnlyNow.length > 0) {
    lines.push("Fails in your normal run, but passes at another moment", "");
    list(report.failsOnlyNow, (test) => [`  ${label(test)}`, `    passes at: ${test.moments.join(", ")}`]);
  }
  const others = report.alreadyFailing.length - report.failsOnlyNow.length;
  if (others > 0) lines.push(`Left out: ${count(others, "test")} that ${others === 1 ? "fails" : "fail"} without any change.`);
  if (report.unsteady.length > 0) {
    lines.push(`Left out: ${count(report.unsteady.length, "result")} that changed between two equal runs.`);
    list(report.unsteady, (test) => [`  ${label(test)}  (in ${test.where})`]);
  }
  for (const note of report.notes) lines.push(`Note: ${note}`);
  if (lines.at(-1) !== "") lines.push("");

  const tried = report.moments.length;
  const affected = new Set([...report.findings, ...report.expired].map(label)).size;
  if (affected === 0) {
    lines.push(`No test changed result at ${count(tried, "moment")}: ${report.moments.map((moment) => moment.id).join(", ")}.`);
  } else {
    lines.push(`${count(affected, "test")} changed result at ${count(tried, "moment")}.`);
    lines.push(`To see one happen: fora-de-hora at ${example(report)} -- ${report.command}`);
  }
  return `${lines.join("\n")}\n`;
}
