import { useEffect, useState } from "react";
import { useI18n, type Locale } from "../../lib/i18n";

const TIME_OPTIONS: Intl.DateTimeFormatOptions = {
  hour: "numeric",
  minute: "2-digit",
};
const DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  weekday: "short",
  month: "short",
  day: "numeric",
};

/**
 * Stable, locale-independent placeholder rendered during SSR and the initial
 * client hydration pass so server and client markup always match (#35). A
 * non-breaking space preserves exact line-box height on both rows without
 * flashing fake digits.
 */
export const CLOCK_PLACEHOLDER = "\u00A0";

// Cached per locale: Intl.DateTimeFormat construction is expensive, and we
// only ever have a handful of active locales.
const timeFormatters = new Map<Locale, Intl.DateTimeFormat>();
const dateFormatters = new Map<Locale, Intl.DateTimeFormat>();

function getTimeFormatter(locale: Locale): Intl.DateTimeFormat {
  let fmt = timeFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, TIME_OPTIONS);
    timeFormatters.set(locale, fmt);
  }
  return fmt;
}

function getDateFormatter(locale: Locale): Intl.DateTimeFormat {
  let fmt = dateFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, DATE_OPTIONS);
    dateFormatters.set(locale, fmt);
  }
  return fmt;
}

// eslint-disable-next-line react-refresh/only-export-components -- pure clock helper exported for unit testing
export function formatClockTime(date: Date, locale: Locale): string {
  return getTimeFormatter(locale).format(date);
}

// eslint-disable-next-line react-refresh/only-export-components -- pure clock helper exported for unit testing
export function formatClockDate(date: Date, locale: Locale): string {
  return getDateFormatter(locale).format(date);
}

function isSameClockMinute(a: Date, b: Date): boolean {
  return (
    a.getMinutes() === b.getMinutes() &&
    a.getHours() === b.getHours() &&
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear()
  );
}

/**
 * Minute-change tick reducer: returns `prev` unchanged when `next` falls in
 * the same displayed minute so React skips the re-render between minute
 * boundaries, while preserving full seconds precision on the stored Date.
 */
// eslint-disable-next-line react-refresh/only-export-components -- pure clock helper exported for unit testing
export function resolveClockTick(prev: Date | null, next: Date): Date {
  if (prev !== null && isSameClockMinute(prev, next)) return prev;
  return next;
}

export function WiiClock() {
  const locale = useI18n((s) => s.locale);
  // Defer the live clock past hydration: SSR and the initial client render
  // both emit CLOCK_PLACEHOLDER, then mount populates the real time formatted
  // in the active i18n locale (#35).
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => {
      // Tick every second (cheap) but bail out unless the displayed minute
      // actually changed — returning the same Date lets React skip the
      // re-render entirely between minute boundaries.
      setNow((prev) => resolveClockTick(prev, new Date()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="wii-clock text-right leading-tight">
      <div className="text-lg sm:text-xl font-semibold tracking-wide">
        {now ? formatClockTime(now, locale) : CLOCK_PLACEHOLDER}
      </div>
      <div className="text-[0.7rem] sm:text-xs font-medium text-wii-muted">
        {now ? formatClockDate(now, locale) : CLOCK_PLACEHOLDER}
      </div>
    </div>
  );
}
