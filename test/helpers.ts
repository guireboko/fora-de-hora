import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Report } from "../src/check.js";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

export function cli(args: string[], env: NodeJS.ProcessEnv = {}): { code: number | null; stdout: string; stderr: string } {
  const clean: NodeJS.ProcessEnv = { ...process.env, ...env };
  // This suite runs inside vitest. Its variables must not reach the runners under test.
  for (const name of Object.keys(clean)) if (/^(VITEST|NODE_TEST|JEST|NODE_ENV$|TEST$|FORA_DE_HORA)/.test(name)) delete clean[name];
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: clean });
  return { code: status, stdout, stderr };
}

export function report(args: string[], env: NodeJS.ProcessEnv = {}): { code: number | null; report: Report } {
  const { code, stdout, stderr } = cli(["--json", ...args], env);
  if (!stdout.startsWith("{")) throw new Error(stderr);
  return { code, report: JSON.parse(stdout) as Report };
}

const bin = (path: string) => ["node", `node_modules/${path}`];
const fixture = (path: string) => `test/fixtures/${path}`;

/** The command that runs one fixture file, for every supported runner. */
export const RUNNERS: Record<string, (name: string) => string[]> = {
  "node:test": (name) => ["node", "--test", fixture(`node/${name}.test.cjs`)],
  mocha: (name) => [...bin("mocha/bin/mocha.js"), fixture(`mocha/${name}.cjs`)],
  "jest, node": (name) => [...bin("jest/bin/jest.js"), "-c", fixture("jest/jest.config.js"), `${name}.test`],
  "jest, jsdom": (name) => [...bin("jest/bin/jest.js"), "-c", fixture("jest/jsdom.config.js"), `${name}.test`],
  ...Object.fromEntries(["forks", "threads", "vmThreads", "vmForks"].map((pool) => [
    `vitest, ${pool}`,
    (name: string) => [...bin("vitest/vitest.mjs"), "run", "--root", fixture("vitest"), "--pool", pool, name],
  ])),
};
