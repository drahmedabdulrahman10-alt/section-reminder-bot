import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Button, Card, ErrorNote, Field, Input } from '../components/ui';

export function Login() {
  const { signIn, error, session } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session) navigate('/', { replace: true });
  }, [session, navigate]);

  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await signIn(email.trim(), password);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
      <Card className="w-full max-w-sm" title="دخول المسؤولين" subtitle="إيميل وباسورد حساب الأدمن بتاع السكشن">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Field label="الإيميل">
            <Input
              type="email"
              dir="ltr"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </Field>
          <Field label="الباسورد">
            <Input
              type="password"
              dir="ltr"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </Field>
          {error && <ErrorNote>{error}</ErrorNote>}
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? 'بنحاول...' : 'دخول'}
          </Button>
        </form>
        <p className="mt-4 text-xs leading-6 text-slate-500 dark:text-slate-400">
          الحساب لازم يكون مضاف في جدول <code>admins</code>. راجع SETUP_AR.md لو أول مرة.
        </p>
      </Card>
    </div>
  );
}
