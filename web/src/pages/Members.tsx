import { useEffect, useMemo, useState } from 'react';
import type { MemberRow } from '@engine/types';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Textarea } from '../components/ui';
import { BulkPhones } from '../components/BulkPhones';
import { parseMembersInput } from '../lib/csv';
import { normalizeEgyptMobile } from '../lib/phone';
import { useData } from '../lib/data';
import { supabase } from '../lib/supabase';

export function Members() {
  const data = useData();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [paste, setPaste] = useState('');
  const [replaceAll, setReplaceAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const members = useMemo(
    () => [...data.members].sort((a, b) => a.list_order - b.list_order),
    [data.members],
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

  const addMember = async (): Promise<void> => {
    if (!name.trim()) return;
    const normalized = phone.trim() ? normalizeEgyptMobile(phone) : null;
    if (normalized && !normalized.ok) {
      setError(`الرقم مش صالح: ${normalized.reason}`);
      return;
    }
    const nextOrder = members.reduce((max, member) => Math.max(max, member.list_order), 0) + 1;
    await run(async () => {
      const result = await supabase.from('members').insert({
        name: name.trim(),
        phone: normalized && normalized.ok ? normalized.value : null,
        list_order: nextOrder,
      });
      if (result.error) throw new Error(result.error.message);
      setName('');
      setPhone('');
    });
  };

  const updateMember = async (member: MemberRow, patch: Partial<MemberRow>): Promise<void> => {
    await run(async () => {
      const result = await supabase.from('members').update(patch).eq('id', member.id);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const removeMember = async (member: MemberRow): Promise<void> => {
    if (!window.confirm(`أحذف "${member.name}"؟ هيتشال من كل جداول الدور.`)) return;
    await run(async () => {
      const result = await supabase.from('members').delete().eq('id', member.id);
      if (result.error) throw new Error(result.error.message);
    });
  };

  const move = async (index: number, delta: number): Promise<void> => {
    const current = members[index];
    const target = members[index + delta];
    if (!current || !target) return;
    await run(async () => {
      const first = await supabase
        .from('members')
        .update({ list_order: target.list_order })
        .eq('id', current.id);
      if (first.error) throw new Error(first.error.message);
      const second = await supabase
        .from('members')
        .update({ list_order: current.list_order })
        .eq('id', target.id);
      if (second.error) throw new Error(second.error.message);
    });
  };

  const importPaste = async (text: string): Promise<void> => {
    const { rows, errors } = parseMembersInput(text);
    if (errors.length > 0) {
      setError(errors.map((item) => `سطر ${item.row}: ${item.message}`).join(' • '));
      return;
    }
    if (rows.length === 0) {
      setError('مفيش أسامي في النص.');
      return;
    }
    await run(async () => {
      if (replaceAll) {
        const cleared = await supabase.from('members').delete().neq('id', '00000000-0000-0000-0000-000000000000');
        if (cleared.error) throw new Error(cleared.error.message);
      }
      const baseOrder = replaceAll
        ? 0
        : members.reduce((max, member) => Math.max(max, member.list_order), 0);
      const payload = rows.map((row, index) => ({
        name: row.name,
        phone: row.phone,
        list_order: baseOrder + index + 1,
      }));
      const result = await supabase.from('members').insert(payload);
      if (result.error) throw new Error(result.error.message);
      setPaste('');
      setMessage(`اتضاف ${payload.length} طالب. اضغط "مزامنة جداول الدور" عشان يدخلوا الدور.`);
    });
  };

  const applyBulk = async (rows: { member: MemberRow; phone: string }[]): Promise<void> => {
    let done = 0;
    const failures: string[] = [];
    for (const row of rows) {
      const result = await supabase.from('members').update({ phone: row.phone }).eq('id', row.member.id);
      if (result.error) failures.push(`${row.member.name}: ${result.error.message}`);
      else done += 1;
    }
    await data.refresh();
    setMessage(
      `اتحفظ ${done} رقم.` +
        (failures.length > 0 ? ` فشل ${failures.length}: ${failures.slice(0, 3).join(' | ')}` : ''),
    );
  };

  // Autosave from the row itself: no page-wide spinner, and it reports its own state.
  const saveMemberQuietly = async (member: MemberRow, patch: Partial<MemberRow>): Promise<boolean> => {
    const result = await supabase.from('members').update(patch).eq('id', member.id);
    if (result.error) {
      setError(result.error.message);
      return false;
    }
    await data.refresh();
    return true;
  };

  const syncQueues = async (): Promise<void> => {
    await run(async () => {
      let added = 0;
      for (const rotation of data.rotations) {
        const existing = new Set(
          data.rotationMembers.filter((row) => row.rotation_id === rotation.id).map((row) => row.member_id),
        );
        let position = data.rotationMembers
          .filter((row) => row.rotation_id === rotation.id)
          .reduce((max, row) => Math.max(max, row.position), 0);
        const rows = members
          .filter((member) => member.active && !existing.has(member.id))
          .map((member) => {
            position += 1;
            return { rotation_id: rotation.id, member_id: member.id, position };
          });
        if (rows.length > 0) {
          const result = await supabase.from('rotation_members').insert(rows);
          if (result.error) throw new Error(result.error.message);
          added += rows.length;
        }
      }
      setMessage(added === 0 ? 'كل الجداول متزامنة بالفعل.' : `اتضاف ${added} عضوية في جداول الدور.`);
    });
  };

  const onFile = async (file: File | null): Promise<void> => {
    if (!file) return;
    const text = await file.text();
    await importPaste(text);
  };

  return (
    <div className="space-y-4">
      <Card title="إضافة طالب" subtitle="الترتيب هنا هو ترتيب الدور">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="الاسم">
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="أحمد محمد" />
          </Field>
          <Field label="الرقم (اختياري)" hint="01012345678 أو 201012345678">
            <Input value={phone} onChange={(event) => setPhone(event.target.value)} dir="ltr" placeholder="01012345678" />
          </Field>
          <Button onClick={() => void addMember()} disabled={busy || !name.trim()}>
            إضافة
          </Button>
        </div>
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}
      {message && (
        <p className="rounded-xl bg-brand-50 p-3 text-sm text-brand-800 dark:bg-brand-900/40 dark:text-brand-100">
          {message}
        </p>
      )}

      <BulkPhones members={members} busy={busy} onApply={applyBulk} />

      <Card title="استيراد دفعة أسماء" subtitle="كل سطر: الاسم, الرقم">
        <Textarea
          rows={6}
          value={paste}
          onChange={(event) => setPaste(event.target.value)}
          placeholder={'أحمد محمد, 01012345678\nمحمود علي\nسارة حسن, 201098765432'}
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button onClick={() => void importPaste(paste)} disabled={busy || !paste.trim()}>
            استيراد الأسماء
          </Button>
          <label className="text-xs text-slate-600 dark:text-slate-300">
            أو ارفع ملف CSV:
            <input
              type="file"
              accept=".csv,text/csv,text/plain"
              className="ms-2 align-middle text-xs"
              onChange={(event) => void onFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
            <input
              type="checkbox"
              checked={replaceAll}
              onChange={(event) => setReplaceAll(event.target.checked)}
              className="h-4 w-4 accent-rose-600"
            />
            امسح القائمة الحالية الأول (هيشيلهم من جداول الدور كمان)
          </label>
        </div>
      </Card>

      <Card
        title="الطلاب"
        subtitle={`${members.length} طالب`}
        actions={
          <Button size="sm" variant="subtle" onClick={() => void syncQueues()} disabled={busy}>
            مزامنة جداول الدور
          </Button>
        }
      >
        {members.length === 0 ? (
          <Empty>مفيش طلاب. ابدأ بإضافة أو استيراد.</Empty>
        ) : (
          <ul className="space-y-1.5">
            {members.map((member, index) => (
              <MemberRowView
                key={member.id}
                member={member}
                index={index}
                total={members.length}
                busy={busy}
                onSave={(patch) => saveMemberQuietly(member, patch)}
                onDelete={() => void removeMember(member)}
                onMove={(delta) => void move(index, delta)}
              />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function MemberRowView({
  member,
  index,
  total,
  busy,
  onSave,
  onDelete,
  onMove,
}: {
  member: MemberRow;
  index: number;
  total: number;
  busy: boolean;
  onSave: (patch: Partial<MemberRow>) => Promise<boolean>;
  onDelete: () => void;
  onMove: (delta: number) => void;
}) {
  const [name, setName] = useState(member.name);
  const [phone, setPhone] = useState(member.phone ?? '');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setName(member.name);
  }, [member.name]);
  useEffect(() => {
    setPhone(member.phone ?? '');
  }, [member.phone]);

  const check = phone.trim() ? normalizeEgyptMobile(phone) : null;
  const invalid = check !== null && !check.ok;

  // Autosave: a refresh must never lose what was typed, so every change is
  // written shortly after typing stops, and the row says what happened.
  useEffect(() => {
    const typed = phone.trim();
    const current = member.phone ?? '';
    if (typed === current) return undefined;
    if (typed && !normalizeEgyptMobile(typed).ok) {
      setSaveState('error');
      setSaveError('رقم غير صالح — مش هيتحفظ');
      return undefined;
    }
    const handle = window.setTimeout(() => {
      setSaveState('saving');
      setSaveError(null);
      const value = typed ? normalizeEgyptMobile(typed) : null;
      const next = value && value.ok ? value.value : null;
      void onSave({ phone: next }).then((ok) => {
        setSaveState(ok ? 'saved' : 'error');
        if (ok) window.setTimeout(() => setSaveState('idle'), 2000);
        else setSaveError('الحفظ فشل');
      });
    }, 700);
    return () => window.clearTimeout(handle);
  }, [phone, member.phone, onSave]);

  useEffect(() => {
    const typed = name.trim();
    if (!typed || typed === member.name) return undefined;
    const handle = window.setTimeout(() => {
      setSaveState('saving');
      void onSave({ name: typed }).then((ok) => {
        setSaveState(ok ? 'saved' : 'error');
        if (ok) window.setTimeout(() => setSaveState('idle'), 2000);
        else setSaveError('الحفظ فشل');
      });
    }, 900);
    return () => window.clearTimeout(handle);
  }, [name, member.name, onSave]);

  return (
    <li className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 p-2 dark:border-slate-800">
      <span className="w-6 text-xs font-bold text-slate-400">{index + 1}</span>
      <Input className="max-w-56" value={name} onChange={(event) => setName(event.target.value)} />
      <Input
        className={`max-w-44 ${invalid ? 'border-rose-400' : ''}`}
        dir="ltr"
        value={phone}
        placeholder="بدون رقم"
        onChange={(event) => setPhone(event.target.value)}
      />
      {saveState === 'saving' && <span className="text-xs text-slate-500">بيتحفظ…</span>}
      {saveState === 'saved' && <span className="text-xs text-brand-700">اتحفظ ✓</span>}
      {saveState === 'error' && <span className="text-xs text-rose-600">{saveError ?? 'خطأ'}</span>}
      {!member.active && <Badge tone="rose">موقوف</Badge>}
      {member.active && !member.phone && <Badge tone="amber">هيتكتب بالاسم بس</Badge>}
      <div className="ms-auto flex items-center gap-1">
        <Button size="sm" variant="ghost" disabled={busy || index === 0} onClick={() => onMove(-1)}>
          ↑
        </Button>
        <Button size="sm" variant="ghost" disabled={busy || index === total - 1} onClick={() => onMove(1)}>
          ↓
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onSave({ active: !member.active })}>
          {member.active ? 'إيقاف' : 'تفعيل'}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onDelete}>
          حذف
        </Button>
      </div>
    </li>
  );
}
