import { describe, expect, it } from 'vitest';
import {
  APPROVAL_STATUSES,
  canDeliver,
  isOpen,
  isSendable,
  nextStatus,
  statusLabel,
} from '../approval.js';

describe('approval gate', () => {
  it('only approves a pending row', () => {
    expect(nextStatus('pending', 'approve')).toBe('approved');
    expect(nextStatus('pending', 'reject')).toBe('rejected');
  });

  it('never re-decides a row that already moved on', () => {
    for (const status of ['approved', 'rejected', 'sent', 'failed'] as const) {
      expect(nextStatus(status, 'approve')).toBeNull();
      expect(nextStatus(status, 'reject')).toBeNull();
    }
  });

  it('delivers only approved rows', () => {
    expect(APPROVAL_STATUSES.filter(isSendable)).toEqual(['approved']);
    expect(APPROVAL_STATUSES.filter(canDeliver)).toEqual(['approved']);
  });

  it('treats pending and approved as still open for the dashboard', () => {
    expect(APPROVAL_STATUSES.filter(isOpen)).toEqual(['pending', 'approved']);
  });

  it('labels every status in Arabic', () => {
    for (const status of APPROVAL_STATUSES) {
      expect(statusLabel(status).length).toBeGreaterThan(2);
    }
  });
});
