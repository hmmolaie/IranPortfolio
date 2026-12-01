'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { getToken, clearSession, endServerSession, api, getUserRole, setUserRole, UserRole, touchSession, ensureAuthCookie, refreshSessionIfNeeded, sessionTimedOut, formatNum, formatRial } from '@/lib/api';
import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ToastProvider, useToast } from '@/components/Toast';
import { InstallAppPrompt } from '@/components/InstallAppPrompt';

type PageAccess = 'smartMoney' | 'fundamental';

const allLinks: Array<{
  href: string;
  label: string;
  adminOnly?: boolean;
  resellerOnly?: boolean;
  optionsMarket?: boolean;
  page?: PageAccess;
}> = [
  { href: '/dashboard', label: 'داشبورد' },
  { href: '/market', label: 'بازار سهام تهران' },
  { href: '/shareholders', label: 'سهامداران عمده' },
  { href: '/compare', label: 'مقایسه بازارها' },
  { href: '/gold', label: 'بازار طلای جهانی' },
  { href: '/options', label: 'بازار اختیار معامله', optionsMarket: true },
  { href: '/portfolios', label: 'سبدها' },
  { href: '/smart-money', label: 'پول هوشمند', page: 'smartMoney' },
  { href: '/fundamentals', label: 'پیشنهادهای بنیادی', page: 'fundamental' },
  { href: '/funds', label: 'صندوق‌ها', adminOnly: true },
  { href: '/lessons', label: 'درس‌آموخته‌ها', adminOnly: true },
  { href: '/macro', label: 'اقتصاد ایران' },
  { href: '/world', label: 'اقتصاد دنیا', adminOnly: true },
  { href: '/forex', label: 'آزمایش فارکس', adminOnly: true },
  { href: '/reseller', label: 'کاربران من', resellerOnly: true },
  { href: '/admin/users', label: 'مدیریت کاربران', adminOnly: true },
  { href: '/admin/telegram', label: 'اطلاع‌رسانی تلگرام', adminOnly: true },
  { href: '/admin/personal-digest', label: 'خبرنامهٔ شخصی', adminOnly: true },
  { href: '/admin/ai-cost', label: 'هزینه هوش مصنوعی', adminOnly: true },
  { href: '/admin/ai-history', label: 'سوابق هوش مصنوعی', adminOnly: true },
  { href: '/admin/data-health', label: 'سلامت داده', adminOnly: true },
  { href: '/admin/support', label: 'پشتیبانی', adminOnly: true },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [role, setRole] = useState<UserRole | null>(null);
  const [optionsAccess, setOptionsAccess] = useState(false);
  const [pageAccess, setPageAccess] = useState<Record<PageAccess, boolean>>({ smartMoney: false, fundamental: false });
  const [userLabel, setUserLabel] = useState('');
  const meLoaded = useRef(false);
  const isAuthPage = pathname === '/login' || pathname === '/login2' || pathname === '/register' || pathname === '/';

  useEffect(() => {
    const token = getToken();
    const hasToken = Boolean(token);
    setAuthed(hasToken);
    setReady(true);

    if (!isAuthPage && !hasToken) {
      router.replace('/');
      return;
    }

    if (!hasToken) {
      meLoaded.current = false;
      setRole(null);
      setOptionsAccess(false);
      setPageAccess({ smartMoney: false, fundamental: false });
      setUserLabel('');
      return;
    }

    const cached = getUserRole();
    if (cached) setRole(cached);
    ensureAuthCookie();
    if (meLoaded.current) return;
    let alive = true;
    api<{ role?: UserRole; email?: string; name?: string | null; optionsMarketAccess?: boolean; smartMoneyAccess?: boolean; fundamentalAccess?: boolean }>('/users/me')
      .then((u) => {
        if (!alive) return;
        if (u.role) {
          setUserRole(u.role);
          setRole(u.role);
        }
        setOptionsAccess(u.role === 'ADMIN' || Boolean(u.optionsMarketAccess));
        setPageAccess({
          smartMoney: u.role === 'ADMIN' || Boolean(u.smartMoneyAccess),
          fundamental: u.role === 'ADMIN' || Boolean(u.fundamentalAccess),
        });
        setUserLabel(u.name?.trim() || u.email || '');
        meLoaded.current = true;
      })
      .catch(() => {
        if (!alive) return;
        if (getToken()) {
          meLoaded.current = true;
          return;
        }
        meLoaded.current = false;
        setAuthed(false);
        setRole(null);
        setOptionsAccess(false);
        setPageAccess({ smartMoney: false, fundamental: false });
        setUserLabel('');
        if (!isAuthPage) router.replace('/');
      });
    return () => {
      alive = false;
    };
  }, [pathname, router, isAuthPage]);

  useEffect(() => {
    if (isAuthPage) return;

    function logoutIdle() {
      endServerSession();
      clearSession();
      setAuthed(false);
      setRole(null);
      setOptionsAccess(false);
      setPageAccess({ smartMoney: false, fundamental: false });
      setUserLabel('');
      router.replace('/');
    }

    function onActivity() {
      if (sessionTimedOut()) {
        logoutIdle();
        return;
      }
      touchSession();
      void refreshSessionIfNeeded();
    }

    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    for (const ev of events) {
      window.addEventListener(ev, onActivity, { passive: true });
    }

    const tick = window.setInterval(() => {
      if (sessionTimedOut()) {
        logoutIdle();
        return;
      }
      ensureAuthCookie();
      void refreshSessionIfNeeded();
    }, 5000);

    const onVis = () => {
      if (document.visibilityState === 'visible') onActivity();
    };
    document.addEventListener('visibilitychange', onVis);

    const onStorage = (e: StorageEvent) => {
      if (e.key === 'sabadyar_token' && !e.newValue) logoutIdle();
    };
    window.addEventListener('storage', onStorage);

    if (getToken()) {
      touchSession();
      void refreshSessionIfNeeded();
    }

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, onActivity);
      }
      window.clearInterval(tick);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('storage', onStorage);
    };
  }, [isAuthPage, router]);

  const links = allLinks.filter((l) => {
    if (l.adminOnly) return role === 'ADMIN';
    if (l.resellerOnly) return role === 'RESELLER';
    if (l.optionsMarket) return role === 'ADMIN' || optionsAccess;
    if (l.page) return role === 'ADMIN' || pageAccess[l.page];
    return true;
  });

  function logout() {
    endServerSession();
    clearSession();
    setAuthed(false);
    setRole(null);
    setOptionsAccess(false);
    setPageAccess({ smartMoney: false, fundamental: false });
    setUserLabel('');
    window.location.assign('/');
  }

  if (isAuthPage) {
    return (
      <ToastProvider>
        <main className="min-h-screen">{children}</main>
      </ToastProvider>
    );
  }

  if (!ready || !authed) {
    return (
      <ToastProvider>
        <main className="flex min-h-screen items-center justify-center text-navy-800/60">
          در حال بررسی ورود...
        </main>
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
        <aside className="border-b border-gold-400/25 bg-navy-900 text-white lg:border-b-0 lg:border-e lg:border-gold-400/20">
          <div className="border-b border-white/10 px-6 py-7">
            <Link href="/dashboard" className="block">
              <div className="text-2xl font-bold tracking-tight">پیپ</div>
              <div className="mt-1 text-[11px] leading-5 text-gold-400/90">
                بینش هوشمند سرمایه‌گذاری شخصی
              </div>
            </Link>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-4 lg:flex-col lg:overflow-visible">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className={clsx(
                  'whitespace-nowrap rounded-lg px-3 py-2.5 text-sm transition',
                  pathname.startsWith(l.href)
                    ? 'bg-white/15 text-white'
                    : 'text-white/70 hover:bg-white/10 hover:text-white',
                )}
              >
                {l.label}
              </Link>
            ))}
          </nav>
        </aside>
        <div className="min-w-0">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-900/8 bg-white/70 px-6 py-4 backdrop-blur">
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-navy-800/70">
                خروجی سایت مشاوره سرمایه‌گذاری رسمی نیست.
              </p>
              <AiQuotaChip />
            </div>
            <div className="flex items-center gap-3 text-sm">
              {userLabel && (
                <span className="max-w-[10rem] truncate font-medium text-navy-900" title={userLabel}>
                  {userLabel}
                </span>
              )}
              <Link
                href="/settings"
                className={clsx(
                  'rounded-lg px-2.5 py-1.5 transition',
                  pathname.startsWith('/settings')
                    ? 'bg-navy-900/10 font-medium text-navy-900'
                    : 'text-navy-800/65 hover:bg-navy-900/5 hover:text-navy-900',
                )}
              >
                تنظیمات
              </Link>
              <button
                type="button"
                onClick={logout}
                className="rounded-lg px-2.5 py-1.5 text-navy-800/55 transition hover:bg-navy-900/5 hover:text-navy-900"
              >
                خروج
              </button>
            </div>
          </header>
          <main className="px-4 py-8 sm:px-8">{children}</main>
          <InstallAppPrompt />
        </div>
      </div>
    </ToastProvider>
  );
}

