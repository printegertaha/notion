import test from "node:test";
import assert from "node:assert/strict";
import {
  MENOUFIA_COORDS,
  formatRelativeVisitTime,
  getMenoufiaPrayerPeriod,
  getMenoufiaPrayerTimes,
} from "../lib/time/menoufiaPrayerTimes.js";
import { DICTIONARIES } from "../lib/i18n/dictionaries.js";

test("Menoufia prayer times follow chronological order and realistic winter/summer ranges", () => {
  assert.equal(MENOUFIA_COORDS.timeZone, "Africa/Cairo");

  // Winter (Dec 4, UTC+2)
  const winterDate = new Date("2026-12-04T12:00:00+02:00");
  const winter = getMenoufiaPrayerTimes(winterDate);
  assert.ok(winter.fajr < winter.dhuhr);
  assert.ok(winter.dhuhr < winter.asr);
  assert.ok(winter.asr < winter.maghrib);
  assert.ok(winter.maghrib < winter.isha);

  // Dec Dhuhr ~11:40–11:55 (700–715 min), Maghrib ~16:45–17:05 (1005–1025 min)
  assert.ok(winter.dhuhr >= 700 && winter.dhuhr <= 715, `Dec dhuhr=${winter.dhuhr}`);
  assert.ok(winter.maghrib >= 1005 && winter.maghrib <= 1025, `Dec maghrib=${winter.maghrib}`);

  // Summer DST (July 4, UTC+3)
  const summerDate = new Date("2026-07-04T12:00:00+03:00");
  const summer = getMenoufiaPrayerTimes(summerDate);
  assert.ok(summer.fajr < summer.dhuhr);
  assert.ok(summer.dhuhr < summer.asr);
  assert.ok(summer.asr < summer.maghrib);
  assert.ok(summer.maghrib < summer.isha);

  // July Dhuhr ~12:50–13:10 (770–790 min), Maghrib ~19:50–20:10 (1190–1210 min)
  assert.ok(summer.dhuhr >= 770 && summer.dhuhr <= 790, `July dhuhr=${summer.dhuhr}`);
  assert.ok(summer.maghrib >= 1190 && summer.maghrib <= 1210, `July maghrib=${summer.maghrib}`);
});

test("getMenoufiaPrayerPeriod maps all 5 prayer windows to the exact Arabic greetings", () => {
  const greetings = DICTIONARIES.ar.home.greetings;

  assert.equal(greetings.fajr, "صباح الخير");
  assert.equal(greetings.dhuhr, "ظهرية سعيدة عليك");
  assert.equal(greetings.asr, "عصرية سعيدة عليك");
  assert.equal(greetings.maghrib, "مغربية سعيدة عليك");
  assert.equal(greetings.isha, "مساء الخير");

  const cases = [
    ["2026-12-04T02:00:00+02:00", "isha"],
    ["2026-12-04T08:00:00+02:00", "fajr"],
    ["2026-12-04T13:00:00+02:00", "dhuhr"],
    ["2026-12-04T15:30:00+02:00", "asr"],
    ["2026-12-04T17:30:00+02:00", "maghrib"],
    ["2026-12-04T20:00:00+02:00", "isha"],
  ];

  for (const [iso, expectedPeriod] of cases) {
    assert.equal(getMenoufiaPrayerPeriod(new Date(iso)), expectedPeriod, iso);
  }
});

test("formatRelativeVisitTime produces compact localized labels", () => {
  const now = new Date("2026-12-04T15:00:00+02:00").getTime();

  assert.equal(formatRelativeVisitTime(now - 10_000, "ar", now), "الآن");
  assert.equal(formatRelativeVisitTime(now - 15 * 60_000, "ar", now), "منذ 15 د");
  assert.equal(formatRelativeVisitTime(now - 9 * 3600_000, "ar", now), "منذ 9 س");
  assert.equal(formatRelativeVisitTime(now - 2 * 86400_000, "ar", now), "منذ 2 ي");

  assert.equal(formatRelativeVisitTime(now - 10_000, "en", now), "Just now");
  assert.equal(formatRelativeVisitTime(now - 15 * 60_000, "en", now), "15m ago");
  assert.equal(formatRelativeVisitTime(now - 9 * 3600_000, "en", now), "9h ago");
  assert.equal(formatRelativeVisitTime(now - 2 * 86400_000, "en", now), "2d ago");
  assert.equal(formatRelativeVisitTime(now - 14 * 86400_000, "en", now), "Nov 20");
});
