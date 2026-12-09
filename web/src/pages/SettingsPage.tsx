import { useEffect, useMemo, useState } from 'react';
import type { SettingsRow } from '@engine/types';
import { MessagePreview } from '../components/MessagePreview';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Select, Textarea, Toggle } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { addDays, cairoToday, formatArabicDate } from '../lib/dates';
import { buildDayMessage, weekUrl } from '../lib/message';
import { supabase, triggerSendUrl } from '../lib/supabase';

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => hour);

/** 0 -> "12:00 ص", 14 -> "2:00 م" */
function arabicHourLabel(hour: number): string {
  const suffix = hour < 12 ? 'ص' : 'م';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:00 ${suffix}`;
}

function formatStamp(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function SettingsPage() {
  const data = useData();
  const { session } = useAuth();
  const [form, setForm] = useState<SettingsRow>(data.settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setForm(data.settings);
  }, [data.settings]);

  const tomorrow = addDays(cairoToday(), 1);
  const preview = useMemo(() => buildDayMessage(data, tomorrow), [data, tomorrow]);
  const publicLink = weekUrl(data);

  const patch = (values: Partial<SettingsRow>): void => setForm((current) => ({ ...current, ...values }));

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await supabase
        .from('settings')
        .update({
          group_jid: form.group_jid?.trim() || null,
          group_name: form.group_name?.trim() || null,
          section_label: form.section_label?.trim() || null,
          evening_enabled: form.evening_enabled,
          morning_enabled: form.morning_enabled,
          evening_send_hour: Number(form.evening_send_hour),
          send_hour_cairo: Number(form.send_hour_cairo),
          morning_send_hour: Number(form.morning_send_hour),
          send_catchup_hours: Number(form.send_catchup_hours),
          header_text: form.header_text,
          footer_text: form.footer_text,
          send_empty_day: form.send_empty_day,
          show_exam_countdowns: form.show_exam_countdowns,
          public_view_enabled: form.public_view_enabled,
        })
        .eq('id', 1);
      if (result.error) throw new Error(result.error.message);
      await data.refresh();
      setMessage('اتحفظت الإعدادات.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const triggerSend = async (): Promise<void> => {
    if (!triggerSendUrl) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const token = session?.access_token;
      const response = await fetch(triggerSendUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ mode: 'manual' }),
      });
      if (!response.ok) {
        throw new Error(`الطلب فشل (${response.status}): ${await response.text()}`);
      }
      setMessage('اتبعت طلب إرسال لـ GitHub. شوف send_log بعد دقيقة.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && <ErrorNote>{error}</ErrorNote>}
      {message && (
        <p className="rounded-xl bg-brand-50 p-3 text-sm text-brand-800 dark:bg-brand-900/40 dark:text-brand-100">
          {message}
        </p>
      )}

      <Card title="الجروب والهوية" subtitle="اللي بيظهر في أول الرسالة">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="اسم الجروب (للعرض)">
            <Input value={form.group_name ?? ''} onChange={(event) => patch({ group_name: event.target.value })} />
          </Field>
          <Field label="Group JID" hint="من npm run groups — بينتهي بـ @g.us">
            <Input
              dir="ltr"
              value={form.group_jid ?? ''}
              onChange={(event) => patch({ group_jid: event.target.value })}
              placeholder="1203630xxxxxxxxx@g.us"
            />
          </Field>
          <Field label="اسم السكشن">
            <Input
              value={form.section_label ?? ''}
              onChange={(event) => patch({ section_label: event.target.value })}
              placeholder="مجموعة A — الفرقة الرابعة طب أسيوط الأهلية"
            />
          </Field>
          <Field label="مدة التذكير (catch-up)" hint="لو cron اتأخر، لسه مسموح يبعت خلال الساعات دي">
            <Input
              type="number"
              min={0}
              max={12}
              value={form.send_catchup_hours}
              onChange={(event) => patch({ send_catchup_hours: Number(event.target.value) })}
            />
          </Field>
          <Field label="ترويسة الرسالة">
            <Textarea
              rows={2}
              value={form.header_text}
              onChange={(event) => patch({ header_text: event.target.value })}
            />
          </Field>
          <Field label="تذييل الرسالة">
            <Textarea
              rows={2}
              value={form.footer_text}
              onChange={(event) => patch({ footer_text: event.target.value })}
            />
          </Field>
        </div>
      </Card>

      <Card title="مواعيد الإرسال" subtitle="كل التوقيتات بتوقيت القاهرة (Africa/Cairo)">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="ميعاد الإرسال اليومي بتوقيت القاهرة"
            hint="البوت بيجهّز الرسالة في الساعة دي ويستنى موافقتك"
          >
            <Select
              value={String(form.send_hour_cairo)}
              onChange={(event) => patch({ send_hour_cairo: Number(event.target.value) })}
            >
              {HOUR_OPTIONS.map((hour) => (
                <option key={hour} value={hour}>
                  {arabicHourLabel(hour)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="ساعة التذكير الصباحي (لو مفعّل)" hint="6 = 6 الصبح">
            <Input
              type="number"
              min={0}
              max={23}
              value={form.morning_send_hour}
              onChange={(event) => patch({ morning_send_hour: Number(event.target.value) })}
            />
          </Field>
        </div>
        <p className="mt-2 rounded-xl bg-amber-50 p-3 text-xs leading-6 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          البوت بيشتغل أوتوماتيك في الساعة المختارة بتوقيت القاهرة (صيفي وشتوي تلقائياً)، وبيجهّز الرسالة
          في حدود الدقيقة 07 من الساعة دي. الإرسال للجروب مش بيحصل في الوقت ده: الرسالة بتستنى موافقتك في
          تاب «الموافقات»، ومش بتوصل الجروب غير لما تدوس «اعتماد».
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Toggle
            checked={form.evening_enabled}
            onChange={(next) => patch({ evening_enabled: next })}
            label="تذكير المساء شغال"
            hint={`بكرة الساعة ${arabicHourLabel(form.send_hour_cairo)}`}
          />
          <Toggle
            checked={form.morning_enabled}
            onChange={(next) => patch({ morning_enabled: next })}
            label="تذكير الصباح شغال"
            hint={`النهاردة الساعة ${form.morning_send_hour}:00`}
          />
          <Toggle
            checked={form.send_empty_day}
            onChange={(next) => patch({ send_empty_day: next })}
            label="ابعت حتى لو اليوم فاضي"
          />
          <Toggle
            checked={form.show_exam_countdowns}
            onChange={(next) => patch({ show_exam_countdowns: next })}
            label="عدّاد الامتحانات في الرسالة"
          />
          <Toggle
            checked={form.public_view_enabled}
            onChange={(next) => patch({ public_view_enabled: next })}
            label="صفحة الأسبوع العامة"
            hint="/week — أسامي بس، من غير أرقام"
          />
        </div>
        <div className="mt-3">
          <Button onClick={() => void save()} disabled={busy}>
            حفظ الإعدادات
          </Button>
        </div>
      </Card>

      <Card>
        <MessagePreview
          text={preview.text}
          mentions={preview.mentions}
          title="انسخ رسالة بكرة"
          subtitle={`${formatArabicDate(tomorrow)} — نفس الكلام اللي البوت هيبعته بالحرف؛ انسخه وابعته بنفسك لو رقم البوت اتقفل.`}
        />
      </Card>

      <Card title="صفحة الأسبوع العامة" subtitle="اللينك اللي بيتحط في آخر الرسالة">
        {publicLink ? (
          <a href={publicLink} target="_blank" rel="noreferrer" className="break-all text-sm text-brand-700 underline dark:text-brand-300">
            {publicLink}
          </a>
        ) : (
          <Empty>الصفحة العامة مقفولة أو مفيش رابط متظبط.</Empty>
        )}
      </Card>

      {triggerSendUrl && (
        <Card title="إرسال يدوي فوري" subtitle="بيشتغل لو ظبطت Supabase Edge Function">
          <Button variant="subtle" onClick={() => void triggerSend()} disabled={busy}>
            ابعت التذكير دلوقتي
          </Button>
        </Card>
      )}

      <Card title="آخر 30 إرسال" subtitle="من send_log">
        {data.sendLog.length === 0 ? (
          <Empty>لسه مفيش إرسال.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="p-1 text-start">النوع</th>
                  <th className="p-1 text-start">اليوم</th>
                  <th className="p-1 text-start">الحالة</th>
                  <th className="p-1 text-start">الوقت</th>
                  <th className="p-1 text-start">ملاحظة</th>
                </tr>
              </thead>
              <tbody>
                {data.sendLog.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="p-1">{row.run_type}</td>
                    <td className="p-1">{row.target_date}</td>
                    <td className="p-1">
                      <Badge tone={row.status === 'sent' ? 'green' : row.status === 'failed' ? 'rose' : 'amber'}>
                        {row.status}
                      </Badge>
                    </td>
                    <td className="p-1" dir="ltr">
                      {formatStamp(row.created_at)}
                    </td>
                    <td className="p-1 text-slate-500">{row.error ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
