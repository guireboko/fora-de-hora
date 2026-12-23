# Contributing

You need Node.js 22 or later.

```sh
npm install
npm test
npm run typecheck
```

`npm test` builds first, because the tests run `dist/cli.js` on real vitest, jest, mocha and `node --test` commands. That takes a few minutes.

- `src/preload.cts` runs inside every Node process of the user's tests. It moves the clock and asks the runner for a report. Its `install` function also runs as source text inside vm contexts, so it must not use anything outside itself.
- `src/run.ts` starts the command and reads the reports.
- `src/check.ts` decides which runs to make, compares them and names the cause.
- `src/moments.ts` computes the dates.
- `test/fixtures/suite.cjs` has one test per classic date mistake. `test/fixtures/probes.cjs` must pass at every moment.

A test that only fails because fora-de-hora changed something other than the time, zone or locale is a bug here. The smallest test that shows it is very welcome.
