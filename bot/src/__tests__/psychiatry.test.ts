import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MedicineRotationTable, MedicineWeekGroup } from '../types.js';

const group = (week: MedicineRotationTable['weeks'][number]): MedicineWeekGroup =>
  week.psychiatry as MedicineWeekGroup;

const sheet = JSON.parse(
  readFileSync(new URL('../../data/psychiatry_rotation.json', import.meta.url), 'utf8'),
) as MedicineRotationTable;

describe('the psychiatry sheet', () => {
  it('holds the eight fixed Tuesdays of the single pass', () => {
    expect(sheet.weeks.map((week) => week.discussion_date)).toEqual([
      '2026-12-29',
      '2027-01-05',
      '2027-01-19',
      '2027-02-09',
      '2027-02-23',
      '2027-03-02',
      '2027-04-13',
      '2027-04-20',
    ]);
  });

  it('gives every student exactly one session, with no wrap', () => {
    const positions = sheet.weeks.flatMap((week) => group(week).positions);
    expect(positions).toEqual(Array.from({ length: 57 }, (_, index) => index + 1));
    expect(new Set(positions).size).toBe(57);
  });

  it('takes seven students each week and the last eight', () => {
    const sizes = sheet.weeks.map((week) => group(week).names.length);
    expect(sizes).toEqual([7, 7, 7, 7, 7, 7, 7, 8]);
    expect(group(sheet.weeks[7]).positions).toEqual([50, 51, 52, 53, 54, 55, 56, 57]);
  });

  it('names a student in the sheet that the roster can resolve', () => {
    for (const week of sheet.weeks) {
      for (const name of group(week).names) expect(name.trim().length).toBeGreaterThan(3);
    }
  });
});
