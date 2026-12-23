# fora-de-hora

**Finds the tests that only pass because of what day it is and where you are.**

A test suite can be green today and red on 29 February, on the last day of the month, on the day the clocks change, or on the laptop of a colleague in another time zone. You find out on that day, with a broken build and no change to blame.

fora-de-hora runs your existing test command several times. Each time the clock starts at an awkward moment and keeps ticking. Then it lists the tests that changed result, and why. You change nothing in your tests.

This is part of what it printed for [tough-cookie](https://github.com/salesforce/tough-cookie) at commit `a74b218`, on 23 December 2026:

```
1059 tests (vitest) passed in every normal run.

Expires: passes today, fails on any date after some point

  lib/__tests__/ietf.spec.ts > IETF http state tests > Set/get cookie tests > CHROMIUM0016
    AssertionError: expected +0 to be 1 // Object.is equality
    passes on 2027-03-14, fails from 2027-11-07 or earlier
```

The test data has a cookie that expires on 18 April 2027.

The name is Portuguese for "at an odd hour". The project is young: this is the first version.

## Quick start

Not on npm yet. Install the packaged release from GitHub:

```sh
npm install --save-dev https://github.com/guireboko/fora-de-hora/releases/download/v0.1.0/fora-de-hora-0.1.0.tgz
```

Put your test command after `--`:

```sh
npx fora-de-hora -- npm test
```

It needs Node.js 22 or later, no admin rights, and does not touch the clock of your computer. It works on Windows, including the locale, which Node does not take from the environment there.

To see one failure with the normal output of your test runner:

```sh
npx fora-de-hora at leap-day -- npx vitest run src/billing.test.ts
```

## The moments

| Name | The clock starts at | What tends to break |
| --- | --- | --- |
| `month-end` | 31 January, noon | One month later there is no day 31 |
| `year-end` | 31 December, 23:50 UTC | A few minutes later it is another day, month and year |
| `spring-forward` | New York, 30 minutes before the clocks go forward | The day has 23 hours |
| `fall-back` | New York, 00:30 on the day the clocks go back | "Now plus 24 hours" is still today |
| `leap-day` | 29 February, noon | One year later this date does not exist |
| `india` | today, 04:30 in India | UTC is still on the previous day |
| `los-angeles` | today, 21:00 in Los Angeles | UTC is already on the next day |
| `german` | now, German locale | `1.234,5` and `31.1.2027` |
| `turkish` | now, Turkish locale (only with `--only`) | `I` and `i` are different letters, also when `localeCompare` ignores case |

Dates are the next ones after today. `npx fora-de-hora list` shows them.

| Option | |
| --- | --- |
| `-o, --only <list>` | Use these moments, comma-separated |
| `--at <time>` | Your own local time, such as `2028-02-29T23:50` |
| `--tz <zone>` | Your own time zone, such as `Europe/Lisbon` |
| `--locale <name>` | Your own locale, such as `pt-BR` |
| `--normal-runs <n>` | Normal runs to find flaky tests first (default 2) |
| `--timeout <sec>` | Stop a run after this long (default 600) |
| `--all` | List every test instead of the first 20 of each group |
| `--json` | Print the report as JSON |

Exit codes: 0 when no test changed result, 1 when some did, 2 when it could not run.

## How it decides

1. It runs your command twice without changes. Tests that fail both times, or change between the two, are left out of the findings and listed apart.
2. It runs your command at each moment. When a test fails there, it runs that moment again. Only a test that fails both times is a finding.
3. It runs once on an ordinary Wednesday after the last moment. A test that fails there too has nothing to do with leap days. Something in it expired.
4. When a moment also changes the time zone, it runs with that zone and today's clock. That tells "the time zone alone" from "this date and hour".

So expect at least 11 runs of your suite, one after the other. Use `--only` for a slow one.

It is an error, not a pass, when no test ran, when the clock did not move, or when your command updates snapshots.

## Test runners

| Runner | Result |
| --- | --- |
| vitest, jest, mocha, `node --test` | Every test, through npm scripts too |
| Any other command that runs on Node | Only the exit code of the whole command |

For the known runners it adds its own reporter to the command and turns coverage and watch mode off.

The fake timers of vitest, jest, sinon and `node:test` keep working, and so do the separate `vm` contexts of jest, jsdom and the `vmThreads` pool. Each of those is checked in the [tests](test/fixtures/probes.cjs).

## CI

The dates move forward by themselves, so a weekly run finds new problems without new code:

```yaml
on:
  schedule:
    - cron: "0 6 * * 1"
jobs:
  odd-hours:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm ci
      - run: npx fora-de-hora -- npm test
```

## Tried on

All on 23 December 2026, on Windows, from a computer in São Paulo:

| Project | Tests that always pass | Findings |
| --- | --- | --- |
| [dayjs](https://github.com/iamkun/dayjs) `eafca5b`, `npx jest` | 785 | 9 tests, on clock changes, on 29 February and in Los Angeles |
| [tough-cookie](https://github.com/salesforce/tough-cookie) `a74b218` | 1059 | 2 tests that expire |
| [cron-parser](https://github.com/harrisiirak/cron-parser) `9042cfc`, `npx jest` | 521 | 2 tests, in India |
| cron-parser, `npm run test:unit` | 543 | none: the script fixes the time zone to UTC, and the report says so |
| [jsonwebtoken](https://github.com/auth0/node-jsonwebtoken) `b924272` | 510 | none |
| [@fastify/cookie](https://github.com/fastify/fastify-cookie) `737388d` | 58 | none |

A finding can be a wrong test or a wrong program. One of the dayjs tests adds hours to midnight and expects 24 of them in every day. That is a wrong test.

## What it does not catch

- **Code that no test runs.** It only asks your existing tests again.
- **Tests with a fixed time.** A test that sets its own clock with fake timers sees the same date at every moment. That is good for the test, but it hides mistakes in the code.
- **Browsers.** Cypress, Playwright pages and vitest browser mode keep the real clock. Vitest browser mode is refused with an error.
- **Other clocks.** File times, the `Date` header of Node's HTTP server, certificate checks, databases and programs that are not Node keep the real time. A test that compares one of them with `Date.now()` can fail for that reason alone.
- **Processes started with a clean environment.** The clock moves through `NODE_OPTIONS`.
- **A zone your command sets itself,** such as `TZ=UTC jest`. The report tells you when that happens.
- **Every date.** It tries the moments in the table, not a whole year.

## Related tools

- **[jetlag](https://github.com/OmShiv/jetlag)** (`jetlagged` on npm) is the closest, and came first. It also runs a test command in other zones, dates and languages. It covers Python and Ruby as well, has 28 destinations and runs them in parallel. Choose it for those languages or for more places. fora-de-hora is for Node only. It takes results from the test runner instead of reading its output, tells an expired fixture from a leap day bug and the zone from the date, and supports Windows. This comparison comes from reading jetlag 0.1.0, not from running it.
- **[libfaketime](https://github.com/wolfcw/libfaketime)** moves the clock of almost any program on Linux and macOS, one run at a time.
- **[@sinonjs/fake-timers](https://github.com/sinonjs/fake-timers)**, and the fake timers of vitest and jest, set the time inside one test. Use them to fix what this tool finds.
- **[timezone-mock](https://github.com/Jimbly/timezone-mock)** changes the time zone inside one test.

## License

[MIT](LICENSE). Built with AI assistance.
