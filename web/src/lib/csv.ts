/**
 * Tiny CSV parser + the three import mappers. No dependency, and it handles
 * quoted fields, escaped quotes, CRLF and a UTF-8 BOM (Excel loves all four).
 */

export type CsvRow = string[];

export function parseCsv(text: string): CsvRow[] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: CsvRow[] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (quoted) {
      if (char === '"') {
        if (clean[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field.trim());
      field = '';
    } else if (char === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  row.push(field.trim());
  rows.push(row);

  return rows.filter((line) => line.some((cell) => cell !== ''));
}

export interface ImportError {
  row: number;
  message: string;
}

const CATEGORIES = [
  'clinical_round',
  'lecture',
  'practical',
  'assignment',
  'exam',
  'bring_item',
  'other',
] as const;

export type ImportCategory = (typeof CATEGORIES)[number];

export interface ScheduleImportRow {
  task_date: string;
  title: string;
  subject_key: string | null;
  category: ImportCategory;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  details: string | null;
  needs_case_prep: boolean;
}

export interface MemberImportRow {
  name: string;
  phone: string | null;
}

export interface ExamImportRow {
  title: string;
  exam_date: string;
  show_in_reminder: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{1,2}:\d{2}$/;

function normalizeTime(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!TIME_RE.test(trimmed)) return null;
  const [hour, minute] = trimmed.split(':');
  return `${String(Number(hour)).padStart(2, '0')}:${minute}`;
}

function truthy(value: string): boolean {
  return ['1', 'true', 'yes', 'نعم', 'صح'].includes(value.trim().toLowerCase());
}

/** Accepts either a JSON array or a CSV with a header row. */
export function parseScheduleInput(text: string): { rows: ScheduleImportRow[]; errors: ImportError[] } {
  const trimmed = text.trim();
  const errors: ImportError[] = [];
  const rows: ScheduleImportRow[] = [];

  if (trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { rows, errors: [{ row: 0, message: 'ملف JSON فيه خطأ في الصيغة.' }] };
    }
    if (!Array.isArray(parsed)) {
      return { rows, errors: [{ row: 0, message: 'لازم يكون الملف قائمة [ ... ].' }] };
    }
    parsed.forEach((item, index) => {
      const record = item as Record<string, unknown>;
      const date = String(record.date ?? '').trim();
      const title = String(record.title ?? '').trim();
      const category = String(record.category ?? 'other').trim() as ImportCategory;
      if (!DATE_RE.test(date)) errors.push({ row: index + 1, message: `تاريخ غير صحيح: "${date}"` });
      if (!title) errors.push({ row: index + 1, message: 'العنوان مطلوب.' });
      if (!CATEGORIES.includes(category)) {
        errors.push({ row: index + 1, message: `نوع غير معروف: "${category}"` });
      }
      rows.push({
        task_date: date,
        title,
        subject_key: record.subject_key ? String(record.subject_key).trim() : null,
        category: CATEGORIES.includes(category) ? category : 'other',
        start_time: normalizeTime(String(record.start_time ?? '')),
        end_time: normalizeTime(String(record.end_time ?? '')),
        location: record.location ? String(record.location).trim() : null,
        details: record.details ? String(record.details).trim() : null,
        needs_case_prep: Boolean(record.needs_case_prep),
      });
    });
    return { rows, errors };
  }

  const table = parseCsv(trimmed);
  if (table.length === 0) return { rows, errors: [{ row: 0, message: 'الملف فاضي.' }] };
  const header = table[0]!.map((cell) => cell.toLowerCase());
  const required = ['date', 'title', 'category'];
  const missing = required.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    return {
      rows,
      errors: [{ row: 1, message: `صف العناوين لازم يحتوي على: ${required.join(', ')}` }],
    };
  }
  const columnIndex = (name: string): number => header.indexOf(name);

  for (let index = 1; index < table.length; index += 1) {
    const line = table[index]!;
    const date = line[columnIndex('date')] ?? '';
    const title = line[columnIndex('title')] ?? '';
    const category = (line[columnIndex('category')] ?? 'other') as ImportCategory;
    if (!DATE_RE.test(date)) errors.push({ row: index + 1, message: `تاريخ غير صحيح: "${date}"` });
    if (!title) errors.push({ row: index + 1, message: 'العنوان مطلوب.' });
    if (!CATEGORIES.includes(category)) {
      errors.push({ row: index + 1, message: `نوع غير معروف: "${category}"` });
    }
    rows.push({
      task_date: date,
      title,
      subject_key: line[columnIndex('subject_key')] || null,
      category: CATEGORIES.includes(category) ? category : 'other',
      start_time: normalizeTime(line[columnIndex('start_time')] ?? ''),
      end_time: normalizeTime(line[columnIndex('end_time')] ?? ''),
      location: line[columnIndex('location')] || null,
      details: line[columnIndex('details')] || null,
      needs_case_prep: truthy(line[columnIndex('needs_case_prep')] ?? ''),
    });
  }
  return { rows, errors };
}

