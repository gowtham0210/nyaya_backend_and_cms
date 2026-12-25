// Calendar-day helpers. "Today" is always a date in the configured application timezone.
const { app } = require('../config/env');

const localDay = (date = new Date(), tz = app.timezone) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/** 'YYYY-MM-DD' plus n days (pure calendar arithmetic, no timezone involved). */
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The instant (a Date) at which calendar day `day` ('YYYY-MM-DD') begins in `tz`. Handles any UTC offset, including half-hour zones. */
function startOfLocalDay(day, tz = app.timezone) {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const offsetAt = (ms) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(ms)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  };
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t); // second pass: the offset at the real instant (daylight saving)
  return new Date(t);
}

/** When the next calendar day begins in `tz`: the moment a "once per day" reward resets. */
const nextResetAt = (date = new Date(), tz = app.timezone) => startOfLocalDay(addDays(localDay(date, tz), 1), tz);

module.exports = { localDay, addDays, startOfLocalDay, nextResetAt };
