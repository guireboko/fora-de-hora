// Loaded into every Node process of the test command through NODE_OPTIONS=--require.
// It does three things: moves the clock (and the default locale), asks the test runner for
// machine-readable results, and leaves a note so the parent knows the clock really moved.
import fs = require("node:fs");
import path = require("node:path");
import vm = require("node:vm");
import { syncBuiltinESMExports } from "node:module";
import { spawnSync } from "node:child_process";
import { isMainThread, threadId } from "node:worker_threads";

interface Settings {
  /** Where reports and notes go. Null means: only move the clock. */
  dir: string | null;
  /** Milliseconds to add to the real clock. */
  offset: number;
  locale: string | null;
}

const LOADED = Symbol.for("fora-de-hora.loaded");
const append = fs.appendFileSync;

const raw = process.env["FORA_DE_HORA"];
if (raw && !(globalThis as Record<symbol, unknown>)[LOADED]) {
  Object.defineProperty(globalThis, LOADED, { value: true });
  const script = scriptInfo(process.argv[1]);
  // npm and friends keep the real time: they only start the tests, and they write to shared caches.
  if (!isPackageManager(script)) main(JSON.parse(raw) as Settings, script);
}

function main(settings: Settings, script: ScriptInfo): void {
  const note = (data: object) => {
    if (settings.dir === null) return;
    try {
      append(path.join(settings.dir, "notes.jsonl"), `${JSON.stringify({ pid: process.pid, thread: threadId, ...data })}\n`);
    } catch {
      // The folder is gone when the parent has already stopped waiting for us.
    }
  };

  if (settings.dir !== null && isMainThread) askForReport(settings.dir, script, note);

  const zone = () => new Intl.DateTimeFormat("en").resolvedOptions().timeZone;
  const vitestWorker = process.env["VITEST"] !== undefined && (!isMainThread || ["vitest", "tinypool"].includes(script.owner));
  note({ kind: "process", zone: zone(), vitestWorker });
  if (settings.offset === 0 && settings.locale === null) return;

  install(globalThis, settings.offset, settings.locale, true);
  if (settings.offset !== 0) {
    Object.defineProperty(performance, "timeOrigin", { value: performance.timeOrigin + settings.offset, configurable: true, enumerable: true });
  }
  patchVm(settings, () => note({ kind: "context", zone: zone() }));
}

/** Jest, vitest's vm pools and jsdom run code in separate contexts, each with its own Date. */
function patchVm(settings: Settings, onContext: () => void): void {
  const done = new WeakSet<object>();
  const source = `(${install.toString()})`;
  const create = vm.createContext;
  const run = vm.runInContext;
  let noted = false;

  const prepare = (context: vm.Context): vm.Context => {
    if (done.has(context)) return context;
    done.add(context);
    // A sandbox that brings its own Date asked for that Date.
    const ownDate = Object.prototype.hasOwnProperty.call(context, "Date");
    (run(source, context) as typeof install)(run("globalThis", context) as typeof globalThis, settings.offset, settings.locale, !ownDate);
    if (!noted) onContext();
    noted = true;
    return context;
  };

  vm.createContext = new Proxy(create, {
    apply: (target, self, args) => prepare(Reflect.apply(target, self, args) as vm.Context),
  });
  vm.Script.prototype.runInNewContext = function (this: vm.Script, object?: vm.Context, options?: vm.RunningScriptInNewContextOptions) {
    const contextOptions: vm.CreateContextOptions = {};
    if (options?.contextName !== undefined) contextOptions.name = options.contextName;
    if (options?.contextOrigin !== undefined) contextOptions.origin = options.contextOrigin;
    if (options?.contextCodeGeneration !== undefined) contextOptions.codeGeneration = options.contextCodeGeneration;
    if (options?.microtaskMode !== undefined) contextOptions.microtaskMode = options.microtaskMode;
    return this.runInContext(prepare(create(object, contextOptions)), options) as unknown;
  };
  syncBuiltinESMExports();
}

/**
 * Moves the clock of one realm. Also runs as source text inside vm contexts, so it must not
 * use anything declared outside itself.
 *
 * Date becomes a Proxy over the real constructor: instances are real dates, subclasses and
 * `instanceof` work, and fake timer libraries find every property they copy.
 */
