export const MENOUFIA_COORDS = {
  lat: 30.5594,
  lng: 31.0118,
  timeZone: "Africa/Cairo",
};

// Egyptian General Authority of Survey parameters
const FAJR_ANGLE = 19.5;
const ISHA_ANGLE = 17.5;
const SUNSET_ANGLE = 0.8333;
const ASR_SHADOW_FACTOR = 1;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function sinDeg(d) {
  return Math.sin(d * DEG_TO_RAD);
}

function cosDeg(d) {
  return Math.cos(d * DEG_TO_RAD);
}

function tanDeg(d) {
  return Math.tan(d * DEG_TO_RAD);
}

function asinDeg(x) {
  return Math.asin(Math.max(-1, Math.min(1, x))) * RAD_TO_DEG;
}

function acosDeg(x) {
  return Math.acos(Math.max(-1, Math.min(1, x))) * RAD_TO_DEG;
}

function atanDeg(x) {
  return Math.atan(x) * RAD_TO_DEG;
}

function atan2Deg(y, x) {
  return Math.atan2(y, x) * RAD_TO_DEG;
}

function fixAngle(a) {
  return ((a % 360) + 360) % 360;
}

function fixHour(h) {
  return ((h % 24) + 24) % 24;
}

const cairoFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: MENOUFIA_COORDS.timeZone,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/**
 * Extracts wall-clock date/time components and UTC offset (in hours)
 * for the given instant in Africa/Cairo.
 */
export function getCairoDateParts(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  const parts = cairoFormatter.formatToParts(target);
  const map = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = Number(part.value);
    }
  }

  const year = map.year;
  const month = map.month;
  const day = map.day;
  const hour = map.hour % 24;
  const minute = map.minute;
  const second = map.second;

  const localAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const utcTruncatedMs = Math.floor(target.getTime() / 1000) * 1000;
  const offsetHours = Math.round((localAsUtcMs - utcTruncatedMs) / 60000) / 60;

  return { year, month, day, hour, minute, second, offsetHours };
}

function julianDay(year, month, day) {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return (
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    day +
    b -
    1524.5
  );
}

function sunPosition(jd) {
  const d = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * d);
  const q = fixAngle(280.459 + 0.98564736 * d);
  const l = fixAngle(q + 1.915 * sinDeg(g) + 0.02 * sinDeg(2 * g));
  const e = 23.439 - 0.00000036 * d;

  const ra = fixHour(atan2Deg(cosDeg(e) * sinDeg(l), cosDeg(l)) / 15);
  const eqt = q / 15 - ra;
  const decl = asinDeg(sinDeg(e) * sinDeg(l));
  return { decl, eqt };
}

function computeMidDay(jdDay, dayFraction, lng, offsetHours) {
  const { eqt } = sunPosition(jdDay + dayFraction - lng / 360);
  return fixHour(12 + offsetHours - lng / 15 - eqt);
}

function computeSunAngleTime(jdDay, dayFraction, lat, lng, offsetHours, altDeg, isMorning) {
  const { decl, eqt } = sunPosition(jdDay + dayFraction - lng / 360);
  const noon = fixHour(12 + offsetHours - lng / 15 - eqt);
  const cosHA =
    (sinDeg(altDeg) - sinDeg(lat) * sinDeg(decl)) /
    (cosDeg(lat) * cosDeg(decl));
  const haHours = acosDeg(cosHA) / 15;
  return isMorning ? noon - haHours : noon + haHours;
}

function computeAsrTime(jdDay, dayFraction, lat, lng, offsetHours) {
  const { decl } = sunPosition(jdDay + dayFraction - lng / 360);
  const altDeg = atanDeg(
    1 / (ASR_SHADOW_FACTOR + tanDeg(Math.abs(lat - decl))),
  );
  return computeSunAngleTime(jdDay, dayFraction, lat, lng, offsetHours, altDeg, false);
}

/**
 * Computes prayer times for Menoufia, Egypt (Shebin El Kom) in minutes from midnight
 * in Africa/Cairo local time using Egyptian General Authority of Survey angles.
 */
export function getMenoufiaPrayerTimes(date = new Date()) {
  const { year, month, day, offsetHours } = getCairoDateParts(date);
  const { lat, lng } = MENOUFIA_COORDS;
  const jd = julianDay(year, month, day);

  const fajrH = computeSunAngleTime(jd, 5 / 24, lat, lng, offsetHours, -FAJR_ANGLE, true);
  const dhuhrH = computeMidDay(jd, 12 / 24, lng, offsetHours);
  const asrH = computeAsrTime(jd, 15 / 24, lat, lng, offsetHours);
  const maghribH = computeSunAngleTime(jd, 18 / 24, lat, lng, offsetHours, -SUNSET_ANGLE, false);
  const ishaH = computeSunAngleTime(jd, 19.5 / 24, lat, lng, offsetHours, -ISHA_ANGLE, false);

  return {
    fajr: Math.round(fajrH * 60),
    dhuhr: Math.round(dhuhrH * 60),
    asr: Math.round(asrH * 60),
    maghrib: Math.round(maghribH * 60),
    isha: Math.round(ishaH * 60),
  };
}

/**
 * Returns the active prayer window for Menoufia, Egypt at the given instant:
 * - [fajr, dhuhr)   -> "fajr"
 * - [dhuhr, asr)    -> "dhuhr"
 * - [asr, maghrib)  -> "asr"
 * - [maghrib, isha) -> "maghrib"
 * - [isha, fajr)    -> "isha"
 */
export function getMenoufiaPrayerPeriod(date = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  const { hour, minute } = getCairoDateParts(target);
  const nowMinutes = hour * 60 + minute;
  const times = getMenoufiaPrayerTimes(target);

  if (nowMinutes >= times.fajr && nowMinutes < times.dhuhr) return "fajr";
  if (nowMinutes >= times.dhuhr && nowMinutes < times.asr) return "dhuhr";
  if (nowMinutes >= times.asr && nowMinutes < times.maghrib) return "asr";
  if (nowMinutes >= times.maghrib && nowMinutes < times.isha) return "maghrib";
  return "isha";
}

/**
 * Formats a page visit timestamp as a compact relative time label (Notion-style)
 * or short date when older than 7 days.
 */
export function formatRelativeVisitTime(visitedAt, lang = "ar", now = Date.now()) {
  const ts = typeof visitedAt === "number" ? visitedAt : new Date(visitedAt).getTime();
  if (!Number.isFinite(ts)) return "";

  const diffMs = Math.max(0, now - ts);
  const diffMinutes = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (lang === "en") {
    if (diffMinutes < 1) return "Just now";
    if (diffMinutes < 60) return `${diffMinutes}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays <= 7) return `${diffDays}d ago`;
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
    }).format(new Date(ts));
  }

  if (diffMinutes < 1) return "الآن";
  if (diffMinutes < 60) return `منذ ${diffMinutes} د`;
  if (diffHours < 24) return `منذ ${diffHours} س`;
  if (diffDays <= 7) return `منذ ${diffDays} ي`;
  return new Intl.DateTimeFormat("ar-EG", {
    month: "short",
    day: "numeric",
  }).format(new Date(ts));
}
