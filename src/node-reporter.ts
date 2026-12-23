// Reporter for `node --test`: writes one flat list of results.
import { writeFileSync } from "node:fs";

interface TestEvent {
  type: string;
  data: {
    name: string;
    nesting: number;
    file?: string;
    skip?: unknown;
    todo?: unknown;
    details?: { type?: string; error?: { message?: string; failureType?: string; cause?: unknown } };
  };
}

export default async function* report(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const tests: object[] = [];
  const stack: string[] = [];
  for await (const { type, data } of source) {
    if (type === "test:start") {
      stack.length = data.nesting;
      stack[data.nesting] = data.name;
    }
    if (type !== "test:pass" && type !== "test:fail") continue;
    const error = data.details?.error;
    // A parent that failed only because of its children says nothing new.
    if (error?.failureType === "subtestsFailed") continue;
    if (type === "test:pass" && data.details?.type === "suite") continue;
    const skipped = data.skip !== undefined || data.todo !== undefined;
    const cause = error?.cause;
    tests.push({
      file: data.file ?? "",
      name: [...stack.slice(0, data.nesting), data.name].join(" > "),
      status: skipped ? "skip" : type === "test:pass" ? "pass" : "fail",
      message: cause instanceof Error ? cause.message : String(cause ?? error?.message ?? ""),
    });
  }
  writeFileSync(process.env["FORA_DE_HORA_REPORT"]!, JSON.stringify({ tests }));
  yield `${tests.length} results\n`;
}