function install(realm: typeof globalThis, offset: number, locale: string | null, replaceDate: boolean): void {
  const RealDate = realm.Date;
  const realNow = RealDate.now;
  const now = () => realNow() + offset;
  const wrap = (object: any, key: string, apply: (target: any, self: any, args: any[]) => unknown) => {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (typeof descriptor?.value !== "function") return;
    Object.defineProperty(object, key, { ...descriptor, value: new Proxy(descriptor.value, { apply }) });
  };

  if (offset !== 0 && replaceDate) {
    wrap(RealDate, "now", () => now());
    const ShiftedDate = new Proxy(RealDate, {
      construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget) as object,
      apply: () => new RealDate(now()).toString(),
    });
    Object.defineProperty(RealDate.prototype, "constructor", { value: ShiftedDate, writable: true, configurable: true });
    Object.defineProperty(realm, "Date", { value: ShiftedDate, writable: true, configurable: true, enumerable: false });

    // Formatting "now" without passing a date reads the clock inside V8.
    const formatter = realm.Intl.DateTimeFormat.prototype;
    const format = Object.getOwnPropertyDescriptor(formatter, "format");
    if (format?.get) {
      const real = format.get;
      const bound = new WeakMap<object, unknown>();
      Object.defineProperty(formatter, "format", {
        ...format,
        get(this: Intl.DateTimeFormat) {
          const known = bound.get(this);
          if (known) return known;
          const inner = real.call(this) as (date?: unknown) => string;
          const outer = (date?: unknown) => inner(date === undefined ? now() : date);
          bound.set(this, outer);
          return outer;
        },
      });
    }
    wrap(formatter, "formatToParts", (target, self, args) => Reflect.apply(target, self, [args[0] === undefined ? now() : args[0]]));

    const temporal = (realm as any).Temporal;
    if (temporal?.Now) {
      const instant = () => temporal.Instant.fromEpochMilliseconds(now());
      const zoned = (zone?: unknown) => instant().toZonedDateTimeISO(zone === undefined ? temporal.Now.timeZoneId() : zone);
      wrap(temporal.Now, "instant", () => instant());
      wrap(temporal.Now, "zonedDateTimeISO", (_t, _s, args) => zoned(args[0]));
      wrap(temporal.Now, "plainDateTimeISO", (_t, _s, args) => zoned(args[0]).toPlainDateTime());
      wrap(temporal.Now, "plainDateISO", (_t, _s, args) => zoned(args[0]).toPlainDate());
      wrap(temporal.Now, "plainTimeISO", (_t, _s, args) => zoned(args[0]).toPlainTime());
    }
  }

  // Node on Windows ignores LC_ALL, so the default locale is filled in here when it did not change.
  if (locale !== null && new realm.Intl.NumberFormat().resolvedOptions().locale !== locale) {
    const fill = (args: any[]) => (args[0] === undefined ? [locale, ...args.slice(1)] : args);
    const intl = realm.Intl as any;
    for (const name of ["Collator", "DateTimeFormat", "DurationFormat", "ListFormat", "NumberFormat", "PluralRules", "RelativeTimeFormat", "Segmenter"]) {
      const Real = intl[name];
      if (typeof Real !== "function") continue;
      const Localized = new Proxy(Real, {
        construct: (target, args, newTarget) => Reflect.construct(target, fill(args), newTarget) as object,
        apply: (target, self, args) => Reflect.apply(target, self, fill(args)),
      });
      Object.defineProperty(Real.prototype, "constructor", { value: Localized, writable: true, configurable: true });
      Object.defineProperty(intl, name, { value: Localized, writable: true, configurable: true, enumerable: false });
    }
    const first = (target: any, self: any, args: any[]) => Reflect.apply(target, self, fill(args));
    for (const key of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) wrap(RealDate.prototype, key, first);
    wrap(realm.Number.prototype, "toLocaleString", first);
    wrap(realm.BigInt.prototype, "toLocaleString", first);
    wrap(realm.String.prototype, "toLocaleUpperCase", first);
    wrap(realm.String.prototype, "toLocaleLowerCase", first);
    wrap(realm.String.prototype, "localeCompare", (target, self, args) =>
      Reflect.apply(target, self, args[1] === undefined ? [args[0], locale, ...args.slice(2)] : args),
    );
  }
}

interface ScriptInfo {
  /** Name of the package that owns the script being run. */
  owner: string;
  base: string;
}

