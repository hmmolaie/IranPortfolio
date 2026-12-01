'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, formatNum, formatRial, getToken, getUserRole, setUserRole, UserRole } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { formatShamsiDate, formatShamsiDateTime } from '@/lib/shamsi-date';

type Macro = {
  inflationPct?: number | null;
  interestRatePct?: number | null;
  inflationAsOf?: string | null;
  interestRateAsOf?: string | null;
  usdIrr?: number | null;
  goldGramRial?: number | null;
  geoRiskScore?: number | null;
  summaryFa?: string | null;
  spotDateKey?: string | null;
  spotUpdatedAt?: string | null;
  sourceNoteFa?: string | null;
};

type NewsItem = {
  id: string;
  titleFa: string;
  summaryFa: string;
  marketImpactFa?: string | null;
  impactDirection?: string | null;
  relevanceScore?: number | null;
  sectorsFa?: string | null;
  xSourceHintFa?: string | null;
  category?: string | null;
  opportunityKind?: string | null;
  participateHowFa?: string | null;
  deadlineFa?: string | null;
  officialSourceFa?: string | null;
  isRetailActionable?: boolean | null;
};

type NewsBatch = {
  id: string;
  newsDateKey: string;
  summaryFa?: string | null;
  sourceNoteFa?: string | null;
  items: NewsItem[];
  createdAt: string;
};

type NewsListResponse = {
  todayKey: string;
  todayLabelFa: string;
  lastRefreshAt?: string | null;
  batches: NewsBatch[];
};

type MacroLesson = { id: string; titleFa: string; bodyFa: string; createdAt: string };

type MacroReport = {
  source: string;
  reportDateFa: string | null;
  reportKindFa: string | null;
  reportTitleFa: string | null;
  summaryFa: string;
  createdAt: string;
  lessons: MacroLesson[];
};

const DIRECTION_FA: Record<string, string> = {
  bullish: 'مثبت',
  bearish: 'منفی',
  neutral: 'خنثی',
  mixed: 'مختلط',
};

const DIRECTION_CLASS: Record<string, string> = {
  bullish: 'bg-emerald-100 text-emerald-800',
  bearish: 'bg-red-100 text-red-800',
  neutral: 'bg-navy-100 text-navy-800',
  mixed: 'bg-amber-100 text-amber-800',
};

const KIND_FA: Record<string, string> = {
  ipo: 'عرضه اولیه',
  auto_sale: 'ثبت‌نام خودرو',
  coin_auction: 'حراج سکه',
  fx_auction: 'حراج ارز',
  arbitrage: 'آربیتراژ',
  growth: 'بازار مستعد رشد',
  sukuk: 'اوراق / صکوک',
  housing: 'مسکن',
  fund: 'صندوق',
  deposit: 'گواهی سپرده',
  other: 'سایر فرصت‌ها',
};

function asOfLabel(iso?: string | null) {
  if (!iso) return null;
  const label = formatShamsiDate(iso);
  return label === '—' ? null : label;
}

function asSocialSource(text: string) {
  return text
    .replace(/شبکهٔ?\s*اجتماعی\s*X/gi, 'شبکه اجتماعی')
    .replace(/شبکهٔ?\s*X(\s*\(\s*توییتر\s*\))?/gi, 'شبکه اجتماعی')
    .replace(/فضای\s*X/gi, 'شبکه اجتماعی')
    .replace(/جستجوی\s*(زندهٔ?\s*)?X/gi, 'جستجوی شبکه اجتماعی')
    .replace(/\bTwitter\b/gi, 'شبکه اجتماعی')
    .replace(/توییتر/g, 'شبکه اجتماعی')
    .replace(/(^|[\s،,.؛:«»"])X(?=[\s،,.؛:»"]|$)/g, '$1شبکه اجتماعی');
}

function isOpportunity(item: NewsItem) {
  return item.category === 'opportunity' || Boolean(item.isRetailActionable);
}

