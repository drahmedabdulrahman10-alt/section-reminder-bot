import { describe, expect, it } from 'vitest';
import { formatTimeRange, splitMessage } from '../format.js';

describe('formatting helpers', () => {
  it('formats time ranges', () => {
    expect(formatTimeRange('08:00', '10:00')).toBe('8:00 – 10:00 ص');
    expect(formatTimeRange('10:00', '12:00')).toBe('10:00 ص – 12:00 م');
    expect(formatTimeRange('12:00', '14:00')).toBe('12:00 – 2:00 م');
    expect(formatTimeRange('11:00', '13:00')).toBe('11:00 ص – 1:00 م');
    expect(formatTimeRange(null, null)).toBe('');
  });

  it('splits long messages on line boundaries', () => {
    const line = 'سطر طويل شوية عشان نختبر التقسيم '.repeat(3);
    const text = Array.from({ length: 60 }, () => line).join('\n');
    const parts = splitMessage(text, 3000);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(3000);
    }
    expect(parts.join('\n').replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''));
  });

  it('leaves a short message in one piece', () => {
    expect(splitMessage('مرحبا', 3000)).toEqual(['مرحبا']);
  });
});
