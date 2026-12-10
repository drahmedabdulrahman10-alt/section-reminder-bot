import { useCallback, useEffect, useState } from 'react';
import type { PendingMessageRow } from '@engine/approval';
import { isOpen, statusLabel } from '@engine/approval';
import { Badge, Button, Card, Empty, ErrorNote, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatArabicDate } from '../lib/dates';
import { supabase } from '../lib/supabase';

const RUN_LABEL: Record<PendingMessageRow['run_type'], string> = {
  evening: 'تذكير مسائي',
  morning: 'تذكير صباحي',
  manual: 'إرسال يدوي',
};

const TONE: Record<PendingMessageRow['status'], 'green' | 'amber' | 'rose' | 'neutral'> = {
  pending: 'amber',
  approved: 'green',
  rejected: 'neutral',
  sent: 'green',
  failed: 'rose',
};

const WORKFLOW_URL =
  'https://github.com/drahmedabdulrahman10-alt/section-reminder-bot/actions/workflows/reminder.yml';

export function Approvals() {
  const { session } = useAuth();
  const [rows, setRows] = useState<PendingMessageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const { data, error: loadError } = await supabase
      .from('pending_messages')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (loadError) setError(loadError.message);
    else setRows((data ?? []) as PendingMessageRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The approve click dispatches the send itself, so wait for the outcome and say
  // plainly whether the message reached the group or why it did not.
  const waitForOutcome = async (id: string): Promise<void> => {
    for (let attempt = 0; attempt < 24; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const { data, error: pollError } = await supabase
        .from('pending_messages')
        .select('status, send_error')
        .eq('id', id)
        .maybeSingle();
      if (pollError) continue;
      const row = data as { status?: string; send_error?: string | null } | null;
      if (row?.status === 'sent') {
        setNotice('اتبعتت للجروب ✅');
        await load();
        return;
      }
      if (row?.status === 'failed') {
        setError(`الإرسال فشل: ${row.send_error ?? 'خطأ غير معروف'}`);
        await load();
        return;
      }
    }
    setNotice(
      'الاعتماد اتسجل، لكن لسه مفيش نتيجة إرسال. دوس «تحديث» بعد شوية، أو «شغّل الإرسال دلوقتي».',
    );
    await load();
  };

  const decide = async (row: PendingMessageRow, action: 'approve' | 'reject'): Promise<void> => {
    if (action === 'approve') {
      const ok = window.confirm(
        'تأكيد الاعتماد؟ الرسالة دي هتتبعت للجروب في أول تشغيل بعد كده، ومش هيتسألك تاني.',
      );
      if (!ok) return;
    }
    setBusy(row.id);
    setError(null);
    setNotice(null);
    const status = action === 'approve' ? 'approved' : 'rejected';
    const { error: updateError } = await supabase
      .from('pending_messages')
      .update({
        status,
        decided_at: new Date().toISOString(),
        decided_by: session?.user.id ?? null,
      })
      .eq('id', row.id)
      .in('status', ['pending', 'approved']);
    if (updateError) {
      setError(updateError.message);
    } else {
      if (action === 'approve') {
        setNotice('اتسجلت موافقتك. جاري الإرسال للجروب…');
        await load();
        void waitForOutcome(row.id);
      } else {
        setNotice('اتسجل رفض الرسالة. مش هتتبعت.');
        await load();
      }
    }
    setBusy(null);
  };

  const open = rows.filter((row) => isOpen(row.status));
  const decided = rows.filter((row) => !isOpen(row.status));

  const renderRow = (row: PendingMessageRow, actionable: boolean) => (
    <li
      key={row.id}
      className="rounded-2xl border border-slate-200 p-3 dark:border-slate-800"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[row.status]}>{statusLabel(row.status)}</Badge>
          <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
            {RUN_LABEL[row.run_type]} — {formatArabicDate(row.target_date)}
          </span>
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400" dir="ltr">
          {new Date(row.created_at).toLocaleString('en-GB', { hour12: false })}
        </span>
      </div>

      <pre
        dir="rtl"
        className="mt-3 overflow-x-auto whitespace-pre-wrap break-words rounded-xl bg-[#f7f3ee] p-3 font-sans text-[15px] leading-8 text-slate-900 dark:bg-slate-900 dark:text-slate-100"
      >
        {row.message_text}
      </pre>

      {row.mentions.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" dir="ltr">
          {row.mentions.map((mention) => (
            <span
              key={mention}
              className="rounded-lg bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
            >
              @{mention.split('@')[0]}
            </span>
          ))}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
        <span>{row.message_text.length} حرف</span>
        <span>{row.mentions.length} منشن</span>
        <span>{row.parts.length} رسالة</span>
        {row.send_error && <span className="text-red-600">خطأ: {row.send_error}</span>}
      </div>

      {actionable && (
        <div className="mt-3 flex gap-2">
          <Button
            className="flex-1 px-4 py-3 text-base"
            onClick={() => void decide(row, 'approve')}
            disabled={busy === row.id || row.status === 'approved'}
          >
            {row.status === 'approved' ? '✅ معتمدة' : '✅ اعتماد'}
          </Button>
          <Button
            variant="ghost"
            className="flex-1 px-4 py-3 text-base"
            onClick={() => void decide(row, 'reject')}
            disabled={busy === row.id}
          >
            رفض
          </Button>
        </div>
      )}
    </li>
  );

  return (
    <div className="space-y-4">
      <Card
        title="الموافقات"
        subtitle="مفيش رسالة بتوصل الجروب غير لما تعتمدها من هنا بنفسك"
      >
        <p className="rounded-xl bg-amber-50 p-3 text-sm leading-7 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          البوت بيجهّز الرسالة ويوقف. أول ما تدوس «اعتماد» الرسالة بتتبعت للجروب فورًا، والصفحة دي
          بتقولك اتبعتت ولا فشلت وليه. الرفض بيلغيها خلاص.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="subtle" size="sm" onClick={() => void load()} disabled={loading}>
            🔄 تحديث
          </Button>
          <a
            href={WORKFLOW_URL}
            target="_blank"
            rel="noreferrer"
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300"
          >
            شغّل الإرسال دلوقتي ↗
          </a>
        </div>
        {notice && (
          <p className="mt-3 rounded-xl bg-brand-50 p-3 text-sm text-brand-800 dark:bg-brand-900/40 dark:text-brand-100">
            {notice}
          </p>
        )}
        {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
      </Card>

      <Card title="مستنية قرارك" subtitle="اعتمد أو ارفض كل رسالة لوحدها">
        {loading ? (
          <Spinner />
        ) : open.length === 0 ? (
          <Empty>
            مفيش رسائل مستنية. أول ما الـworkflow يجهّز رسالة (بعد ما تحمّل الجدول وتفتح تذكير
            المساء أو الصباح) هتظهر هنا ومش هتتبعت لوحدها.
          </Empty>
        ) : (
          <ul className="space-y-3">{open.map((row) => renderRow(row, true))}</ul>
        )}
      </Card>

      {decided.length > 0 && (
        <Card title="آخر القرارات" subtitle="للعلم فقط">
          <ul className="space-y-3">{decided.map((row) => renderRow(row, false))}</ul>
        </Card>
      )}
    </div>
  );
}