function NewsCard({ item }: { item: NewsItem }) {
  const opp = isOpportunity(item);
  return (
    <article className="card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-base font-semibold">{asSocialSource(item.titleFa)}</h3>
        <div className="flex flex-wrap gap-2 text-xs">
          {opp && (
            <span className="rounded bg-gold-400/25 px-2 py-0.5 text-gold-500">
              {KIND_FA[item.opportunityKind ?? ''] ?? 'فرصت سرمایه‌گذاری'}
            </span>
          )}
          {item.impactDirection && (
            <span className={`rounded px-2 py-0.5 ${DIRECTION_CLASS[item.impactDirection] ?? 'bg-navy-50'}`}>
              {DIRECTION_FA[item.impactDirection] ?? item.impactDirection}
            </span>
          )}
          {item.relevanceScore != null && (
            <span className="rounded bg-navy-50 px-2 py-0.5">اهمیت: {formatNum(item.relevanceScore)}/۱۰</span>
          )}
        </div>
      </div>
      <p className="mt-2 text-sm leading-7 text-navy-800/80">{asSocialSource(item.summaryFa)}</p>
      {item.marketImpactFa && (
        <p className="mt-2 text-sm leading-7">
          <strong>{opp ? 'چرا فرصت است:' : 'اثر محتمل روی اقتصاد ایران:'}</strong>{' '}
          {asSocialSource(item.marketImpactFa)}
        </p>
      )}
      {item.participateHowFa && (
        <p className="mt-2 text-sm leading-7">
          <strong>چطور شرکت کنید:</strong> {item.participateHowFa}
        </p>
      )}
      {item.deadlineFa && (
        <p className="mt-1 text-sm leading-7">
          <strong>مهلت:</strong> {item.deadlineFa}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-navy-800/55">
        {item.xSourceHintFa && <span>{asSocialSource(item.xSourceHintFa)}</span>}
        {item.officialSourceFa && <span>منبع رسمی: {item.officialSourceFa}</span>}
        {item.sectorsFa && <span>بخش‌ها: {item.sectorsFa}</span>}
      </div>
    </article>
  );
}

export default function MacroPage() {
  const router = useRouter();
  const toast = useToast();
  const [role, setRole] = useState<UserRole | null>(null);
  const [macro, setMacro] = useState<Macro | null>(null);
  const [form, setForm] = useState({
    inflationPct: '',
    interestRatePct: '',
    usdIrr: '',
    geoRiskScore: '5',
    summaryFa: '',
  });
  const [saving, setSaving] = useState(false);
  const [spotBusy, setSpotBusy] = useState(false);
  const [data, setData] = useState<NewsListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [reports, setReports] = useState<MacroReport[] | null>(null);
  const [reportUrl, setReportUrl] = useState('');
  const [reportFile, setReportFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [ingesting, setIngesting] = useState(false);
  const isAdmin = role === 'ADMIN';

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    const cached = getUserRole();
    if (cached) setRole(cached);
    api<{ role?: UserRole }>('/users/me')
      .then((user) => {
        if (user.role) {
          setUserRole(user.role);
          setRole(user.role);
        }
      })
      .catch(() => undefined);
    api<Macro | null>('/macro/latest')
      .then((row) => {
        if (!row) return;
        setMacro(row);
        setForm({
          inflationPct: row.inflationPct?.toString() ?? '',
          interestRatePct: row.interestRatePct?.toString() ?? '',
          usdIrr: row.usdIrr?.toString() ?? '',
          geoRiskScore: row.geoRiskScore?.toString() ?? '5',
          summaryFa: row.summaryFa ?? '',
        });
      })
      .catch(() => undefined);
    load().catch(() => undefined);
    loadReports().catch(() => undefined);
  }, [router]);

  async function load() {
    const res = await api<NewsListResponse>('/news?days=21');
    setData(res);
  }

  async function loadReports() {
    const res = await api<MacroReport[]>('/news/macro-reports');
    setReports(res);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const usd = form.usdIrr.trim() ? Number(form.usdIrr.replace(/,/g, '')) : undefined;
      if (usd != null && (!Number.isFinite(usd) || usd <= 0)) {
        toast.error('نرخ دلار باید عدد مثبت باشد.');
        setSaving(false);
        return;
      }
      const saved = await api<Macro>('/macro', {
        method: 'PUT',
        body: JSON.stringify({
          inflationPct: form.inflationPct ? Number(form.inflationPct) : undefined,
          interestRatePct: form.interestRatePct ? Number(form.interestRatePct) : undefined,
          usdIrr: usd,
          geoRiskScore: Number(form.geoRiskScore),
          summaryFa: form.summaryFa || undefined,
        }),
      });
      setMacro(saved);
      setForm((prev) => ({ ...prev, usdIrr: saved.usdIrr?.toString() ?? prev.usdIrr }));
      toast.success(usd != null ? 'شرایط اقتصاد و نرخ دلار امروز ذخیره شد.' : 'شرایط اقتصاد ذخیره شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function refreshSpot() {
    setSpotBusy(true);
    try {
      await api('/prices/refresh', { method: 'POST' });
      const row = await api<Macro | null>('/macro/latest');
      if (row) {
        setMacro(row);
        setForm((prev) => ({ ...prev, usdIrr: row.usdIrr?.toString() ?? prev.usdIrr }));
      }
      toast.success('دلار و طلای ۱۸ عیار از بیت‌پین به‌روز شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSpotBusy(false);
    }
  }

  async function refresh() {
    setLoading(true);
    try {
      await api('/news/refresh', { method: 'POST' });
      await load();
      toast.success('اخبار و فرصت‌های امروز به‌روزرسانی و ذخیره شد.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function ingestReport() {
    if (!reportFile && !reportUrl.trim()) {
      toast.error('فایل PDF یا نشانی گزارش را وارد کنید.');
      return;
    }
    setIngesting(true);
    try {
      const body = new FormData();
      if (reportFile) body.append('file', reportFile);
      if (reportUrl.trim()) body.append('sourceUrl', reportUrl.trim());
      const res = await api<{ reportDateFa: string | null; reportKindFa: string; createdCount: number }>(
        '/news/macro-reports',
        { method: 'POST', body },
      );
      setReportFile(null);
      setFileKey((n) => n + 1);
      setReportUrl('');
      await loadReports();
      const date = res.reportDateFa ? ` تاریخ گزارش: ${res.reportDateFa}.` : '';
      toast.success(`${res.createdCount} درس از ${res.reportKindFa} به درس‌آموخته‌ها اضافه شد.${date}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setIngesting(false);
    }
  }

  const todayBatch = data?.batches.find((batch) => batch.newsDateKey === data.todayKey);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">اقتصاد ایران</h1>
          <p className="mt-2 text-navy-800/70">تورم، نرخ بهره، ارز، طلا، اخبار و گزارش‌های کلان</p>
        </div>
        <div className="flex flex-col items-start gap-2">
          <div className="flex flex-wrap gap-2">
            {isAdmin && (
              <button type="button" className="btn-primary" onClick={refreshSpot} disabled={spotBusy}>
                {spotBusy ? 'در حال به‌روزرسانی...' : 'به‌روزرسانی دلار و طلا'}
              </button>
            )}
            <Link href="/macro/prices" className="btn-secondary">
              روند قیمت دلار و طلا
            </Link>
          </div>
          <p className="text-xs text-navy-800/55">
            آخرین قیمت دلار و طلا:{' '}
            {macro?.spotUpdatedAt
              ? formatShamsiDateTime(macro.spotUpdatedAt)
              : macro?.spotDateKey
                ? formatShamsiDate(macro.spotDateKey)
                : '—'}
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="card">
          <div className="text-sm text-navy-800/50">تورم</div>
          <div className="mt-2 text-2xl font-semibold">{formatNum(macro?.inflationPct)}٪</div>
          {asOfLabel(macro?.inflationAsOf) && (
            <div className="mt-1 text-xs text-navy-800/45">آخرین ثبت: {asOfLabel(macro?.inflationAsOf)}</div>
          )}
        </div>
        <div className="card">
          <div className="text-sm text-navy-800/50">نرخ بهره</div>
          <div className="mt-2 text-2xl font-semibold">{formatNum(macro?.interestRatePct)}٪</div>
          {asOfLabel(macro?.interestRateAsOf) && (
            <div className="mt-1 text-xs text-navy-800/45">آخرین ثبت: {asOfLabel(macro?.interestRateAsOf)}</div>
          )}
        </div>
        <div className="card">
          <div className="text-sm text-navy-800/50">دلار آزاد (تتر)</div>
          <div className="mt-2 text-xl font-semibold leading-8">{macro?.usdIrr ? formatRial(macro.usdIrr) : '—'}</div>
          {macro?.spotDateKey && <div className="mt-1 text-xs text-navy-800/45">{formatShamsiDate(macro.spotDateKey)}</div>}
        </div>
        <div className="card">
          <div className="text-sm text-navy-800/50">طلای ۱۸ عیار (گرم)</div>
          <div className="mt-2 text-xl font-semibold leading-8">
            {macro?.goldGramRial ? formatRial(macro.goldGramRial) : '—'}
          </div>
          {macro?.spotDateKey && <div className="mt-1 text-xs text-navy-800/45">{formatShamsiDate(macro.spotDateKey)}</div>}
        </div>
        <div className="card">
          <div className="text-sm text-navy-800/50">ریسک ژئوپلیتیک</div>
          <div className="mt-2 text-2xl font-semibold">{formatNum(macro?.geoRiskScore)}/۱۰</div>
        </div>
      </div>
      {macro?.sourceNoteFa && <p className="text-xs text-navy-800/50">{macro.sourceNoteFa}</p>}
      {macro?.summaryFa && <p className="whitespace-pre-line text-sm leading-7 text-navy-800/80">{macro.summaryFa}</p>}

      {isAdmin && (
        <form onSubmit={save} className="card grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">تورم٪</label>
            <input className="input" value={form.inflationPct} onChange={(e) => setForm({ ...form, inflationPct: e.target.value })} />
          </div>
          <div>
            <label className="label">نرخ بهره٪</label>
            <input
              className="input"
              value={form.interestRatePct}
              onChange={(e) => setForm({ ...form, interestRatePct: e.target.value })}
            />
          </div>
          <div>
            <label className="label">نرخ دلار (ریال)</label>
            <input
              className="input"
              value={form.usdIrr}
              onChange={(e) => setForm({ ...form, usdIrr: e.target.value })}
              inputMode="numeric"
              dir="ltr"
              placeholder="مثلاً 850000"
            />
            <p className="mt-1 text-xs text-navy-800/50">
              برای قیمت بازار آزاد، دکمهٔ به‌روزرسانی دلار و طلا را بزنید. ذخیرهٔ دستی فقط در صورت نیاز.
            </p>
          </div>
          <div>
            <label className="label">امتیاز ریسک جنگ/ژئوپلیتیک (۱–۱۰)</label>
            <input className="input" value={form.geoRiskScore} onChange={(e) => setForm({ ...form, geoRiskScore: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="label">خلاصه شرایط</label>
            <textarea className="input min-h-24" value={form.summaryFa} onChange={(e) => setForm({ ...form, summaryFa: e.target.value })} />
          </div>
          <button className="btn-primary w-fit" disabled={saving}>
            {saving ? 'در حال ذخیره...' : 'ذخیره'}
          </button>
        </form>
      )}

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">اخبار</h2>
            {data?.todayKey && <p className="mt-1 text-sm text-navy-800/50">امروز: {formatShamsiDate(data.todayKey)}</p>}
          </div>
          <div className="flex flex-col items-start gap-1 sm:items-end">
            {isAdmin && (
              <button className="btn-primary" onClick={refresh} disabled={loading}>
                {loading ? 'در حال جستجوی شبکه اجتماعی...' : 'به‌روزرسانی اخبار'}
              </button>
            )}
            <p className="text-xs text-navy-800/50">
              آخرین به‌روزرسانی:{' '}
              {data?.lastRefreshAt ? formatShamsiDateTime(data.lastRefreshAt) : 'هنوز انجام نشده'}
            </p>
          </div>
        </div>

        {todayBatch?.summaryFa && (
          <section className="card">
            <h3 className="text-base font-semibold">خلاصه امروز</h3>
            <p className="mt-2 whitespace-pre-line leading-7 text-navy-800/80">{asSocialSource(todayBatch.summaryFa)}</p>
          </section>
        )}

        {!data && <p className="text-navy-800/60">در حال بارگذاری...</p>}
        {data && data.batches.length === 0 && (
          <p className="text-sm text-navy-800/60">
            {isAdmin
              ? 'هنوز خبری ثبت نشده. در ساعتی که مدیر گذاشته خودکار می‌آید؛ یا دکمه «به‌روزرسانی اخبار» را بزنید.'
              : 'هنوز خبری در سیستم ثبت نشده است. جمع‌آوری بعدی در ساعت تنظیم‌شده است.'}
          </p>
        )}

        {data?.batches.map((batch) => {
          const macros = batch.items.filter((item) => !isOpportunity(item)).slice(0, 7);
          const opportunities = batch.items.filter(isOpportunity).slice(0, 3);
          return (
            <section key={batch.id} className="space-y-4">
              <h3 className="text-lg font-semibold">{formatShamsiDate(batch.newsDateKey)}</h3>
              {batch.summaryFa && batch.newsDateKey !== data.todayKey && (
                <p className="whitespace-pre-line text-sm leading-7 text-navy-800/70">{asSocialSource(batch.summaryFa)}</p>
              )}
              {macros.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-navy-800/70">اثرگذار بر اقتصاد ایران</h4>
                  {macros.map((item) => (
                    <NewsCard key={item.id} item={item} />
                  ))}
                </div>
              )}
              {opportunities.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-navy-800/70">فرصت‌های سرمایه‌گذاری</h4>
                  {opportunities.map((item) => (
                    <NewsCard key={item.id} item={item} />
                  ))}
                </div>
              )}
              {macros.length === 0 && opportunities.length === 0 && (
                <p className="text-sm text-navy-800/50">خبری برای این روز ثبت نشده.</p>
              )}
            </section>
          );
        })}
      </section>

      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">دریافت گزارشات کلان اقتصادی</h2>
          <p className="mt-1 text-sm leading-7 text-navy-800/60">
            ترازنامهٔ بانک مرکزی، گزارش سازمان برنامه و بودجه، لایحهٔ بودجه یا گزارش شاپرک. مدل تاریخ گزارش، متغیرهای کلان و پیش‌بینی‌ها را استخراج می‌کند و به درس‌آموخته‌ها می‌افزاید.
          </p>
        </div>
        {isAdmin && (
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="block text-sm">
              <span className="mb-1 block text-navy-800/70">فایل PDF</span>
              <input
                key={fileKey}
                type="file"
                accept="application/pdf,.pdf"
                className="w-full text-sm"
                onChange={(e) => setReportFile(e.target.files?.[0] ?? null)}
                disabled={ingesting}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-navy-800/70">یا نشانی فایل</span>
              <input
                className="input w-full"
                dir="ltr"
                placeholder="https://..."
                value={reportUrl}
                onChange={(e) => setReportUrl(e.target.value)}
                disabled={ingesting}
              />
            </label>
            <button className="btn-primary" onClick={ingestReport} disabled={ingesting}>
              {ingesting ? 'در حال خواندن گزارش...' : 'استخراج و افزودن به درس‌ها'}
            </button>
          </div>
        )}
        {reports && reports.length === 0 && <p className="text-sm text-navy-800/55">هنوز گزارشی ثبت نشده است.</p>}
        {reports?.map((report) => (
          <article key={report.source} className="rounded-xl border border-navy-100 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="font-semibold">{report.reportTitleFa || report.reportKindFa || 'گزارش کلان'}</h3>
              <span className="text-xs text-navy-800/55">
                {report.reportDateFa ? `تاریخ گزارش: ${report.reportDateFa}` : 'تاریخ در گزارش پیدا نشد'}
              </span>
            </div>
            {report.reportKindFa && <p className="mt-1 text-xs text-navy-800/55">{report.reportKindFa}</p>}
            {report.summaryFa && (
              <p className="mt-2 whitespace-pre-line text-sm leading-7 text-navy-800/80">{report.summaryFa}</p>
            )}
            {report.lessons.length > 0 && (
              <ul className="mt-3 space-y-2">
                {report.lessons.map((lesson) => (
                  <li key={lesson.id} className="text-sm leading-7">
                    <strong>{lesson.titleFa}</strong>
                    <p className="whitespace-pre-line text-navy-800/75">{lesson.bodyFa}</p>
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
