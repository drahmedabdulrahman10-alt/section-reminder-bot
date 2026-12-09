import { useEffect, useMemo, useState } from 'react';
import { nextRounds, swapPositions } from '@engine/rotation';
import type { RotationRow } from '@engine/types';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Select } from '../components/ui';
import { useData } from '../lib/data';
import { supabase } from '../lib/supabase';

export function Rotations() {
  const data = useData();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newSize, setNewSize] = useState('2');
  const [addMemberId, setAddMemberId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId && data.rotations.length > 0) {
      setSelectedId(data.rotations[0]?.id ?? null);
    }
  }, [data.rotations, selectedId]);

  const selected: RotationRow | null = useMemo(
    () => data.rotations.find((rotation) => rotation.id === selectedId) ?? null,
    [data.rotations, selectedId],
  );

  const queue = useMemo(() => {
    if (!selected) return [];
    const membersById = new Map(data.members.map((member) => [member.id, member]));
    return data.rotationMembers
      .filter((row) => row.rotation_id === selected.id)
      .sort((a, b) => a.position - b.position)
      .map((row) => ({ row, member: membersById.get(row.member_id) }));
  }, [data.members, data.rotationMembers, selected]);

  const rounds = useMemo(
    () => (selected ? nextRounds(data.dataset, selected.id, 7) : []),
    [data.dataset, selected],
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

  const createRotation = async (): Promise<void> => {
    if (!newName.trim()) return;
    await run(async () => {
      const result = await supabase
        .from('rotations')
        .insert({
          name: newName.trim(),
          subject_key: newSubject.trim() || null,
          students_per_slot: Number(newSize) || 2,
        })
        .select('id')
        .single();
      if (result.error) throw new Error(result.error.message);
      const created = result.data as { id: string } | null;
      if (created) setSelectedId(created.id);
      setNewName('');
      setNewSubject('');
    });
  };

  const updateRotation = async (patch: Partial<RotationRow>): Promise<void> => {
    if (!selected) return;
    await run(async () => {
      const result = await supabase.from('rotations').update(patch).eq('id', selected.id);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const deleteRotation = async (): Promise<void> => {
    if (!selected) return;
    if (!window.confirm(`أحذف "${selected.name}" وكل أعضائه؟`)) return;
    await run(async () => {
      const result = await supabase.from('rotations').delete().eq('id', selected.id);
      if (result.error) throw new Error(result.error.message);
      setSelectedId(null);
    });
  };

  const addMember = async (): Promise<void> => {
    if (!selected || !addMemberId) return;
    const nextPosition = queue.reduce((max, item) => Math.max(max, item.row.position), 0) + 1;
    await run(async () => {
      const result = await supabase
        .from('rotation_members')
        .insert({ rotation_id: selected.id, member_id: addMemberId, position: nextPosition });
      if (result.error) throw new Error(result.error.message);
      setAddMemberId('');
    });
  };

  const removeMember = async (rotationMemberId: string): Promise<void> => {
    await run(async () => {
      const result = await supabase.from('rotation_members').delete().eq('id', rotationMemberId);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const toggleMember = async (rotationMemberId: string, active: boolean): Promise<void> => {
    await run(async () => {
      const result = await supabase.from('rotation_members').update({ active }).eq('id', rotationMemberId);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const move = async (index: number, delta: number): Promise<void> => {
    if (!selected) return;
    const target = queue[index + delta];
    const current = queue[index];
    if (!target || !current) return;
    const swaps = swapPositions(data.dataset, selected.id, current.row.member_id, target.row.member_id);
    if (swaps.length === 0) return;
    await run(async () => {
      const result = await supabase
        .from('rotation_members')
        .upsert(
          swaps.map((item) => ({ id: item.id, position: item.position })),
          { onConflict: 'id' },
        );
      if (result.error) throw new Error(result.error.message);
    });
  };

  const syncQueue = async (): Promise<void> => {
    if (!selected) return;
    const existing = new Set(queue.map((item) => item.member?.id));
    const missing = data.members
      .filter((member) => member.active && !existing.has(member.id))
      .sort((a, b) => a.list_order - b.list_order);
    if (missing.length === 0) {
      setMessage('كل الطلاب موجودين في الدور بالفعل.');
      return;
    }
    await run(async () => {
      let position = queue.reduce((max, item) => Math.max(max, item.row.position), 0);
      const rows = missing.map((member) => {
        position += 1;
        return { rotation_id: selected.id, member_id: member.id, position };
      });
      const result = await supabase.from('rotation_members').insert(rows);
      if (result.error) throw new Error(result.error.message);
      setMessage(`اتضاف ${rows.length} طالب للدور.`);
    });
  };

  const availableMembers = data.members.filter(
    (member) => member.active && !queue.some((item) => item.member?.id === member.id),
  );

  return (
    <div className="space-y-4">
      <Card title="جداول الدور" subtitle="كل مادة تقدر يكون لها دور، أو دور عام للسكشن">
        <div className="flex flex-wrap gap-2">
          {data.rotations.map((rotation) => (
            <button
              key={rotation.id}
              type="button"
              onClick={() => setSelectedId(rotation.id)}
              className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                rotation.id === selectedId
                  ? 'border-brand-500 bg-brand-50 text-brand-800 dark:bg-brand-900/40 dark:text-brand-100'
                  : 'border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-300'
              }`}
            >
              {rotation.name}
              {rotation.subject_key === null && <span className="ms-1 text-xs opacity-70">(عام)</span>}
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <Field label="دور جديد">
            <Input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="تحضير حالات الأطفال" />
          </Field>
          <Field label="مفتاح المادة">
            <Input value={newSubject} onChange={(event) => setNewSubject(event.target.value)} placeholder="pediatrics" />
          </Field>
          <Field label="عدد الطلاب لكل مرة">
            <Input
              type="number"
              min={1}
              max={20}
              value={newSize}
              onChange={(event) => setNewSize(event.target.value)}
              className="max-w-24"
            />
          </Field>
          <Button onClick={() => void createRotation()} disabled={busy || !newName.trim()}>
            إضافة دور
          </Button>
        </div>
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}
      {message && <p className="rounded-xl bg-brand-50 p-3 text-sm text-brand-800 dark:bg-brand-900/40 dark:text-brand-100">{message}</p>}

      {!selected ? (
        <Card title="اختار دور">
          <Empty>اختار دور من فوق أو اعمل واحد جديد.</Empty>
        </Card>
      ) : (
        <>
          <Card
            title={selected.name}
            subtitle="إعدادات الدور"
            actions={
              <Button variant="danger" size="sm" onClick={() => void deleteRotation()} disabled={busy}>
                حذف الدور
              </Button>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="الاسم">
                <Input
                  defaultValue={selected.name}
                  onBlur={(event) => {
                    const value = event.target.value.trim();
                    if (value && value !== selected.name) void updateRotation({ name: value });
                  }}
                />
              </Field>
              <Field label="مفتاح المادة" hint="فاضي = الدور العام">
                <Input
                  defaultValue={selected.subject_key ?? ''}
                  onBlur={(event) => {
                    const value = event.target.value.trim();
                    if (value !== (selected.subject_key ?? '')) void updateRotation({ subject_key: value || null });
                  }}
                />
              </Field>
              <Field label="عدد الطلاب لكل مرة">
                <Input
                  type="number"
                  min={1}
                  max={20}
                  defaultValue={selected.students_per_slot}
                  onBlur={(event) => {
                    const value = Number(event.target.value);
                    if (value >= 1 && value !== selected.students_per_slot) {
                      void updateRotation({ students_per_slot: value });
                    }
                  }}
                />
              </Field>
              <Field label="مؤشر الدور (next_index)" hint="لو عايز تظبطه بإيدك">
                <Input
                  type="number"
                  min={0}
                  defaultValue={selected.next_index}
                  onBlur={(event) => {
                    const value = Number(event.target.value);
                    if (value >= 0 && value !== selected.next_index) void updateRotation({ next_index: value });
                  }}
                />
              </Field>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              المؤشر بيتقدّم تلقائي بعد ما الرسالة تتبعت بنجاح بس. أي يوم ملغي مش بيحرّكه.
            </p>
          </Card>

          <Card title="الجاي في الدور" subtitle="أول 7 مرات">
            {rounds.length === 0 ? (
              <Empty>الدور فاضي، ضيف طلاب.</Empty>
            ) : (
              <ol className="grid gap-2 sm:grid-cols-2">
                {rounds.map((round) => (
                  <li key={round.round} className="rounded-xl border border-slate-200 p-2 text-sm dark:border-slate-800">
                    <span className="me-2 text-xs font-bold text-slate-500">#{round.round}</span>
                    {round.members.map((member) => member.name).join(' + ') || '—'}
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card
            title="ترتيب الطلاب في الدور"
            subtitle={`${queue.length} طالب`}
            actions={
              <Button size="sm" variant="subtle" onClick={() => void syncQueue()} disabled={busy}>
                مزامنة مع قائمة الطلاب
              </Button>
            }
          >
            {queue.length === 0 ? (
              <Empty>مفيش طلاب في الدور.</Empty>
            ) : (
              <ul className="space-y-1.5">
                {queue.map((item, index) => (
                  <li
                    key={item.row.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-2 dark:border-slate-800"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-6 text-xs font-bold text-slate-400">{index + 1}</span>
                      <span className="text-sm text-slate-800 dark:text-slate-100">
                        {item.member?.name ?? 'طالب محذوف'}
                      </span>
                      {!item.row.active && <Badge tone="rose">موقوف</Badge>}
                      {!item.member?.active && <Badge tone="amber">مش نشط</Badge>}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" disabled={busy || index === 0} onClick={() => void move(index, -1)}>
                        ↑
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || index === queue.length - 1}
                        onClick={() => void move(index, 1)}
                      >
                        ↓
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void toggleMember(item.row.id, !item.row.active)}
                      >
                        {item.row.active ? 'إيقاف' : 'تفعيل'}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void removeMember(item.row.id)}>
                        حذف
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <Field label="ضيف طالب للدور">
                <Select value={addMemberId} onChange={(event) => setAddMemberId(event.target.value)}>
                  <option value="">اختار طالب</option>
                  {availableMembers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button size="sm" onClick={() => void addMember()} disabled={busy || !addMemberId}>
                إضافة
              </Button>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
