import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, Empty, ErrorNote, Input, Spinner } from '../components/ui';
import { copyText } from '../lib/clipboard';
import { useData } from '../lib/data';
import { supabase } from '../lib/supabase';

/** One row of the `group_participants` table (read-only snapshot of the WhatsApp group). */
interface Participant {
  jid: string;
  lid: string | null;
  phone: string | null;
  wa_name: string | null;
  is_admin: boolean;
  is_super_admin: boolean;
}

interface Saved {
  map: Record<string, string>;
  notIn: string[];
}

const STORAGE_KEY = 'group-map:v1';

/**
 * Guesses from the WhatsApp display names. Suggestions only, never applied
 * silently as confirmed: the page marks them and the user can clear them.
 */
const SUGGEST: Record<string, number[]> = {
  'Islam helmy': [24],
  'Ahmed anwr': [12],
  'Ahmed Essam': [10],
  'Osama Mohammed': [21],
  'Ahmed Ezz': [6, 7, 8],
};

function loadSaved(): Saved {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { map: {}, notIn: [] };
    const parsed = JSON.parse(raw) as Partial<Saved>;
    return { map: parsed.map ?? {}, notIn: parsed.notIn ?? [] };
  } catch {
    return { map: {}, notIn: [] };
  }
}

function displayName(row: Participant): string {
  return row.wa_name?.trim() ? row.wa_name : 'بدون اسم';
}

function phoneLabel(row: Participant): string {
  return row.phone ? `+${row.phone}` : 'رقم مخفي';
}

