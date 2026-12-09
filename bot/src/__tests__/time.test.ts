import { describe, expect, it } from 'vitest';
import {
  addDays,
  arabicMonth,
  arabicWeekday,
  cairoParts,
  cairoToday,
  daysBetween,
  formatArabicDate,
  isSendHourWindow,
  isWithinSendWindow,
  normalizeEgyptPhone,
  normalizeTime,
  timeToMinutes,
  weekdayIndex,
} from '../time.js';

describe('Africa/Cairo wall clock', () => {
  it('uses UTC+2 in winter', () => {
    const parts = cairoParts(new Date('2026-01-15T10:00:00Z'));
    expect(parts.date).toBe('2026-01-15');
    expect(parts.hour).toBe(12);
  });

  it('uses UTC+3 in summer (Egypt DST)', () => {
    const parts = cairoParts(new Date('2026-07-01T12:00:00Z'));
    expect(parts.date).toBe('2026-07-01');
    expect(parts.hour).toBe(15);
  });

  it('rolls over to the next Cairo date late in the UTC day', () => {
    expect(cairoToday(new Date('2026-07-01T21:30:00Z'))).toBe('2026-07-02');
    expect(cairoToday(new Date('2026-01-01T21:30:00Z'))).toBe('2026-01-01');
  });

  it('handles the DST change day without dropping or duplicating a date', () => {
    // 2026-04-22T22:00Z is exactly 2026-04-23T00:00 in Cairo (UTC+2).
    const counts = new Map<string, number>();
    for (let hour = 0; hour < 72; hour += 1) {
      const instant = new Date(Date.UTC(2026, 3, 22, 22, 0, 0) + hour * 3_600_000);
      const date = cairoParts(instant).date;
      counts.set(date, (counts.get(date) ?? 0) + 1);
    }
    expect(counts.get('2026-04-23')).toBe(24);
    expect(counts.get('2026-04-24')).toBe(23);
    expect(counts.get('2026-04-25')).toBe(24);
    expect(Array.from(counts.keys())).toEqual([
      '2026-04-23',
      '2026-04-24',
      '2026-04-25',
      '2026-04-26',
    ]);
  });

  it('adds days across a DST change', () => {
    expect(addDays('2026-04-23', 1)).toBe('2026-04-24');
    expect(addDays('2026-04-24', 1)).toBe('2026-04-25');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('computes weekdays and Arabic names', () => {
    expect(weekdayIndex('2026-12-09')).toBe(3); // Wednesday
    expect(weekdayIndex('2026-12-10')).toBe(4); // Thursday
    expect(arabicWeekday('2026-12-10')).toBe('الخميس');
    expect(arabicMonth('2026-12-10')).toBe('ديسمبر');
    expect(formatArabicDate('2026-12-10')).toBe('الخميس 10 ديسمبر');
  });

  it('counts whole days between Cairo dates', () => {
    expect(daysBetween('2026-12-10', '2026-12-24')).toBe(14);
    expect(daysBetween('2026-12-24', '2026-12-10')).toBe(-14);
    expect(daysBetween('2026-12-10', '2026-12-10')).toBe(0);
  });

  it('normalizes times coming back from Postgres', () => {
    expect(normalizeTime('08:00:00')).toBe('08:00');
    expect(normalizeTime('8:00')).toBe('08:00');
    expect(normalizeTime(null)).toBeNull();
    expect(timeToMinutes('08:30')).toBe(510);
    expect(timeToMinutes(null)).toBeNull();
  });

  it('keeps the send window tight but forgiving of a late cron fire', () => {
    expect(isWithinSendWindow(21, 21, 2)).toBe(true);
    expect(isWithinSendWindow(23, 21, 2)).toBe(true);
    expect(isWithinSendWindow(20, 21, 2)).toBe(false);
    expect(isWithinSendWindow(0, 21, 2)).toBe(false);
    expect(isWithinSendWindow(21, 21, 0)).toBe(true);
    expect(isWithinSendWindow(22, 21, 0)).toBe(false);
  });

  it('normalizes Egyptian phone numbers to WhatsApp format', () => {
    expect(normalizeEgyptPhone('01012345678')).toBe('201012345678');
    expect(normalizeEgyptPhone('+20 101 234 5678')).toBe('201012345678');
    expect(normalizeEgyptPhone('201012345678')).toBe('201012345678');
    expect(normalizeEgyptPhone('00201012345678')).toBe('201012345678');
    expect(normalizeEgyptPhone('1012345678')).toBe('201012345678');
    expect(normalizeEgyptPhone('')).toBeNull();
    expect(normalizeEgyptPhone(null)).toBeNull();
  });
});

describe('isSendHourWindow', () => {
  it('accepts the send hour itself and the catch-up after it', () => {
    expect(isSendHourWindow(14, 14, 2)).toBe(true);
    expect(isSendHourWindow(15, 14, 2)).toBe(true);
    expect(isSendHourWindow(16, 14, 2)).toBe(true);
  });

  it('rejects anything before the send hour or past the catch-up', () => {
    expect(isSendHourWindow(13, 14, 2)).toBe(false);
    expect(isSendHourWindow(17, 14, 2)).toBe(false);
    expect(isSendHourWindow(14, 14, 0)).toBe(true);
    expect(isSendHourWindow(15, 14, 0)).toBe(false);
  });

  it('wraps past midnight', () => {
    expect(isSendHourWindow(23, 23, 2)).toBe(true);
    expect(isSendHourWindow(0, 23, 2)).toBe(true);
    expect(isSendHourWindow(1, 23, 2)).toBe(true);
    expect(isSendHourWindow(2, 23, 2)).toBe(false);
    expect(isSendHourWindow(22, 23, 2)).toBe(false);
  });
});
