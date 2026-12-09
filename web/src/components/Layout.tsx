import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';

const NAV = [
  { to: '/', label: 'بكرة', icon: '📅' },
  { to: '/approvals', label: 'الموافقات', icon: '✅' },
  { to: '/calendar', label: 'الأسبوع', icon: '🗓️' },
  { to: '/rotations', label: 'الدور', icon: '🔁' },
  { to: '/exams', label: 'الامتحانات', icon: '⏳' },
  { to: '/members', label: 'الطلاب', icon: '👥' },
  { to: '/group-map', label: 'الأرقام', icon: '📱' },
  { to: '/import', label: 'استيراد', icon: '📥' },
  { to: '/settings', label: 'الإعدادات', icon: '⚙️' },
];

function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('theme', dark ? 'dark' : 'light');
    } catch {
      // ignore private mode
    }
  }, [dark]);

  return (
    <button
      type="button"
      onClick={() => setDark((value) => !value)}
      className="rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700"
      aria-label="تبديل الوضع الليلي"
    >
      {dark ? '☀️' : '🌙'}
    </button>
  );
}

export function Layout() {
  const { signOut, session } = useAuth();
  const { settings, error } = useData();

  return (
    <div className="min-h-screen pb-24 md:pb-0">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
              {settings.section_label || 'تذكير السكشن'}
            </p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {settings.group_name ? `جروب: ${settings.group_name}` : 'لسه مفيش جروب متحدد'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300"
              title={session?.user.email ?? ''}
            >
              خروج
            </button>
          </div>
        </div>

        <nav className="mx-auto hidden max-w-5xl gap-1 overflow-x-auto px-4 pb-2 md:flex">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}
            >
              <span aria-hidden>{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-4">
        {error && (
          <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
            {error}
          </p>
        )}
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t border-slate-200 bg-white/95 px-1 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 md:hidden">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              `flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg px-1 py-1 text-[11px] font-semibold ${
                isActive ? 'text-brand-700 dark:text-brand-300' : 'text-slate-500 dark:text-slate-400'
              }`
            }
          >
            <span aria-hidden className="text-lg leading-none">
              {item.icon}
            </span>
            <span className="truncate">{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