export function parseMembersInput(text: string): { rows: MemberImportRow[]; errors: ImportError[] } {
  const errors: ImportError[] = [];
  const rows: MemberImportRow[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

  lines.forEach((line, index) => {
    const cells = line.includes(',') ? parseCsv(line)[0] ?? [] : line.split(/\t/);
    const name = (cells[0] ?? '').trim();
    if (!name) {
      errors.push({ row: index + 1, message: 'اسم فاضي.' });
      return;
    }
    if (index === 0 && /^(name|الاسم)$/i.test(name)) return;
    const rawPhone = (cells[1] ?? '').trim();
    const phone = normalizePhone(rawPhone);
    if (rawPhone && !phone) {
      errors.push({ row: index + 1, message: `رقم غير صحيح: "${rawPhone}"` });
    }
    rows.push({ name, phone });
  });

  return { rows, errors };
}

export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (!digits) return null;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('20')) return digits;
  if (digits.startsWith('0')) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return digits;
}

export function parseExamsInput(text: string): { rows: ExamImportRow[]; errors: ImportError[] } {
  const trimmed = text.trim();
  const errors: ImportError[] = [];
  const rows: ExamImportRow[] = [];

  if (trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { rows, errors: [{ row: 0, message: 'ملف JSON فيه خطأ في الصيغة.' }] };
    }
    if (!Array.isArray(parsed)) return { rows, errors: [{ row: 0, message: 'لازم يكون الملف قائمة.' }] };
    parsed.forEach((item, index) => {
      const record = item as Record<string, unknown>;
      const title = String(record.title ?? '').trim();
      const date = String(record.exam_date ?? '').trim();
      if (!title) errors.push({ row: index + 1, message: 'اسم الامتحان مطلوب.' });
      if (!DATE_RE.test(date)) errors.push({ row: index + 1, message: `تاريخ غير صحيح: "${date}"` });
      rows.push({
        title,
        exam_date: date,
        show_in_reminder: record.show_in_reminder === undefined ? true : Boolean(record.show_in_reminder),
      });
    });
    return { rows, errors };
  }

  const table = parseCsv(trimmed);
  if (table.length === 0) return { rows, errors: [{ row: 0, message: 'الملف فاضي.' }] };
  const header = table[0]!.map((cell) => cell.toLowerCase());
  const titleIndex = header.indexOf('title');
  const dateIndex = header.indexOf('exam_date');
  if (titleIndex === -1 || dateIndex === -1) {
    return { rows, errors: [{ row: 1, message: 'صف العناوين لازم يحتوي على: title, exam_date' }] };
  }
  const showIndex = header.indexOf('show_in_reminder');

  for (let index = 1; index < table.length; index += 1) {
    const line = table[index]!;
    const title = line[titleIndex] ?? '';
    const date = line[dateIndex] ?? '';
    if (!title) errors.push({ row: index + 1, message: 'اسم الامتحان مطلوب.' });
    if (!DATE_RE.test(date)) errors.push({ row: index + 1, message: `تاريخ غير صحيح: "${date}"` });
    rows.push({
      title,
      exam_date: date,
      show_in_reminder: showIndex === -1 ? true : truthy(line[showIndex] ?? ''),
    });
  }
  return { rows, errors };
}