function scriptInfo(file: string | undefined): ScriptInfo {
  if (file === undefined) return { owner: "", base: "" };
  try {
    const real = fs.realpathSync(file);
    for (let dir = path.dirname(real); ; dir = path.dirname(dir)) {
      const manifest = path.join(dir, "package.json");
      if (fs.existsSync(manifest)) {
        const { name } = JSON.parse(fs.readFileSync(manifest, "utf8")) as { name?: string };
        if (name) return { owner: name, base: path.basename(real) };
      }
      if (dir === path.dirname(dir)) break;
    }
    return { owner: "", base: path.basename(real) };
  } catch {
    return { owner: "", base: path.basename(file) };
  }
}

function isPackageManager({ owner, base }: ScriptInfo): boolean {
  return ["npm", "pnpm", "yarn", "corepack", "@yarnpkg/cli"].includes(owner) || /^(yarn|pnpm)[-.\d]*\.[cm]?js$/.test(base);
}

/** Adds the options that make a known runner write its results to a file. */
function askForReport(dir: string, script: ScriptInfo, note: (data: object) => void): void {
  const target = (runner: string) => {
    const file = path.join(dir, `${runner}-${process.pid}.json`);
    note({ kind: "runner", runner, file: path.basename(file) });
    return file;
  };
  const refuseUpdate = (args: string[], flag: RegExp) => {
    const found = args.find((arg) => flag.test(arg));
    if (found === undefined) return;
    note({ kind: "refused", flag: found });
    process.exit(2);
  };

  if (process.execArgv.includes("--test") && process.env["NODE_TEST_CONTEXT"] === undefined) {
    const reporter = `file:///${path.join(__dirname, "node-reporter.js").replace(/\\/g, "/").replace(/^\//, "")}`.replace(/ /g, "%20");
    if (process.execArgv.some((arg) => arg.includes("node-reporter.js"))) return;
    refuseUpdate(process.execArgv, /^--test-update-snapshots$/);
    // Reporter options are read before any preload runs, so start the same command again with ours.
    const options = strip(process.execArgv, ["--test-reporter", "--test-reporter-destination"], /^--(watch|experimental-test-coverage|test-coverage-.*)$/);
    const result = spawnSync(process.execPath, [...options, `--test-reporter=${reporter}`, "--test-reporter-destination=stdout", ...process.argv.slice(1)], {
      stdio: "inherit",
      env: { ...process.env, FORA_DE_HORA_REPORT: target("node") },
    });
    process.exit(result.status ?? 1);
  }

  const args = process.argv.slice(2);
  const end = args.indexOf("--");
  const own = end === -1 ? args : args.slice(0, end);
  const rest = end === -1 ? [] : args.slice(end);
  const replace = (next: string[]) => process.argv.splice(2, Infinity, ...next, ...rest);

  if (script.owner === "vitest" && script.base === "vitest.mjs") {
    refuseUpdate(own, /^(-u|--update)(?!=(false|none|new)$)(=.*)?$/);
    const kept = strip(own, ["--reporter", "--outputFile"], /^(-w|--watch|--ui|--open|--coverage(\.enabled)?(=.*)?|--outputFile\..*)$/);
    replace([...kept, "--watch=false", "--coverage.enabled=false", "--reporter=json", `--outputFile.json=${target("vitest")}`]);
  } else if ((script.owner === "jest" || script.owner === "jest-cli") && script.base === "jest.js") {
    refuseUpdate(own, /^(-u|--updateSnapshot)(?!=false$)(=.*)?$/);
    const kept = strip(own, ["--outputFile", "--reporters"], /^(--json|--watch|--watchAll|--coverage|--collectCoverage|--collect-coverage)(=.*)?$/);
    replace([...kept, "--coverage=false", "--json", `--outputFile=${target("jest")}`]);
  } else if (script.owner === "mocha" && /^(_?mocha|cli)(\.[cm]?js)?$/.test(script.base)) {
    const reporter = path.join(__dirname, "mocha-reporter.cjs");
    if (own.includes(reporter)) return; // mocha starts itself again when it needs Node options
    const kept = strip(own, ["--reporter", "-R", "--reporter-option", "--reporter-options", "-O"], /^(-w|--watch)$/);
    process.env["FORA_DE_HORA_REPORT"] = target("mocha");
    replace([...kept, "--reporter", reporter]);
  }
}

/** Removes options, in both the `--name value` and the `--name=value` form, and flags without a value. */
function strip(args: string[], withValue: string[], flags: RegExp): string[] {
  const kept: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (withValue.includes(arg)) i++;
    else if (!withValue.some((name) => arg.startsWith(`${name}=`)) && !flags.test(arg)) kept.push(arg);
  }
  return kept;
}
