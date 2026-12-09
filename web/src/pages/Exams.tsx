import { useState } from 'react';
import type { ExamRow } from '@engine/types';
import { countdownLabel } from '@engine/countdown';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input } from '../components/ui';
import { useData } from '../lib/data';
import { cairoToday, formatArabicDate } from '../lib/dates';
import { supabase } from '../lib/supabase';

export function Exams() {
  const data = useData();
  const today = cairoToday();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await data.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const add = async (): Promise<void> => {
    if (!title.trim() || !date) return;
    await run(async () => {
      const result = await supabase.from('exams').insert({
        title: title.trim(),
        exam_date: date,
        show_in_reminder: true,
        sort_order: data.exams.length,
      });
      if (result.error) throw new Error(result.error.message);
      setTitle('');
      setDate('');
    });
  };

  const toggle = async (exam: ExamRow): Promise<void> => {
    await run(async () => {
      const result = await supabase
        .from('exams')
        .update({ show_in_reminder: !exam.show_in_reminder })
        .eq('id', exam.id);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const updateDate = async (exam: ExamRow, next: string): Promise<void> => {
    if (!next) return;
    await run(async () => {
      const result = await supabase.from('exams').update({ exam_date: next }).eq('id', exam.id);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const remove = async (exam: ExamRow): Promise<void> => {
    if (!window.confirm(`أحذف "${exam.title}"؟`)) return;
    await run(async () => {
      const result = await supabase.from('exams').delete().eq('id', exam.id);
      if (result.error) throw new Error(result.error.message);
    });
  };

  return (
    <div className="space-y-4">
      <Card title="إضافة امتحان" subtitle="الميد تيرم، الفاينل، OSCE...">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="الاسم">
            <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="امتحان الميد تيرم" />
          </Field>
          <Field label="التاريخ">
            <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Button onClick={() => void add()} disabled={busy || !title.trim() || !date}>
            إضافة
          </Button>
        </div>
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}

      <Card title="الامتحانات" subtitle="العد التنازلي بيظهر في كل رسالة">
        {data.exams.length === 0 ? (
          <Empty>مفيش امتحانات متسجلة.</Empty>
        ) : (
          <ul className="space-y-2">
            {data.exams.map((exam) => {
              const label = countdownLabel(exam.exam_date, today);
              return (
                <li
                  key={exam.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{exam.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{formatArabicDate(exam.exam_date)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={label ? 'green' : 'neutral'}>{label ?? 'فات'}</Badge>
                    <Input
                      type="date"
                      className="max-w-40"
                      value={exam.exam_date}
                      onChange={(event) => void updateDate(exam, event.target.value)}
                    />
                    <Button size="sm" variant="ghost" onClick={() => void toggle(exam)} disabled={busy}>
                      {exam.show_in_reminder ? 'بيظهر' : 'مخفي'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void remove(exam)} disabled={busy}>
                      حذف
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
