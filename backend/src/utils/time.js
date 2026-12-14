// Calendar-day helpers. "Today" is always a date in the configured application timezone.
const { app } = require('../config/env');

const localDay = (date = new Date(), tz = app.timezone) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/** 'YYYY-MM-DD' plus n days (pure calendar arithmetic, no timezone involved). */
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

module.exports = { localDay, addDays };
