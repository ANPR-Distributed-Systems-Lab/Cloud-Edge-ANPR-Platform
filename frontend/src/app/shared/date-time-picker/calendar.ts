/**
 * Days are kept as yyyy-MM-dd and counted in UTC, where every day has 24 hours, so a change to
 * or from summer time never skips or repeats one.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKS_SHOWN = 6;
const DAYS_IN_WEEK = 7;

export interface LocalDateTime {
  day: string;
  hour: number;
  minute: number;
}

function toDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** The value of a datetime-local input: the local time without a zone, up to the minute. */
export function toInputValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** Reads the value of a datetime-local input; null when it is empty. */
export function parseInputValue(value: string): LocalDateTime | null {
  const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value);
  return parts && { day: parts[1], hour: Number(parts[2]), minute: Number(parts[3]) };
}

export function addDays(day: string, count: number): string {
  return toDay(Date.parse(day) + count * DAY_MS);
}

/** The same day of another month, or its last day when the month is shorter. */
export function addMonths(day: string, count: number): string {
  const date = new Date(day);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + count;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return toDay(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

/** The weeks of a month (yyyy-MM), from Monday; always six, so the window keeps its height. */
export function monthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const daysSinceMonday = (new Date(first).getUTCDay() + 6) % DAYS_IN_WEEK;
  const monday = addDays(first, -daysSinceMonday);
  return Array.from({ length: WEEKS_SHOWN }, (_, week) =>
    Array.from({ length: DAYS_IN_WEEK }, (_, day) => addDays(monday, week * DAYS_IN_WEEK + day)),
  );
}
