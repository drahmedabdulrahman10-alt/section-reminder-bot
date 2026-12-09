import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { DEFAULT_SETTINGS } from '@engine/types';
import type {
  DayOverrideRow,
  ExamRow,
  MemberRow,
  RotationAssignmentRow,
  RotationDataset,
  RotationMemberRow,
  RotationRow,
  SettingsRow,
  TaskRow,
} from '@engine/types';
import { supabase } from './supabase';

export interface SendLogRow {
  id: string;
  run_type: 'evening' | 'morning' | 'manual';
  target_date: string;
  status: 'sent' | 'skipped' | 'failed';
  message_text: string | null;
  error: string | null;
  created_at: string;
}

export interface AppData {
  members: MemberRow[];
  tasks: TaskRow[];
  rotations: RotationRow[];
  rotationMembers: RotationMemberRow[];
  assignments: RotationAssignmentRow[];
  dayOverrides: DayOverrideRow[];
  exams: ExamRow[];
  settings: SettingsRow;
  sendLog: SendLogRow[];
}

const EMPTY: AppData = {
  members: [],
  tasks: [],
  rotations: [],
  rotationMembers: [],
  assignments: [],
  dayOverrides: [],
  exams: [],
  settings: { ...DEFAULT_SETTINGS },
  sendLog: [],
};

interface DataValue extends AppData {
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  dataset: RotationDataset;
}

const DataContext = createContext<DataValue | null>(null);

/** PostgREST caps a response at 1000 rows, so page until a short page arrives. */
async function fetchAll<T>(
  table: string,
  order?: { column: string; ascending?: boolean },
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    let query = supabase.from(table).select('*').range(from, from + pageSize - 1);
    if (order) query = query.order(order.column, { ascending: order.ascending ?? true });
    const { data, error } = await query;
    if (error) throw new Error(`${table}: ${error.message}`);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [
        members,
        tasks,
        rotations,
        rotationMembers,
        assignments,
        dayOverrides,
        exams,
        settingsRow,
        sendLog,
      ] = await Promise.all([
        fetchAll<MemberRow>('members', { column: 'list_order' }),
        fetchAll<TaskRow>('tasks', { column: 'task_date' }),
        fetchAll<RotationRow>('rotations', { column: 'created_at' }),
        fetchAll<RotationMemberRow>('rotation_members', { column: 'position' }),
        fetchAll<RotationAssignmentRow>('rotation_assignments', { column: 'target_date' }),
        fetchAll<DayOverrideRow>('day_overrides', { column: 'override_date' }),
        fetchAll<ExamRow>('exams', { column: 'exam_date' }),
        supabase.from('settings').select('*').eq('id', 1).maybeSingle(),
        supabase
          .from('send_log')
          .select('id,run_type,target_date,status,message_text,error,created_at')
          .order('created_at', { ascending: false })
          .limit(30),
      ]);

      if (settingsRow.error) throw new Error(`settings: ${settingsRow.error.message}`);

      setData({
        members,
        tasks,
        rotations,
        rotationMembers,
        assignments,
        dayOverrides,
        exams,
        settings: { ...DEFAULT_SETTINGS, ...((settingsRow.data ?? {}) as Partial<SettingsRow>) },
        sendLog: (sendLog.data ?? []) as SendLogRow[],
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const dataset = useMemo<RotationDataset>(
    () => ({
      members: data.members,
      rotations: data.rotations,
      rotationMembers: data.rotationMembers,
      assignments: data.assignments,
      dayOverrides: data.dayOverrides,
    }),
    [data.members, data.rotations, data.rotationMembers, data.assignments, data.dayOverrides],
  );

  const value = useMemo<DataValue>(
    () => ({ ...data, loading, error, refresh, dataset }),
    [data, loading, error, refresh, dataset],
  );

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): DataValue {
  const value = useContext(DataContext);
  if (!value) throw new Error('useData must be used inside DataProvider');
  return value;
}
