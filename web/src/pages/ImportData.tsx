import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorNote, Textarea } from '../components/ui';
import {
  parseExamsInput,
  parseMembersInput,
  parseScheduleInput,
  type ExamImportRow,
  type ImportError,
  type MemberImportRow,
  type ScheduleImportRow,
} from '../lib/csv';
import { useData } from '../lib/data';
import { supabase } from '../lib/supabase';

const SCHEDULE_SAMPLE = `date,category,title,subject_key,start_time,end_time,location,needs_case_prep,details
2027-07-18,clinical_round,الأطفال,pediatrics,08:00,12:00,قسم الأطفال,true,
2027-07-18,lecture,الأطفال,pediatrics,12:00,14:00,مدرج رقم 1 بالمستشفى الجامعي,false,`;

function ErrorList({ errors }: { errors: ImportError[] }) {
  if (errors.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1 rounded-xl border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
      {errors.slice(0, 12).map((item, index) => (
        <li key={`${item.row}-${index}`}>
          سطر {item.row}: {item.message}
        </li>
      ))}
      {errors.length > 12 && <li>... و{errors.length - 12} خطأ تاني</li>}
    </ul>
  );
}

async function readFileText(file: File | null): Promise<string> {
  if (!file) return '';
  return file.text();
}

export function ImportData() {
  const data = useData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [scheduleText, setScheduleText] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'append' | 'replace'>('append');
  const [scheduleRows, setScheduleRows] = useState<ScheduleImportRow[]>([]);
  const [scheduleErrors, setScheduleErrors] = useState<ImportError[]>([]);

  const [memberText, setMemberText] = useState('');
  const [memberRows, setMemberRows] = useState<MemberImportRow[]>([]);
  const [memberErrors, setMemberErrors] = useState<ImportError[]>([]);

  const [examText, setExamText] = useState('');
  const [examRows, setExamRows] = useState<ExamImportRow[]>([]);
  const [examErrors, setExamErrors] = useState<ImportError[]>([]);

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await action();
      await data.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const previewSchedule = (text: string): void => {
    const parsed = parseScheduleInput(text);
    setScheduleRows(parsed.rows);
    setScheduleErrors(parsed.errors);
  };

  const commitSchedule = async (): Promise<void> => {
    if (scheduleRows.length === 0) return;
    await run(async () => {
      if (scheduleMode === 'replace') {
        const dates = scheduleRows.map((row) => row.task_date).sort();
        const from = dates[0];
        const to = dates[dates.length - 1];
        const cleared = await supabase.from('tasks').delete().gte('task_date', from).lte('task_date', to);
        if (cleared.error) throw new Error(cleared.error.message);
      }
      for (let start = 0; start < scheduleRows.length; start += 400) {
        const chunk = scheduleRows.slice(start, start + 400);
        const result = await supabase.from('tasks').insert(chunk);
        if (result.error) throw new Error(result.error.message);
      }
      setMessage(`اتضاف ${scheduleRows.length} بند للجدول.`);
      setScheduleRows([]);
      setScheduleText('');
    });
  };

  const previewMembers = (text: string): void => {
    const parsed = parseMembersInput(text);
    setMemberRows(parsed.rows);
    setMemberErrors(parsed.errors);
  };

  const commitMembers = async (): Promise<void> => {
    if (memberRows.length === 0) return;
    await run(async () => {
      const base = data.members.reduce((max, member) => Math.max(max, member.list_order), 0);
      const payload = memberRows.map((row, index) => ({
        name: row.name,
        phone: row.phone,
        list_order: base + index + 1,
      }));
      const result = await supabase.from('members').insert(payload);
      if (result.error) throw new Error(result.error.message);
      setMessage(`اتضاف ${payload.length} طالب. راجع صفحة الطلاب واضغط "مزامنة جداول الدور".`);
      setMemberRows([]);
      setMemberText('');
    });
  };

  const previewExams = (text: string): void => {
    const parsed = parseExamsInput(text);
    setExamRows(parsed.rows);
    setExamErrors(parsed.errors);
  };

  const commitExams = async (): Promise<void> => {
    if (examRows.length === 0) return;
    await run(async () => {
      const base = data.exams.length;
      const payload = examRows.map((row, index) => ({
        title: row.title,
        exam_date: row.exam_date,
        show_in_reminder: row.show_in_reminder,
        sort_order: base + index,
      }));
      const result = await supabase.from('exams').insert(payload);
      if (result.error) throw new Error(result.error.message);
      setMessage(`اتضاف ${payload.length} امتحان.`);
      setExamRows([]);
      setExamText('');
    });
  };

  return (
    <div className="space-y-4">
      {error && <ErrorNote>{error}</ErrorNote>}
      {message && (
        <p className="rounded-xl bg-brand-50 p-3 text-sm text-brand-800 dark:bg-brand-900/40 dark:text-brand-100">
          {message}
        </p>
      )}

      <Card title="1) جدول السنة" subtitle="schedule.json أو schedule.csv — راجع قبل الحفظ">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-slate-600 dark:text-slate-300">
            ارفع ملف:
            <input
              type="file"
              accept=".json,.csv,text/csv,application/json"
              className="ms-2 align-middle text-xs"
              onChange={async (event) => {
                const text = await readFileText(event.target.files?.[0] ?? null);
                setScheduleText(text);
                previewSchedule(text);
              }}
            />
          </label>
          <Button size="sm" variant="subtle" onClick={() => setScheduleText(SCHEDULE_SAMPLE)}>
            حط مثال
          </Button>
        </div>
        <Textarea
          className="mt-2"
          rows={6}
          dir="ltr"
          value={scheduleText}
          onChange={(event) => setScheduleText(event.target.value)}
          placeholder="الصق JSON أو CSV هنا"
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={() => previewSchedule(scheduleText)} disabled={!scheduleText.trim()}>
            معاينة
          </Button>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="radio"
              checked={scheduleMode === 'append'}
              onChange={() => setScheduleMode('append')}
              className="accent-brand-600"
            />
            إضافة فقط
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="radio"
              checked={scheduleMode === 'replace'}
              onChange={() => setScheduleMode('replace')}
              className="accent-brand-600"
            />
            استبدال الجدول في نفس نطاق التواريخ
          </label>
          <Button
            size="sm"
            onClick={() => void commitSchedule()}
            disabled={busy || scheduleRows.length === 0}
          >
            حفظ {scheduleRows.length > 0 ? `(${scheduleRows.length})` : ''}
          </Button>
        </div>
        <ErrorList errors={scheduleErrors} />
        {scheduleRows.length > 0 && (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="p-1 text-start">التاريخ</th>
                  <th className="p-1 text-start">النوع</th>
                  <th className="p-1 text-start">العنوان</th>
                  <th className="p-1 text-start">من - إلى</th>
                  <th className="p-1 text-start">تحضير</th>
                </tr>
              </thead>
              <tbody>
                {scheduleRows.slice(0, 8).map((row, index) => (
                  <tr key={`${row.task_date}-${index}`} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="p-1">{row.task_date}</td>
                    <td className="p-1">{row.category}</td>
                    <td className="p-1">{row.title}</td>
                    <td className="p-1">
                      {row.start_time ?? '—'} - {row.end_time ?? '—'}
                    </td>
                    <td className="p-1">{row.needs_case_prep ? '✅' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {scheduleRows.length > 8 && (
              <p className="mt-1 text-xs text-slate-500">... و{scheduleRows.length - 8} صف</p>
            )}
          </div>
        )}
      </Card>

      <Card title="2) الطلاب" subtitle="members.csv أو لصق أسطر: الاسم, الرقم">
        <label className="text-xs text-slate-600 dark:text-slate-300">
          ارفع ملف:
          <input
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            className="ms-2 align-middle text-xs"
            onChange={async (event) => {
              const text = await readFileText(event.target.files?.[0] ?? null);
              setMemberText(text);
              previewMembers(text);
            }}
          />
        </label>
        <Textarea
          className="mt-2"
          rows={6}
          value={memberText}
          onChange={(event) => setMemberText(event.target.value)}
          placeholder={'أحمد محمد, 01012345678\nمحمود علي'}
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => previewMembers(memberText)} disabled={!memberText.trim()}>
            معاينة
          </Button>
          <Button size="sm" onClick={() => void commitMembers()} disabled={busy || memberRows.length === 0}>
            حفظ {memberRows.length > 0 ? `(${memberRows.length})` : ''}
          </Button>
          <Badge tone="blue">الترتيب هنا هو ترتيب الدور</Badge>
        </div>
        <ErrorList errors={memberErrors} />
        {memberRows.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
            {memberRows.slice(0, 8).map((row, index) => (
              <li key={`${row.name}-${index}`}>
                {index + 1}. {row.name} {row.phone ? `— ${row.phone}` : '(بدون رقم)'}
              </li>
            ))}
            {memberRows.length > 8 && <li>... و{memberRows.length - 8} طالب</li>}
          </ul>
        )}
      </Card>

      <Card title="3) الامتحانات" subtitle="exams.json أو exams.csv">
        <label className="text-xs text-slate-600 dark:text-slate-300">
          ارفع ملف:
          <input
            type="file"
            accept=".json,.csv,application/json,text/csv"
            className="ms-2 align-middle text-xs"
            onChange={async (event) => {
              const text = await readFileText(event.target.files?.[0] ?? null);
              setExamText(text);
              previewExams(text);
            }}
          />
        </label>
        <Textarea
          className="mt-2"
          rows={5}
          dir="ltr"
          value={examText}
          onChange={(event) => setExamText(event.target.value)}
          placeholder='[{"title":"امتحان الميد تيرم","exam_date":"2027-03-15","show_in_reminder":true}]'
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => previewExams(examText)} disabled={!examText.trim()}>
            معاينة
          </Button>
          <Button size="sm" onClick={() => void commitExams()} disabled={busy || examRows.length === 0}>
            حفظ {examRows.length > 0 ? `(${examRows.length})` : ''}
          </Button>
        </div>
        <ErrorList errors={examErrors} />
        {examRows.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
            {examRows.map((row, index) => (
              <li key={`${row.title}-${index}`}>
                {row.title} — {row.exam_date} {row.show_in_reminder ? '' : '(مخفي)'}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="بعد الاستيراد" subtitle="3 خطوات">
        <ol className="list-decimal space-y-1 pe-5 text-sm text-slate-600 dark:text-slate-300">
          <li>روح صفحة الطلاب واضغط "مزامنة جداول الدور".</li>
          <li>روح صفحة الدور وظبط عدد الطلاب لكل مرة (افتراضي 2).</li>
          <li>ارجع لصفحة "بكرة" وشوف المعاينة قبل أي إرسال.</li>
        </ol>
        {data.tasks.length === 0 && <Empty>لسه مفيش جدول محفوظ.</Empty>}
      </Card>
    </div>
  );
}
