/**
 * The approval gate. The scheduled job never sends on its own: it composes the
 * message and stores it as a pending row. A human approves that exact row, and
 * only an approved row is ever delivered to the group.
 */

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'sent' | 'failed';

export const APPROVAL_STATUSES: ApprovalStatus[] = [
  'pending',
  'approved',
  'rejected',
  'sent',
  'failed',
];

export interface PendingMessageRow {
  id: string;
  created_at: string;
  updated_at: string;
  target_date: string;
  run_type: 'evening' | 'morning' | 'manual';
  message_text: string;
  parts: string[];
  mentions: string[];
  commit_payload: unknown[];
  status: ApprovalStatus;
  decided_at: string | null;
  decided_by: string | null;
  sent_at: string | null;
  send_error: string | null;
}

/** Only an approved row may be delivered. Everything else is inert. */
export function isSendable(status: ApprovalStatus): boolean {
  return status === 'approved';
}

/** Approving or rejecting is only possible while the row is still pending. */
export function nextStatus(
  current: ApprovalStatus,
  action: 'approve' | 'reject',
): ApprovalStatus | null {
  if (current !== 'pending') return null;
  return action === 'approve' ? 'approved' : 'rejected';
}

/** Rows the dashboard shows as waiting for a decision. */
export function isOpen(status: ApprovalStatus): boolean {
  return status === 'pending' || status === 'approved';
}

export function statusLabel(status: ApprovalStatus): string {
  switch (status) {
    case 'pending':
      return 'مستنية موافقتك';
    case 'approved':
      return 'معتمدة — هتتبعت';
    case 'rejected':
      return 'مرفوضة';
    case 'sent':
      return 'اتبعتت';
    case 'failed':
      return 'فشل الإرسال';
  }
}

/** A message can only be delivered while it is still open for sending. */
export function canDeliver(status: ApprovalStatus): boolean {
  return status === 'approved';
}