type AiQuota = {
  limitTokens: number;
  unlimited: boolean;
  totalTokens: number;
  costRial: number;
};

type AiUsageHit = {
  sectionFa?: string;
  totalTokens?: number;
  costRial?: number;
};

function AiQuotaChip() {
  const toast = useToast();
  const [quota, setQuota] = useState<AiQuota | null>(null);

  const load = useCallback(() => {
    api<AiQuota>('/ai-usage/me')
      .then(setQuota)
      .catch(() => setQuota(null));
  }, []);

  useEffect(() => {
    load();
    function onHit(event: Event) {
      const hit = (event as CustomEvent<AiUsageHit>).detail;
      const tokens = formatNum(hit?.totalTokens ?? 0);
      const cost = formatRial(hit?.costRial ?? 0);
      const section = hit?.sectionFa?.trim();
      toast.info(section ? `${section}: ${tokens} توکن، ${cost}` : `${tokens} توکن، ${cost}`);
      load();
    }
    window.addEventListener('ai-usage', onHit);
    return () => window.removeEventListener('ai-usage', onHit);
  }, [load, toast]);

  if (!quota) return null;

  const used = formatNum(quota.totalTokens);
  const limit = quota.unlimited ? 'بدون سقف' : formatNum(quota.limitTokens);

  return (
    <span className="rounded-full bg-navy-900/5 px-3 py-1 text-xs text-navy-800">
      سهمیه مصرف‌شده: {used} توکن از {limit}
      <span className="mx-1 text-navy-800/40">·</span>
      هزینه: {formatRial(quota.costRial)}
    </span>
  );
}
