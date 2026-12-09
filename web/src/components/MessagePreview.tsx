import { useState } from 'react';
import { copyText } from '../lib/clipboard';
import { Button } from './ui';

export function MessagePreview({
  text,
  mentions,
  title = 'معاينة رسالة واتساب',
  subtitle,
}: {
  text: string;
  mentions: string[];
  title?: string;
  subtitle?: string;
}) {
  const [copied, setCopied] = useState(false);

  const onCopy = async (): Promise<void> => {
    const ok = await copyText(text);
    setCopied(ok);
    window.setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">{title}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {subtitle ?? 'نفس الكلام اللي البوت هيبعته بالحرف — ابعته بنفسك لو رقم البوت اتقفل.'}
          </p>
        </div>
        <Button onClick={onCopy} variant={copied ? 'subtle' : 'primary'}>
          {copied ? '✅ اتنسخت' : '📋 انسخ الرسالة'}
        </Button>
      </div>

      <div className="rounded-2xl bg-[#e6ddd4] p-3 dark:bg-slate-800">
        <pre
          dir="rtl"
          className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[#f7f3ee] p-3 font-sans text-[13px] leading-7 text-slate-900 dark:bg-slate-900 dark:text-slate-100"
        >
          {text}
        </pre>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
        <span>{text.length} حرف</span>
        <span>{mentions.length} منشن</span>
        {text.length > 3000 && (
          <span className="text-amber-600">⚠️ الرسالة أطول من 3000 حرف وهتتقسم جزئين</span>
        )}
      </div>
    </div>
  );
}