export function GroupMap() {
  const data = useData();
  const [rows, setRows] = useState<Participant[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved>(() => loadSaved());
  const [picker, setPicker] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');
  const hadSaved = useRef<boolean>(typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) !== null);
  const [hydrated, setHydrated] = useState(hadSaved.current);
  const [showText, setShowText] = useState(false);

  useEffect(() => {
    let active = true;
    supabase
      .from('group_participants')
      .select('jid, lid, phone, wa_name, is_admin, is_super_admin')
      .order('jid')
      .then(({ data: result, error }) => {
        if (!active) return;
        if (error) {
          setLoadError(error.message);
          setRows([]);
          return;
        }
        setRows((result ?? []) as Participant[]);
      });
    return () => {
      active = false;
    };
  }, []);

  const members = useMemo(
    () => [...data.members].sort((a, b) => a.list_order - b.list_order),
    [data.members],
  );

  const visible = useMemo(
    () => (rows ?? []).filter((row) => Boolean(row.phone)),
    [rows],
  );
  const hidden = useMemo(() => (rows ?? []).filter((row) => !row.phone), [rows]);

  const byJid = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const row of rows ?? []) map.set(row.jid, row);
    return map;
  }, [rows]);

  /** jid -> member id that owns it right now. */
  const ownerOf = useMemo(() => {
    const owners = new Map<string, string>();
    for (const [memberId, jid] of Object.entries(saved.map)) {
      if (jid) owners.set(jid, memberId);
    }
    return owners;
  }, [saved.map]);

  // First visit: pre-select the single-name suggestions, clearly marked as unconfirmed.
  useEffect(() => {
    if (hydrated) return;
    if (!rows || rows.length === 0 || members.length === 0) return;
    const next: Record<string, string> = {};
    for (const row of visible) {
      const orders = row.wa_name ? SUGGEST[row.wa_name] : undefined;
      if (!orders || orders.length !== 1) continue;
      const member = members.find((m) => m.list_order === orders[0]);
      if (member && !next[member.id]) next[member.id] = row.jid;
    }
    if (Object.keys(next).length > 0) setSaved({ map: next, notIn: [] });
    setHydrated(true);
  }, [hydrated, rows, members, visible]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      // private mode: the page still works, it just will not remember
    }
  }, [saved, hydrated]);

  const mappedCount = members.filter((m) => saved.map[m.id]).length;
  const notInSet = useMemo(() => new Set(saved.notIn), [saved.notIn]);
  const leftover = visible.filter((row) => !ownerOf.has(row.jid) && !notInSet.has(row.jid));

  const assign = useCallback((memberId: string, jid: string | null) => {
    setSaved((prev) => {
      const map = { ...prev.map };
      if (jid) {
        for (const [other, value] of Object.entries(map)) {
          if (value === jid) delete map[other];
        }
        map[memberId] = jid;
      } else {
        delete map[memberId];
      }
      return { ...prev, map };
    });
    setPicker(null);
    setSearch('');
    setCopied('idle');
  }, []);

  const toggleNotIn = useCallback((jid: string) => {
    setSaved((prev) => {
      const notIn = prev.notIn.includes(jid)
        ? prev.notIn.filter((value) => value !== jid)
        : [...prev.notIn, jid];
      const map = { ...prev.map };
      if (!prev.notIn.includes(jid)) {
        for (const [member, value] of Object.entries(map)) {
          if (value === jid) delete map[member];
        }
      }
      return { map, notIn };
    });
  }, []);

  const finalText = useMemo(
    () =>
      members
        .map((member) => {
          const jid = saved.map[member.id];
          const row = jid ? byJid.get(jid) : undefined;
          return `${member.list_order}) ${member.name} — ${row?.phone ? `+${row.phone}` : ''}`;
        })
        .join('\n'),
    [members, saved.map, byJid],
  );

  const doCopy = async (): Promise<void> => {
    const ok = await copyText(finalText);
    setCopied(ok ? 'done' : 'failed');
    if (!ok) setShowText(true);
  };

  if (data.loading && !rows) return <Spinner label="بنحمّل الطلاب والأرقام..." />;

  return (
    <div className="space-y-4">
      <Card
        title="أرقام الجروب ← أسماء السكشن"
        subtitle="اقرأ الأسماء، اربط كل طالب برقمه، وبعدين انسخ النص وابعته. الحفظ في المتصفح، ومفيش أي حاجة بتتبعت أو بتتكتب في الطلاب."
      >
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={mappedCount === members.length ? 'green' : 'amber'}>
            متحدد {mappedCount} / {members.length}
          </Badge>
          <Badge tone="neutral">فاضل {members.length - mappedCount}</Badge>
          <Badge tone={leftover.length === 0 ? 'green' : 'neutral'}>أرقام لسه بلا طالب {leftover.length}</Badge>
          <Badge tone="neutral">أرقام مخفية {hidden.length}</Badge>
        </div>
        <p className="mt-2 text-xs leading-6 text-slate-500 dark:text-slate-400">
          الاقتراحات اللي محطوطة لوحدها جاية من اسم واتساب، وهي <strong>غير مؤكدة</strong> — راجعها وغيّرها.
          الرقم الواحد مينفعش يتحط لطالبين.
        </p>
      </Card>

      {loadError && <ErrorNote>{`مش قادر أقرا أرقام الجروب: ${loadError}`}</ErrorNote>}

      {!rows ? (
        <Spinner label="بنقرا أرقام الجروب..." />
      ) : rows.length === 0 ? (
        <Empty>مفيش أرقام محفوظة. شغّل قراءة الجروب تاني.</Empty>
      ) : (
        <>
          <Card title="الطلاب">
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {members.map((member) => {
                const jid = saved.map[member.id];
                const row = jid ? byJid.get(jid) : undefined;
                const isSuggested =
                  Boolean(row?.wa_name) &&
                  (SUGGEST[row?.wa_name ?? ''] ?? []).includes(member.list_order) &&
                  (SUGGEST[row?.wa_name ?? ''] ?? []).length === 1;
                const open = picker === member.id;
                return (
                  <li key={member.id} className="py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                          {member.list_order}) {member.name}
                        </p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400" dir="ltr">
                          {row ? `${phoneLabel(row)} — ${displayName(row)}` : 'مش محدد'}
                          {isSuggested ? ' (اقتراح غير مؤكد)' : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          size="sm"
                          variant={row ? 'subtle' : 'primary'}
                          onClick={() => {
                            setPicker(open ? null : member.id);
                            setSearch('');
                          }}
                        >
                          {open ? 'إغلاق' : row ? 'تغيير' : 'اختار'}
                        </Button>
                        {row && (
                          <Button size="sm" variant="ghost" onClick={() => assign(member.id, null)}>
                            مسح
                          </Button>
                        )}
                      </div>
                    </div>

                    {open && (
                      <div className="mt-2 rounded-xl border border-slate-200 p-2 dark:border-slate-700">
                        <Input
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                          placeholder="دوّر برقم أو اسم"
                          inputMode="search"
                        />
                        <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                          {visible
                            .filter((candidate) => {
                              const term = search.trim().toLowerCase();
                              if (!term) return true;
                              return (
                                (candidate.phone ?? '').includes(term) ||
                                (candidate.wa_name ?? '').toLowerCase().includes(term)
                              );
                            })
                            .map((candidate) => {
                              const owner = ownerOf.get(candidate.jid);
                              const takenByOther = Boolean(owner && owner !== member.id);
                              const marked = notInSet.has(candidate.jid);
                              return (
                                <li key={candidate.jid}>
                                  <button
                                    type="button"
                                    disabled={takenByOther}
                                    onClick={() => assign(member.id, candidate.jid)}
                                    className={`w-full rounded-lg px-2 py-2 text-start text-xs ${
                                      takenByOther
                                        ? 'cursor-not-allowed bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                                        : 'bg-slate-50 hover:bg-brand-50 dark:bg-slate-800 dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    <span dir="ltr" className="font-mono">
                                      {phoneLabel(candidate)}
                                    </span>
                                    <span className="ms-2">{displayName(candidate)}</span>
                                    {takenByOther && <span className="ms-2">(مستخدم عند طالب تاني)</span>}
                                    {marked && !takenByOther && <span className="ms-2">(معلّم: مش في السكشن)</span>}
                                    {candidate.is_super_admin && <span className="ms-2">— سوبر أدمن</span>}
                                    {candidate.is_admin && <span className="ms-2">— أدمن</span>}
                                  </button>
                                </li>
                              );
                            })}
                        </ul>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card
            title="أرقام مش في السكشن"
            subtitle="اضغط على الرقم اللي مش من طلاب السكشن عشان يتحسب برة."
          >
            <ul className="flex flex-wrap gap-2">
              {visible.map((row) => {
                const marked = notInSet.has(row.jid);
                return (
                  <li key={row.jid}>
                    <button
                      type="button"
                      onClick={() => toggleNotIn(row.jid)}
                      className={`rounded-xl border px-3 py-2 text-xs ${
                        marked
                          ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200'
                          : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <span dir="ltr" className="font-mono">
                        {phoneLabel(row)}
                      </span>
                      <span className="ms-2">{displayName(row)}</span>
                      {marked && <span className="ms-1">✕</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card
            title="أعضاء رقمهم مخفي"
            subtitle="واتساب مش بيبعت رقمهم، فمينفعش يتحطوا في الطلاب. دي أسماؤهم لو عايز تعرفهم."
          >
            <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
              {hidden.map((row) => (
                <li key={row.jid} className="flex items-center justify-between gap-2">
                  <span>{displayName(row)}</span>
                  <span className="font-mono text-[10px] text-slate-400" dir="ltr">
                    {row.jid}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="النص النهائي">
            <Button className="w-full" onClick={() => void doCopy()}>
              نسخ
            </Button>
            {copied === 'done' && <p className="mt-2 text-center text-xs text-emerald-600">اتنسخ ✅</p>}
            {copied === 'failed' && (
              <p className="mt-2 text-center text-xs text-rose-600">
                النسخ التلقائي مش شغال على المتصفح ده — انسخ من الصندوق اللي تحت.
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowText((value) => !value)}
              className="mt-2 w-full text-center text-xs text-slate-500 underline"
            >
              {showText ? 'إخفاء النص' : 'اعرض النص'}
            </button>
            {showText && (
              <textarea
                readOnly
                dir="rtl"
                value={finalText}
                onFocus={(event) => event.currentTarget.select()}
                className="mt-2 h-64 w-full rounded-xl border border-slate-200 bg-slate-50 p-2 text-xs leading-6 dark:border-slate-700 dark:bg-slate-900"
              />
            )}
          </Card>
        </>
      )}
    </div>
  );
}
