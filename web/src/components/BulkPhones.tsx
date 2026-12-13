import { useMemo, useState } from 'react';
import type { MemberRow } from '@engine/types';
import { nameKey, normalizeEgyptMobile, phoneDigits } from '../lib/phone';
import { Badge, Button, Card, ErrorNote, Textarea } from './ui';

interface ParsedLine {
  line: number;
  raw: string;
  name: string;
  number: string;
  member: MemberRow | null;
  normalized: string | null;
  error: string | null;
}

/** Splits "name<sep>number" where sep is a tab, comma, dash or a run of spaces. */
function splitLine(line: string): { name: string; number: string } | null {
  // Strips a leading "1)" or "1." so a copied numbered list still matches names.
  const trimmed = line.trim().replace(/^\s*\d+\s*[).\-–—]\s*/, '');
  if (!trimmed) return null;
  const byTab = trimmed.split('\t');
  if (byTab.length >= 2) return { name: byTab[0].trim(), number: byTab.slice(1).join(' ').trim() };
  const byComma = trimmed.split(/[,،]/);
  if (byComma.length >= 2) return { name: byComma[0].trim(), number: byComma.slice(1).join(' ').trim() };
  const byDash = trimmed.split(/\s+[-–—]\s+/);
  if (byDash.length >= 2) return { name: byDash[0].trim(), number: byDash.slice(1).join(' ').trim() };
  const match = trimmed.match(/^(.*?)(\+?[\d][\d\s+-]{7,})$/);
  if (match) return { name: match[1].trim().replace(/[-–—,،]\s*$/, ''), number: match[2].trim() };
  return null;
}

export function BulkPhones({
  members,
  busy,
  onApply,
}: {
  members: MemberRow[];
  busy: boolean;
  onApply: (rows: { member: MemberRow; phone: string }[]) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [applying, setApplying] = useState(false);

  const parsed = useMemo<ParsedLine[]>(() => {
    const byName = new Map<string, MemberRow>();
    members.forEach((member) => byName.set(nameKey(member.name), member));
    const seenNumbers = new Map<string, string>();
    return text
      .split('\n')
      .map((line, index): ParsedLine | null => {
        const parts = splitLine(line);
        if (!parts) return null;
        const member = byName.get(nameKey(parts.name)) ?? null;
        const result = normalizeEgyptMobile(parts.number);
        const normalized = result.ok ? result.value : null;
        let error: string | null = null;
        if (!member) error = 'الاسم مش موجود في الطلاب';
        else if (!result.ok) error = result.reason;
        else if (seenNumbers.has(normalized as string)) {
          error = `الرقم ده متكرر مع ${seenNumbers.get(normalized as string)}`;
        }
        if (normalized && !seenNumbers.has(normalized)) seenNumbers.set(normalized, parts.name);
        return { line: index + 1, raw: line.trim(), name: parts.name, number: parts.number, member, normalized, error };
      })
      .filter((row): row is ParsedLine => row !== null);
  }, [text, members]);

  const ready = parsed.filter((row) => row.error === null && row.member && row.normalized);
  const failed = parsed.filter((row) => row.error !== null);
  const unchanged = ready.filter((row) => phoneDigits(row.member!.phone) === row.normalized);

  const apply = async (): Promise<void> => {
    setApplying(true);
    try {
      await onApply(ready.map((row) => ({ member: row.member as MemberRow, phone: row.normalized as string })));
    } finally {
      setApplying(false);
    }
  };

  return (
    <Card
      title="استيراد أرقام دفعة واحدة"
      subtitle="كل سطر: الاسم والرقم، بينهم تاب أو فاصلة أو شرطة"
    >
      <Textarea
        rows={6}
        dir="rtl"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={'احمد عبدالتواب عبدالعزيز, 01012345678\nاحمد عبدالرحمن شعبان عبدالرحمن - 01140052905\nاحمد عبدالكريم هاشم احمد\t201098765432'}
      />
      {parsed.length > 0 && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={ready.length > 0 ? 'green' : 'neutral'}>هيتحفظ {ready.length}</Badge>
            {unchanged.length > 0 && <Badge tone="neutral">منهم {unchanged.length} زي ما هو</Badge>}
            {failed.length > 0 && <Badge tone="rose">فيه {failed.length} سطر مش هيتحفظ</Badge>}
          </div>
          {ready.length > 0 && (
            <ul className="max-h-56 space-y-1 overflow-auto rounded-xl bg-brand-50 p-2 text-sm dark:bg-slate-800">
              {ready.map((row) => (
                <li key={`${row.line}-${row.member!.id}`} className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{row.member!.name}</span>
                  <span className="font-mono text-xs text-slate-600 dark:text-slate-300" dir="ltr">
                    +{row.normalized}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {failed.length > 0 && (
            <div className="space-y-1">
              {failed.map((row) => (
                <ErrorNote key={`${row.line}-${row.raw}`}>
                  سطر {row.line}: {row.raw} — {row.error}
                </ErrorNote>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="mt-3">
        <Button onClick={() => void apply()} disabled={busy || applying || ready.length === 0}>
          {applying ? 'بيتحفظ…' : `احفظ ${ready.length} رقم`}
        </Button>
      </div>
    </Card>
  );
}
