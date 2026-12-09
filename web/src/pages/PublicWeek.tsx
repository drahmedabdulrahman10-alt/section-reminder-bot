import { useEffect, useState } from 'react';
import { Spinner } from '../components/ui';
import { formatArabicDate, timeRangeLabel } from '../lib/dates';
import { supabase } from '../lib/supabase';

interface PublicTask {
  id: string;
  task_date: string;
  title: string;
  category: string;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  details: string | null;
  case_prep_students: { name: string }[] | null;
  is_cancelled: boolean;
  cancel_reason: string | null;
}

interface PublicExam {
  id: string;
  title: string;
  exam_date: string;
  days_left: number;
}

const CATEGORY_LABEL: Record<string, string> = {
  clinical_round: 'عملي',
  practical: 'سكشن',
  lecture: 'محاضرة',
  assignment: 'واجب',
  exam: 'امتحان',
  bring_item: 'مطلوب',
  other: 'تنبيه',
};

export function PublicWeek() {
  const [tasks, setTasks] = useState<PublicTask[]>([]);
  const [exams, setExams] = useState<PublicExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const [tasksResult, examsResult] = await Promise.all([
        supabase.from('public_week_schedule').select('*').order('task_date').order('start_time'),
        supabase.from('public_upcoming_exams').select('*').order('days_left'),
      ]);
      if (!active) return;
      if (tasksResult.error) setError(tasksResult.error.message);
      else if (examsResult.error) setError(examsResult.error.message);
      setTasks((tasksResult.data ?? []) as PublicTask[]);
      setExams((examsResult.data ?? []) as PublicExam[]);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const days = Array.from(new Set(tasks.map((task) => task.task_date))).sort();

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <header className="text-center">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">جدول الأسبوع</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          صفحة للقراءة فقط — من غير أرقام تليفونات
        </p>
      </header>

      {loading && <Spinner label="بنحمّل الجدول..." />}
      {error && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
          {error}
        </p>
      )}

      {!loading && days.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          الصفحة مقفولة أو مفيش جدول قريب.
        </p>
      )}

      {exams.length > 0 && (
        <section className="card">
          <h2 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">⏳ الامتحانات</h2>
          <ul className="space-y-1 text-sm text-slate-700 dark:text-slate-200">
            {exams.map((exam) => (
              <li key={exam.id}>
                {exam.title} — باقي{' '}
                <span className="font-bold">
                  {exam.days_left === 0 ? 'النهاردة!' : exam.days_left === 1 ? 'بكرة!' : `${exam.days_left} يوم`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {days.map((day) => {
        const dayTasks = tasks.filter((task) => task.task_date === day);
        const cancelled = dayTasks.some((task) => task.is_cancelled);
        return (
          <section key={day} className="card">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
              {formatArabicDate(day)}
              {cancelled && <span className="text-xs font-normal text-rose-600">(إجازة)</span>}
            </h2>
            <ul className="space-y-2">
              {dayTasks.map((task) => (
                <li key={task.id} className="rounded-xl border border-slate-200 p-2 dark:border-slate-800">
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {task.title}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      ({CATEGORY_LABEL[task.category] ?? task.category})
                    </span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {timeRangeLabel(task.start_time, task.end_time)}
                    {task.location ? ` • ${task.location}` : ''}
                  </p>
                  {(task.case_prep_students ?? []).length > 0 && (
                    <p className="mt-1 text-xs text-brand-700 dark:text-brand-300">
                      تحضير حالة: {(task.case_prep_students ?? []).map((student) => student.name).join(' + ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
