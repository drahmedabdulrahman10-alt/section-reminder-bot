import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Button, Card, Spinner } from './components/ui';
import { AuthProvider, useAuth } from './lib/auth';
import { DataProvider } from './lib/data';
import { isConfigured } from './lib/supabase';
import { Approvals } from './pages/Approvals';
import { Exams } from './pages/Exams';
import { GroupMap } from './pages/GroupMap';
import { ImportData } from './pages/ImportData';
import { Login } from './pages/Login';
import { Members } from './pages/Members';
import { PublicWeek } from './pages/PublicWeek';
import { Rotations } from './pages/Rotations';
import { SettingsPage } from './pages/SettingsPage';
import { Tomorrow } from './pages/Tomorrow';
import { Week } from './pages/Week';

function SetupNeeded() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
      <Card
        className="max-w-lg"
        title="المفاتيح لسه مش متظبطة"
        subtitle="الموقع شغال، بس محتاج بيانات Supabase عشان يقرا الجدول"
      >
        <ol className="list-decimal space-y-2 pe-5 text-sm leading-7 text-slate-600 dark:text-slate-300">
          <li>
            اعمل ملف <code>.env</code> جوه فولدر <code>web</code> (أو حطهم في Vercel → Settings → Environment
            Variables).
          </li>
          <li>
            <code>VITE_SUPABASE_URL</code> = رابط المشروع من Supabase → Project Settings → API.
          </li>
          <li>
            <code>VITE_SUPABASE_ANON_KEY</code> = مفتاح <code>anon public</code> من نفس الصفحة.
          </li>
          <li>اعمل rebuild / redeploy.</li>
        </ol>
      </Card>
    </div>
  );
}

function NotAllowed() {
  const { signOut, session } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
      <Card className="max-w-md" title="الحساب ده مش أدمن" subtitle={session?.user.email ?? ''}>
        <p className="text-sm leading-7 text-slate-600 dark:text-slate-300">
          الحساب موجود، بس مش مضاف في جدول <code>admins</code>. ضيفه من Supabase → SQL Editor:
        </p>
        <pre dir="ltr" className="mt-3 overflow-x-auto rounded-xl bg-slate-900 p-3 text-xs text-slate-100">
{`insert into public.admins (user_id, display_name)
values ('${session?.user.id ?? '<user-id>'}', 'اسمك')
on conflict (user_id) do nothing;`}
        </pre>
        <Button className="mt-4" variant="subtle" onClick={() => void signOut()}>
          خروج
        </Button>
      </Card>
    </div>
  );
}

function AdminApp() {
  const { loading, session, isAdmin } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner label="بنشوف الجلسة..." />
      </div>
    );
  }
  if (!session) return <Login />;
  if (!isAdmin) return <NotAllowed />;

  return (
    <DataProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Tomorrow />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="calendar" element={<Week />} />
          <Route path="rotations" element={<Rotations />} />
          <Route path="exams" element={<Exams />} />
          <Route path="members" element={<Members />} />
          <Route path="group-map" element={<GroupMap />} />
          <Route path="import" element={<ImportData />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="login" element={<Navigate to="/" replace />} />
      </Routes>
    </DataProvider>
  );
}

export function App() {
  if (!isConfigured) return <SetupNeeded />;
  return (
    <AuthProvider>
      <Routes>
        <Route path="/week" element={<PublicWeek />} />
        <Route path="/*" element={<AdminApp />} />
      </Routes>
    </AuthProvider>
  );
}
