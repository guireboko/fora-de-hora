// Reporter for mocha: writes one flat list of results.
import fs = require("node:fs");

interface Runnable {
  file?: string;
  titlePath(): string[];
}

const write = fs.writeFileSync;
const target = process.env["FORA_DE_HORA_REPORT"]!;

class Reporter {
  constructor(runner: { on(event: string, listener: (test: Runnable, error?: Error) => void): void }) {
    const tests: object[] = [];
    const add = (status: string) => (test: Runnable, error?: Error) => {
      tests.push({ file: test.file ?? "", name: test.titlePath().join(" > "), status, message: error?.message ?? "" });
    };
    runner.on("pass", add("pass"));
    runner.on("fail", add("fail"));
    runner.on("pending", add("skip"));
    runner.on("end", () => write(target, JSON.stringify({ tests })));
  }
}

export = Reporter;
