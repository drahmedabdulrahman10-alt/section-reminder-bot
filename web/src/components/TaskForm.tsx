import { useState } from 'react';
import type { RotationRow, TaskCategory, TaskRow } from '@engine/types';
import { Button, Field, Input, Select, Textarea, Toggle } from './ui';

const CATEGORY_LABELS: { value: TaskCategory; label: string }[] = [
  { value: 'clinical_round', label: 'عملي (كلينيكال)' },
  { value: 'practical', label: 'سكشن عملي' },
  { value: 'lecture', label: 'محاضرة' },
  { value: 'assignment', label: 'واجب / تكليف' },
  { value: 'bring_item', label: 'حاجة مطلوب تجيبها' },
  { value: 'exam', label: 'امتحان / كويز' },
  { value: 'other', label: 'حاجة تانية' },
];

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export interface TaskValues {
  task_date: string;
  title: string;
  category: TaskCategory;
  subject_key: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  details: string | null;
  needs_case_prep: boolean;
  rotation_id: string | null;
  recurring_weekday: number | null;
  recurring_until: string | null;
}

export function TaskForm({
  task,
  date,
  rotations,
  onSubmit,
  onCancel,
  busy,
}: {
  task: TaskRow | null;
  date: string;
  rotations: RotationRow[];
  onSubmit: (values: TaskValues) => Promise<void>;
  onCancel: () => void;
  busy: boolean;
}) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [category, setCategory] = useState<TaskCategory>(task?.category ?? 'clinical_round');
  const [subjectKey, setSubjectKey] = useState(task?.subject_key ?? '');
  const [startTime, setStartTime] = useState(task?.start_time?.slice(0, 5) ?? '');
  const [endTime, setEndTime] = useState(task?.end_time?.slice(0, 5) ?? '');
  const [location, setLocation] = useState(task?.location ?? '');
  const [details, setDetails] = useState(task?.details ?? '');
  const [needsPrep, setNeedsPrep] = useState(task?.needs_case_prep ?? category === 'clinical_round');
  const [rotationId, setRotationId] = useState(task?.rotation_id ?? '');
  const [taskDate, setTaskDate] = useState(task?.task_date ?? date);
  const [recurring, setRecurring] = useState(task?.recurring_weekday !== null && task?.recurring_weekday !== undefined);
  const [recurringWeekday, setRecurringWeekday] = useState(String(task?.recurring_weekday ?? 0));
  const [recurringUntil, setRecurringUntil] = useState(task?.recurring_until ?? '');

  const submit = async (): Promise<void> => {
    if (!title.trim()) return;
    await onSubmit({
      task_date: taskDate,
      title: title.trim(),
      category,
      subject_key: subjectKey.trim() || null,
      start_time: startTime || null,
      end_time: endTime || null,
      location: location.trim() || null,
      details: details.trim() || null,
      needs_case_prep: needsPrep,
      rotation_id: rotationId || null,
      recurring_weekday: recurring ? Number(recurringWeekday) : null,
      recurring_until: recurring && recurringUntil ? recurringUntil : null,
    });
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="العنوان">
          <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="مثال: الأطفال" />
        </Field>
        <Field label="النوع">
          <Select value={category} onChange={(event) => setCategory(event.target.value as TaskCategory)}>
            {CATEGORY_LABELS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="التاريخ">
          <Input type="date" value={taskDate} onChange={(event) => setTaskDate(event.target.value)} />
        </Field>
        <Field label="مفتاح المادة (subject_key)" hint="بيربط الحالة بجدول الدور، مثال: pediatrics">
          <Input value={subjectKey} onChange={(event) => setSubjectKey(event.target.value)} placeholder="pediatrics" />
        </Field>
        <Field label="من">
          <Input type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} />
        </Field>
        <Field label="إلى">
          <Input type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} />
        </Field>
        <Field label="المكان">
          <Input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="مدرج رقم 1" />
        </Field>
        <Field label="تفاصيل">
          <Input value={details} onChange={(event) => setDetails(event.target.value)} placeholder="اختياري" />
        </Field>
      </div>

      <Toggle
        checked={needsPrep}
        onChange={setNeedsPrep}
        label="محتاج تحضير حالة (يدخل الدور تلقائي)"
        hint="بيتفعّل عادة في العملي/الكلينيكال"
      />

      {needsPrep && (
        <Field label="جدول الدور" hint="اتركه فاضي عشان يختار بالمفتاح أو الدور العام">
          <Select value={rotationId} onChange={(event) => setRotationId(event.target.value)}>
            <option value="">تلقائي</option>
            {rotations.map((rotation) => (
              <option key={rotation.id} value={rotation.id}>
                {rotation.name}
              </option>
            ))}
          </Select>
        </Field>
      )}

      <Toggle
        checked={recurring}
        onChange={setRecurring}
        label="مهمة أسبوعية متكررة"
        hint="بتتكرر كل أسبوع من تاريخ البداية"
      />
      {recurring && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="يوم الأسبوع">
            <Select value={recurringWeekday} onChange={(event) => setRecurringWeekday(event.target.value)}>
              {WEEKDAYS.map((label, index) => (
                <option key={label} value={String(index)}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="لحد تاريخ">
            <Input type="date" value={recurringUntil} onChange={(event) => setRecurringUntil(event.target.value)} />
          </Field>
        </div>
      )}

      <div className="flex gap-2">
        <Button onClick={() => void submit()} disabled={busy || !title.trim()}>
          {task ? 'حفظ التعديل' : 'إضافة المهمة'}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          إلغاء
        </Button>
      </div>
    </div>
  );
}
