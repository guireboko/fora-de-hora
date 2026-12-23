# Changelog

## 0.1.0

First version of fora-de-hora.

- Runs a test command at eight awkward moments, plus an ordinary later day as a control.
- Per-test results from vitest, jest, mocha and `node --test`. Exit code only for other Node commands.
- Names the cause: this date, this time zone at this hour, the time zone alone, the locale alone, or a fixture that expires.
- Two normal runs first, and a repeat of every failing moment, to keep flaky tests out of the findings.
- `fora-de-hora at <moment>` runs once with the normal output of your tests.
