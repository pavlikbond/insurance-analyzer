/** Business days run on US Eastern time; a due date falls at 5 pm so it reads as the same date across the US and in UTC. */
const TIME_ZONE = "America/New_York";
const DUE_HOUR = 17;
const DAY_MS = 24 * 60 * 60 * 1000;

const FIXED_HOLIDAYS = ["1-1", "6-19", "7-4", "11-11", "12-25"];

// Calendar dates are handled as UTC midnights, so date arithmetic is never affected by daylight saving.

/** US federal holidays, including the weekday on which a weekend holiday is observed. */
function isFederalHoliday(date: Date): boolean {
  const isFixed = (d: Date) => FIXED_HOLIDAYS.includes(`${d.getUTCMonth() + 1}-${d.getUTCDate()}`);
  const weekday = date.getUTCDay();
  if (isFixed(date)) return true;
  if (weekday === 5 && isFixed(new Date(date.getTime() + DAY_MS))) return true; // Saturday, observed on Friday
  if (weekday === 1 && isFixed(new Date(date.getTime() - DAY_MS))) return true; // Sunday, observed on Monday

  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const nth = Math.ceil(day / 7);
  if (weekday === 1) {
    return (
      (month === 1 && nth === 3) || // Martin Luther King Jr. Day
      (month === 2 && nth === 3) || // Washington's Birthday
      (month === 5 && day > 24) || // Memorial Day (last Monday)
      (month === 9 && nth === 1) || // Labor Day
      (month === 10 && nth === 2) // Columbus Day
    );
  }
  return weekday === 4 && month === 11 && nth === 4; // Thanksgiving
}

function easternParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") };
}

/** 5 pm Eastern, `days` business days after `from`. The day of `from` itself is not counted. */
export function addBusinessDays(from: Date, days: number): Date {
  const start = easternParts(from);
  let date = new Date(Date.UTC(start.year, start.month - 1, start.day));
  for (let left = days; left > 0; ) {
    date = new Date(date.getTime() + DAY_MS);
    const isWeekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    if (!isWeekend && !isFederalHoliday(date)) left--;
  }
  const due = new Date(date.getTime() + DUE_HOUR * 60 * 60 * 1000);
  // `due` is 5 pm UTC; shift it by the Eastern offset on that day (4 or 5 hours).
  return new Date(due.getTime() + (DUE_HOUR - easternParts(due).hour) * 60 * 60 * 1000);
}
