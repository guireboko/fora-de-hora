import { UsageError } from "./errors.js";

export interface Moment {
  id: string;
  title: string;
  /** What this moment tends to break. */
  why: string;
  /** Where the clock starts, in epoch milliseconds. Undefined keeps the real clock. */
  start?: number;
  /** Time zone for the test command. Undefined keeps yours. */
  zone?: string;
  locale?: string;
  /** Minutes until the interesting part is over, such as midnight. */
  lastsMinutes?: number;
}

interface Wall {
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Minutes ahead of UTC in this zone at this instant. */
export function offsetMinutes(zone: string, instant: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((wall - Math.floor(instant / 1000) * 1000) / MINUTE);
}

/** The instant at which clocks in `zone` show this time. */
export function toInstant(zone: string, { year, month, day, hour = 0, minute = 0 }: Wall): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const guess = wall - offsetMinutes(zone, wall) * MINUTE;
  return wall - offsetMinutes(zone, guess) * MINUTE;
}

/** "2028-02-29 12:00", as clocks in `zone` show it. */
export function wallClock(zone: string, instant: number): string {
  return new Date(instant + offsetMinutes(zone, instant) * MINUTE).toISOString().slice(0, 16).replace("T", " ");
}

function today(zone: string, now: number): Wall & { year: number } {
  const [year, month, day] = wallClock(zone, now).slice(0, 10).split("-").map(Number) as [number, number, number];
  return { year, month, day };
}

/** The next time this date comes round, strictly after now. */
function next(zone: string, now: number, wall: Omit<Wall, "year">, accept: (year: number) => boolean = () => true): number {
  for (let year = today(zone, now).year; ; year++) {
    if (!accept(year)) continue;
    const instant = toInstant(zone, { year, ...wall });
    if (instant > now) return instant;
  }
}

/** The next clock change in `zone`, forwards or backwards. */
export function nextClockChange(zone: string, now: number, forward: boolean): number {
  for (let hour = Math.ceil(now / (60 * MINUTE)) * 60 * MINUTE; hour < now + 400 * DAY; hour += 60 * MINUTE) {
    const change = offsetMinutes(zone, hour) - offsetMinutes(zone, hour - 60 * MINUTE);
    if (forward ? change > 0 : change < 0) return hour;
  }
  throw new UsageError(`${zone} has no clock change in the next year.`);
}

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export const DEFAULT_MOMENTS = ["month-end", "year-end", "spring-forward", "fall-back", "leap-day", "india", "los-angeles", "german"];

export function knownMoments(now: number, home: string): Moment[] {
  const newYork = "America/New_York";
  const spring = nextClockChange(newYork, now, true);
  const autumn = nextClockChange(newYork, now, false);
  return [
    {
      id: "month-end", title: "31 January, noon", lastsMinutes: 12 * 60,
      why: "One month later there is no day 31, so setMonth(+1) lands in March.",
      start: next(home, now, { month: 1, day: 31, hour: 12 }),
    },
    {
      id: "year-end", title: "31 December, 23:50 UTC", lastsMinutes: 10, zone: "UTC",
      why: "Anything a few minutes ahead is in another day, month, year and ISO week.",
      start: next("UTC", now, { month: 12, day: 31, hour: 23, minute: 50 }),
    },
    {
      id: "spring-forward", title: "clocks go forward, New York", lastsMinutes: 22 * 60, zone: newYork,
      why: "The day has 23 hours, and 02:30 does not exist.",
      start: spring - 30 * MINUTE,
    },
    {
      id: "fall-back", title: "clocks go back, New York", lastsMinutes: 60, zone: newYork,
      why: "The day has 25 hours: now plus 24 hours is still today.",
      start: autumn - 90 * MINUTE,
    },
    {
      id: "leap-day", title: "29 February, noon", lastsMinutes: 12 * 60,
      why: "One year later, or earlier, this date does not exist.",
      start: next(home, now, { month: 2, day: 29, hour: 12 }, isLeap),
    },
    {
      id: "india", title: "today 04:30 in India", lastsMinutes: 60, zone: "Asia/Kolkata",
      why: "UTC is still on the previous day, and the offset is not a whole hour.",
      start: toInstant("Asia/Kolkata", { ...today("Asia/Kolkata", now), hour: 4, minute: 30 }),
    },
    {
      id: "los-angeles", title: "today 21:00 in Los Angeles", lastsMinutes: 3 * 60, zone: "America/Los_Angeles",
      why: "UTC is already on the next day.",
      start: toInstant("America/Los_Angeles", { ...today("America/Los_Angeles", now), hour: 21 }),
    },
    { id: "german", title: "German locale", why: "1.234,5 instead of 1,234.5, and 31.1.2027 instead of 1/31/2027.", locale: "de-DE" },
    { id: "turkish", title: "Turkish locale", why: '"I" and "i" are different letters, also when a comparison ignores case.', locale: "tr-TR" },
  ];
}

/** An ordinary Wednesday noon, two to seven weeks after the given moment. Used to recognise expired fixtures. */
export function ordinaryDayAfter(instant: number, home: string): Moment {
  const { year, month } = today(home, instant);
  const middle = Date.UTC(year, month, 12);
  const wednesday = new Date(middle + ((3 - new Date(middle).getUTCDay() + 7) % 7) * DAY);
  const start = toInstant(home, { year: wednesday.getUTCFullYear(), month: wednesday.getUTCMonth() + 1, day: wednesday.getUTCDate(), hour: 12 });
  return { id: "later", title: "an ordinary Wednesday, later", why: "Nothing special. What fails here has expired.", start };
}

export interface CustomMoment {
  at?: string;
  zone?: string;
  locale?: string;
}

export function customMoment({ at, zone, locale }: CustomMoment, home: string): Moment {
  const moment: Moment = { id: "custom", title: [at, zone, locale].filter(Boolean).join(", "), why: "The moment you asked for." };
  if (zone !== undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
    } catch {
      throw new UsageError(`Unknown time zone: ${zone}. Use a name like Europe/Lisbon.`);
    }
    moment.zone = zone;
  }
  if (locale !== undefined) {
    try {
      moment.locale = Intl.getCanonicalLocales(locale)[0]!;
    } catch {
      throw new UsageError(`Unknown locale: ${locale}. Use a name like pt-BR.`);
    }
  }
  if (at !== undefined) {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(at);
    const [year, month, day, hour, minute] = (match ?? []).slice(1).map((part) => Number(part ?? 0));
    const start = match ? toInstant(zone ?? home, { year: year!, month: month!, day: day!, hour: hour!, minute: minute! }) : NaN;
    // Reading the clock back catches 31 February and hours that a clock change skips.
    if (!match || wallClock(zone ?? home, start) !== `${at.slice(0, 10)} ${match[4] ?? "00"}:${match[5] ?? "00"}`) {
      throw new UsageError(`${at} is not a time that exists in ${zone ?? home}. Use the form 2028-02-29T23:50.`);
    }
    moment.start = start;
  }
  return moment;
}
