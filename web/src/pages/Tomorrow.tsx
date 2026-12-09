import { useMemo, useState } from 'react';
import { replacementFor } from '@engine/rotation';
import type { PlannedAssignment, TaskRow } from '@engine/types';
import { MessagePreview } from '../components/MessagePreview';
import { TaskForm, type TaskValues } from '../components/TaskForm';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Select, Textarea } from '../components/ui';
import { useData } from '../lib/data';
import { addDays, cairoToday, formatArabicDate, timeRangeLabel } from '../lib/dates';
import { buildDayMessage, datasetOf } from '../lib/message';
import { supabase } from '../lib/supabase';

const CLINICAL = ['clinical_round', 'practical'];

export function Tomorrow() {
  const data = useData();
  const tomorrow = addDays(cairoToday(), 1);
  const [date, setDate] = useState(tomorrow);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState(false);

  const message = useMemo(() => buildDayMessage(data, date), [data, date]);
  const isCancelled = message.plan.cancelled;

  const clinical = message.tasks.filter((task) => CLINICAL.includes(task.category));
  const lectures = message.tasks.filter((task) => task.category === 'lecture');
  const extras = message.tasks.filter(
    (task) => !CLINICAL.includes(task.category) && task.category !== 'lecture',
  );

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

  const cancelDay = async (): Promise<void> => {
    await run(async () => {
      const result = await supabase.from('day_overrides').upsert(
        {
          override_date: date,
          is_cancelled: true,
          reason: reason.trim() || null,
          send_cancellation_notice: notice,
        },
        { onConflict: 'override_date' },
      );
      if (result.error) throw new Error(result.error.message);
    });
  };

  const restoreDay = async (): Promise<void> => {
    await run(async () => {
      const result = await supabase.from('day_overrides').delete().eq('override_date', date);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const overrideAssignment = async (plan: PlannedAssignment, memberIds: string[], note: string): Promise<void> => {
    await run(async () => {
      const result = await supabase.from('rotation_assignments').upsert(
        {
          task_id: plan.taskId,
          rotation_id: plan.rotationId,
          target_date: date,
          member_ids: memberIds,
          status: 'overridden',
          note,
        },
        { onConflict: 'task_id,target_date' },
      );
      if (result.error) throw new Error(result.error.message);
    });
  };

  const queueFor = (rotationId: string) => {
    const byId = new Map(data.members.map((member) => [member.id, member]));
    return data.rotationMembers
      .filter((row) => row.rotation_id === rotationId && row.active)
      .sort((a, b) => a.position - b.position)
      .map((row) => byId.get(row.member_id))
      .filter((member): member is NonNullable<typeof member> => Boolean(member) && member!.active);
  };

  return (
    <div className="space-y-4">
      <Card
        title={`جدول ${formatArabicDate(date)}`}
        subtitle={`${data.settings.section_label ?? 'السكشن'} — التوقيت بتوقيت القاهرة`}
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDate(addDays(date, -1))}>
              ← يوم
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDate(addDays(date, 1))}>
              يوم →
            </Button>
            <Button variant="subtle" size="sm" onClick={() => setDate(tomorrow)}>
              بكرة
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setShowForm(true);
              }}
            >
              + مهمة
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <Field label="تاريخ تاني">
            <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
          {isCancelled ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="rose">اليوم ملغي{message.plan.cancelReason ? `: ${message.plan.cancelReason}` : ''}</Badge>
              <Button variant="subtle" size="sm" onClick={() => void restoreDay()} disabled={busy}>
                رجّع اليوم
              </Button>
            </div>
          ) : (
            <div className="flex flex-1 flex-wrap items-end gap-2">
              <Field label="إلغاء اليوم / إجازة">
                <Input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="السبب (اختياري): إجازة رسمية"
                />
              </Field>
              <label className="flex items-center gap-2 pb-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={notice}
                  onChange={(event) => setNotice(event.target.checked)}
                  className="h-4 w-4 accent-brand-600"
                />
                ابعت رسالة إلغاء للجروب
              </label>
              <Button variant="danger" size="sm" onClick={() => void cancelDay()} disabled={busy}>
                إلغاء اليوم
              </Button>
            </div>
          )}
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          إلغاء اليوم بيمنع الإرسال وبيمنع تقدّم الدور — مفيش طالب هيتخطى.
        </p>
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}

      {showForm && (
        <Card title={editing ? 'تعديل مهمة' : 'مهمة جديدة'}>
          <TaskForm
            key={editing?.id ?? `new-${date}`}
            task={editing}
            date={date}
            rotations={data.rotations}
            busy={busy}
            onSubmit={saveTask}
            onCancel={() => {
              setShowForm(false);
              setEditing(null);
            }}
          />
        </Card>
      )}

      <Card>
        <MessagePreview
          text={message.text}
          mentions={message.mentions}
          subtitle="نفس الكلام اللي البوت هيبعته بالحرف — انسخه وابعته بنفسك لو رقم البوت اتقفل."
        />
      </Card>

      <Card title="مهام اليوم" subtitle={`${message.tasks.length} مهمة`}>
        {message.tasks.length === 0 ? (
          <Empty>مفيش حاجة متسجلة على اليوم ده.</Empty>
        ) : (
          <ul className="space-y-2">
            {[...clinical, ...lectures, ...extras].map((task) => (
              <li
                key={task.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{task.title}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {timeRangeLabel(task.start_time, task.end_time)}
                    {task.location ? ` • ${task.location}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={task.needs_case_prep ? 'green' : 'neutral'}>
                    {task.needs_case_prep ? 'تحضير حالة' : task.category}
                  </Badge>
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
      </Card>

      <Card title="تحضير الحالات" subtitle="مين عليه الدور بكرة">
        {isCancelled ? (
          <Empty>اليوم ملغي، مفيش تحضير.</Empty>
        ) : message.plan.plans.length === 0 ? (
          <Empty>مفيش حلقات محتاجة تحضير على اليوم ده.</Empty>
        ) : (
          <div className="space-y-4">
            {message.plan.plans.map((plan) => {
              const queue = queueFor(plan.rotationId);
              return (
                <div key={plan.taskId} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      {plan.taskTitle} <span className="text-xs font-normal text-slate-500">({plan.rotationName})</span>
                    </p>
                    <Badge tone={plan.source === 'existing' ? 'blue' : 'amber'}>
                      {plan.source === 'existing' ? 'مثبّت' : 'معاينة'}
                    </Badge>
                  </div>

                  <ul className="space-y-2">
                    {plan.members.map((member, index) => (
                      <li key={`${member.id}-${index}`} className="flex flex-wrap items-center gap-2">
                        <span className="min-w-24 text-sm text-slate-700 dark:text-slate-200">{member.name}</span>
                        <Select
                          className="max-w-48"
                          value={member.id}
                          disabled={busy}
                          onChange={(event) => {
                            const next = [...plan.memberIds];
                            next[index] = event.target.value;
                            void overrideAssignment(plan, next, 'تبديل يدوي');
                          }}
                        >
                          {queue.map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>
                              {candidate.name}
                            </option>
                          ))}
                        </Select>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            const replacement = replacementFor(
                              datasetOf(data),
                              plan.rotationId,
                              plan.memberIds,
                              member.id,
                            );
                            if (!replacement) {
                              setError('مفيش طالب بديل متاح في الدور.');
                              return;
                            }
                            const next = plan.memberIds.filter((id) => id !== member.id);
                            next.push(replacement.id);
                            void overrideAssignment(plan, next, `غياب: ${member.name}`);
                          }}
                        >
                          غياب
                        </Button>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    أي تبديل هنا بيتحفظ كـ override ومش بيحرّك مؤشر الدور.
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
