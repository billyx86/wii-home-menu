import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCALES, useI18n } from "../../lib/i18n";
import {
  CLOCK_PLACEHOLDER,
  WiiClock,
  formatClockDate,
  formatClockTime,
  resolveClockTick,
} from "./Clock";

/**
 * Unit coverage for WiiClock (#35): locale-aware time/date formatting,
 * minute-boundary tick bailout, and hydration-stable first render across
 * locales and timestamps.
 */
describe("formatClockTime", () => {
  it("formats time in the explicit en locale (12-hour with AM/PM)", () => {
    const afternoon = new Date(2026, 3, 15, 14, 5, 30);
    const morning = new Date(2026, 3, 15, 9, 7, 0);

    const expectedAfternoon = new Intl.DateTimeFormat("en", {
      hour: "numeric",
      minute: "2-digit",
    }).format(afternoon);
    const expectedMorning = new Intl.DateTimeFormat("en", {
      hour: "numeric",
      minute: "2-digit",
    }).format(morning);

    expect(formatClockTime(afternoon, "en")).toBe(expectedAfternoon);
    expect(formatClockTime(afternoon, "en")).toMatch(/2:05\s*PM/i);
    expect(formatClockTime(morning, "en")).toBe(expectedMorning);
    expect(formatClockTime(morning, "en")).toMatch(/9:07\s*AM/i);
  });

  it("formats time in the explicit de locale (24-hour without AM/PM)", () => {
    const afternoon = new Date(2026, 3, 15, 14, 5, 30);
    const morning = new Date(2026, 3, 15, 9, 7, 0);

    const expectedAfternoon = new Intl.DateTimeFormat("de", {
      hour: "numeric",
      minute: "2-digit",
    }).format(afternoon);
    const expectedMorning = new Intl.DateTimeFormat("de", {
      hour: "numeric",
      minute: "2-digit",
    }).format(morning);

    expect(formatClockTime(afternoon, "de")).toBe(expectedAfternoon);
    expect(formatClockTime(afternoon, "de")).toBe("14:05");
    expect(formatClockTime(morning, "de")).toBe(expectedMorning);
    expect(formatClockTime(morning, "de")).not.toMatch(/AM|PM/i);
  });

  it("produces distinct output across locales for the same Date", () => {
    const sample = new Date(2026, 3, 15, 14, 53, 12);
    expect(formatClockTime(sample, "en")).not.toBe(formatClockTime(sample, "de"));
  });

  it("handles every registered i18n locale", () => {
    const sample = new Date(2026, 3, 15, 14, 5, 0);
    for (const locale of LOCALES) {
      expect(formatClockTime(sample, locale).length).toBeGreaterThan(0);
    }
  });
});

describe("formatClockDate", () => {
  it("formats weekday, short month, and day in the explicit en locale", () => {
    const sample = new Date(2026, 3, 15, 14, 5, 30);
    const expected = new Intl.DateTimeFormat("en", {
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(sample);

    expect(formatClockDate(sample, "en")).toBe(expected);
  });

  it("formats weekday, short month, and day in the explicit de locale", () => {
    const sample = new Date(2026, 3, 15, 14, 5, 30);
    const expected = new Intl.DateTimeFormat("de", {
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(sample);

    expect(formatClockDate(sample, "de")).toBe(expected);
  });

  it("produces distinct date strings across locales for the same Date", () => {
    const sample = new Date(2026, 3, 15, 14, 5, 30);
    expect(formatClockDate(sample, "en")).not.toBe(formatClockDate(sample, "de"));
  });
});

describe("resolveClockTick", () => {
  it("populates immediately when prev is null (initial post-hydration mount)", () => {
    const next = new Date(2026, 3, 15, 14, 5, 30);
    expect(resolveClockTick(null, next)).toBe(next);
  });

  it("returns the exact prev reference when the minute has not changed", () => {
    const startOfMinute = new Date(2026, 3, 15, 14, 5, 0, 0);
    const endOfMinute = new Date(2026, 3, 15, 14, 5, 59, 999);

    expect(resolveClockTick(startOfMinute, endOfMinute)).toBe(startOfMinute);
  });

  it("returns next when crossing a minute boundary (preserving seconds precision)", () => {
    const before = new Date(2026, 3, 15, 14, 5, 59, 999);
    const after = new Date(2026, 3, 15, 14, 6, 0, 0);

    expect(resolveClockTick(before, after)).toBe(after);
  });

  it("returns next when minute number matches but hour or day changed (e.g. after sleep)", () => {
    const prev = new Date(2026, 3, 15, 14, 5, 10);
    const nextHour = new Date(2026, 3, 15, 15, 5, 10);
    const nextDay = new Date(2026, 3, 16, 14, 5, 10);

    expect(resolveClockTick(prev, nextHour)).toBe(nextHour);
    expect(resolveClockTick(prev, nextDay)).toBe(nextDay);
  });
});

describe("WiiClock SSR / first-render hydration stability", () => {
  beforeEach(() => {
    useI18n.getState().setLocale("en");
  });

  afterEach(() => {
    vi.useRealTimers();
    useI18n.getState().setLocale("en");
  });

  it("renders identical locale-independent markup across locales and timestamps", () => {
    vi.useFakeTimers();

    vi.setSystemTime(new Date(2026, 3, 15, 2, 53, 10));
    useI18n.getState().setLocale("en");
    const htmlEnMorning = renderToString(createElement(WiiClock));

    vi.setSystemTime(new Date(2026, 9, 28, 18, 42, 55));
    useI18n.getState().setLocale("de");
    const htmlDeEvening = renderToString(createElement(WiiClock));

    expect(htmlEnMorning).toBe(htmlDeEvening);
    expect(htmlEnMorning).toContain(CLOCK_PLACEHOLDER);
    expect(htmlEnMorning).not.toMatch(/AM|PM|2:53|18:42/);
  });

  it("preserves the expected WiiClock layout classNames", () => {
    const html = renderToString(createElement(WiiClock));

    expect(html).toContain('class="wii-clock text-right leading-tight"');
    expect(html).toContain('class="text-lg sm:text-xl font-semibold tracking-wide"');
    expect(html).toContain('class="text-[0.7rem] sm:text-xs font-medium text-wii-muted"');
  });
});
