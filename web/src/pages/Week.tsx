import { useMemo, useState } from 'react';
import { expandTasksForDate } from '@engine/tasks';
import type { TaskRow } from '@engine/types';
import { TaskForm, type TaskValues } from '../components/TaskForm';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input } from '../components/ui';
import { useData } from '../lib/data';
import {
  WEEKDAYS_SHORT,
  addDays,
  cairoToday,
  formatArabicDate,
  isSameMonth,
  timeRangeLabel,
  monthGrid,
  monthLabel,
  parseDate,
} from '../lib/dates';
import { supabase } from '../lib/supabase';

export function Week() {
  const data = useData();
  const today = cairoToday();
  const [cursor, setCursor] = useState(() => parseDate(today));
  const [selected, setSelected] = useState(today);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [duplicateTo, setDuplicateTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const days = useMemo(() => monthGrid(cursor.year, cursor.month), [cursor]);
  const perDay = useMemo(() => {
    const map = new Map<string, TaskRow[]>();
    for (const day of days) {
      map.set(day, expandTasksForDate(data.tasks, day));
    }
    return map;
  }, [days, data.tasks]);

  const overrides = useMemo(
    () => new Map(data.dayOverrides.map((row) => [row.override_date, row])),
    [data.dayOverrides],
  );

  const selectedTasks = expandTasksForDate(data.tasks, selected);
  const selectedOverride = overrides.get(selected);

  const shiftMonth = (delta: number): void => {
    const next = new Date(Date.UTC(cursor.year, cursor.month - 1 + delta, 1));
    setCursor({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: 1 });
  };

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

  const saveTask = async (values: TaskValues): Promise<void> => {
    await run(async () => {
      const result = editing
        ? await supabase.from('tasks').update(values).eq('id', editing.id)
        : await supabase.from('tasks').insert(values);
      if (result.error) throw new Error(result.error.message);
      setShowForm(false);
      setEditing(null);
    });
  };

  const removeTask = async (task: TaskRow): Promise<void> => {
    if (!window.confirm(`أحذف "${task.title}"؟`)) return;
    await run(async () => {
      const result = await supabase.from('tasks').delete().eq('id', task.id);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const duplicate = async (task: TaskRow): Promise<void> => {
    if (!duplicateTo) return;
    await run(async () => {
      const result = await supabase.from('tasks').insert({
        task_date: duplicateTo,
        title: task.title,
        subject_key: task.subject_key,
        category: task.category,
        start_time: task.start_time,
        end_time: task.end_time,
        location: task.location,
        details: task.details,
        needs_case_prep: task.needs_case_prep,
        rotation_id: task.rotation_id,
        recurring_weekday: null,
        recurring_until: null,
      });
      if (result.error) throw new Error(result.error.message);
      setDuplicateTo('');
    });
  };

  const toggleCancel = async (): Promise<void> => {
    await run(async () => {
      if (selectedOverride?.is_cancelled) {
        const result = await supabase.from('day_overrides').delete().eq('override_date', selected);
        if (result.error) throw new Error(result.error.message);
        return;
      }
      const result = await supabase.from('day_overrides').upsert(
        {
          override_date: selected,
          is_cancelled: true,
          reason: null,
          send_cancellation_notice: false,
        },
        { onConflict: 'override_date' },
      );
      if (result.error) throw new Error(result.error.message);
    });
  };

  return (
    <div className="space-y-4">
      <Card
        title={monthLabel(cursor.year, cursor.month)}
        subtitle="اضغط على أي يوم تشوف جدوله وتعدّل عليه"
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => shiftMonth(-1)}>
              ← الشهر اللي فات
            </Button>
            <Button variant="ghost" size="sm" onClick={() => shiftMonth(1)}>
              الشهر اللي جاي →
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-slate-500 dark:text-slate-400">
          {WEEKDAYS_SHORT.map((label) => (
            <div key={label} className="py-1">
              {label}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {days.map((day) => {
            const tasks = perDay.get(day) ?? [];
            const inMonth = isSameMonth(day, cursor.year, cursor.month);
            const cancelled = overrides.get(day)?.is_cancelled;
            const isToday = day === today;
            const isSelected = day === selected;
            return (
              <button
                key={day}
                type="button"
                onClick={() => {
                  setSelected(day);
                  setShowForm(false);
                  setEditing(null);
                }}
                className={`min-h-16 rounded-xl border p-1 text-start transition ${
                  isSelected
                    ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/40'
                    : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800'
                } ${inMonth ? '' : 'opacity-40'}`}
              >
                <span className={`text-xs font-bold ${isToday ? 'text-brand-700 dark:text-brand-300' : ''}`}>
                  {parseDate(day).day}
                </span>
                {cancelled && <span className="block text-[10px] text-rose-600">إجازة</span>}
                {tasks.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-0.5">
                    {tasks.slice(0, 3).map((task) => (
                      <span
                        key={task.id}
                        className={`h-1.5 w-1.5 rounded-full ${
                          task.needs_case_prep ? 'bg-brand-500' : 'bg-slate-400'
                        }`}
                      />
                    ))}
                    {tasks.length > 3 && <span className="text-[9px] text-slate-500">+{tasks.length - 3}</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}

      <Card
        title={formatArabicDate(selected)}
        subtitle={selectedOverride?.is_cancelled ? 'اليوم ملغي' : `${selectedTasks.length} مهمة`}
        actions={
          <>
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setShowForm(true);
              }}
            >
              + مهمة
            </Button>
            <Button
              size="sm"
              variant={selectedOverride?.is_cancelled ? 'subtle' : 'danger'}
              onClick={() => void toggleCancel()}
              disabled={busy}
            >
              {selectedOverride?.is_cancelled ? 'رجّع اليوم' : 'إلغاء اليوم'}
            </Button>
          </>
        }
      >
        {showForm && (
          <div className="mb-3">
            <TaskForm
              key={editing?.id ?? `new-${selected}`}
              task={editing}
              date={selected}
              rotations={data.rotations}
              busy={busy}
              onSubmit={saveTask}
              onCancel={() => {
                setShowForm(false);
                setEditing(null);
              }}
            />
          </div>
        )}

        {selectedTasks.length === 0 ? (
          <Empty>مفيش مهام على اليوم ده.</Empty>
        ) : (
          <ul className="space-y-2">
            {selectedTasks.map((task) => (
              <li
                key={task.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{task.title}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {timeRangeLabel(task.start_time, task.end_time)}
                    {task.location ? ` • ${task.location}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {task.recurring_weekday !== null && <Badge tone="blue">أسبوعي</Badge>}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditing(task);
                      setShowForm(true);
                    }}
                  >
                    تعديل
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void removeTask(task)}>
                    حذف
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {selectedTasks.length > 0 && (
          <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <Field label="انسخ آخر مهمة لليوم">
              <Input type="date" value={duplicateTo} onChange={(event) => setDuplicateTo(event.target.value)} />
            </Field>
            <Button
              size="sm"
              variant="subtle"
              disabled={busy || !duplicateTo}
              onClick={() => void duplicate(selectedTasks[selectedTasks.length - 1] as TaskRow)}
            >
              نسخ
            </Button>
            <span className="pb-2 text-xs text-slate-500 dark:text-slate-400">
              بيتنسخ آخر مهمة في القائمة (بدون تكرار أسبوعي).
            </span>
          </div>
        )}
      </Card>

      <Card title="بكرة" subtitle="نظرة سريعة">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {formatArabicDate(addDays(today, 1))} — {expandTasksForDate(data.tasks, addDays(today, 1)).length} مهمة
        </p>
      </Card>
    </div>
  );
}
