'use client';

import { FormEvent, Fragment, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ASSET_TYPE_LABELS_FA, AssetType, PortfolioStrategy, STRATEGY_LABELS_FA } from '@sabadyar/shared';
import { api, apiUrl, formatNum, formatRial, getToken } from '@/lib/api';
import { PortfolioPieChart } from '@/components/PortfolioPieChart';
import { ConfirmDeletePortfolioModal } from '@/components/ConfirmDeletePortfolioModal';
import { useToast } from '@/components/Toast';
import { formatShamsiDate, formatShamsiDateTime } from '@/lib/shamsi-date';
import { IntelligencePanel } from '@/components/IntelligencePanel';
import { WaitingOverlay } from '@/components/WaitingOverlay';
import { ImportGuide } from '@/components/ImportGuide';
import { DataFreshness } from '@/components/DataFreshness';
import { ProfileHint } from '@/components/ProfileHint';
import { PortfolioCodalEvents, PortfolioTrackRecord } from '@/components/PortfolioTrackRecord';
import { ApplyPreviewModal } from '@/components/ApplyPreviewModal';

type Item = {
  id: string;
  symbol: string;
  assetType: string;
  weightPct: number;
  quantity: number;
  amountRial: number;
  reasonFa: string;
  unitPrice?: number | null;
  avgBuyPrice?: number | null;
  lastPrice?: number | null;
  costBasisRial?: number | null;
  marketValueRial?: number | null;
  feeRial?: number | null;
  pnlRial?: number | null;
  stopLossPct?: number | null;
  takeProfitPct?: number | null;
  effectiveStopLossPct?: number | null;
  effectiveTakeProfitPct?: number | null;
  limitSignal?: 'take' | 'stop' | null;
};

type Snapshot = {
  id: string;
  kind: string;
  /** imported: سبدی که کاربر از دارایی‌های فعلی‌اش ثبت کرده */
  meta?: { imported?: boolean } | null;
  strategySummaryFa?: string | null;
  performancePct?: number | null;
  items: Item[];
  createdAt: string;
};

type Portfolio = {
  id: string;
  name: string;
  strategy: string;
  capitalRial: number;
  cashRial: number;
  createdAt: string;
  formedAt?: string;
  snapshots: Snapshot[];
  events: Array<{ id: string; type: string; noteFa?: string | null; createdAt: string }>;
};

type ChatMessage = {
  id: string;
  role: string;
  contentFa: string;
  createdAt: string;
};

type StrategyOption = {
  labelFa: string;
  strategySummaryFa: string;
  items: Array<{
    symbol: string;
    assetType: string;
    weightPct: number;
    reasonFa: string;
  }>;
};

type AnalysisSuggestion = {
  titleFa: string;
  bodyFa: string;
  priority?: string;
  action?: 'ADD' | 'INCREASE' | 'DECREASE' | 'REMOVE' | 'SET' | 'SKIP';
  symbol?: string;
  assetType?: string;
  quantity?: number;
  amountRial?: number;
  weightPct?: number;
};

type AnalysisResult = {
  score: number;
  summaryFa: string;
  strengthsFa: string[];
  weaknessesFa: string[];
  suggestions: AnalysisSuggestion[];
  analyzedAt: string;
};

type HedgeItem = {
  underlying: string;
  symbol: string;
  nameFa: string;
  sideFa: string;
  strike: number;
  premium: number;
  daysLeft: number;
  contracts: number;
  coverShares: number;
  coverPct: number;
  probabilityPct: number;
  costRial: number;
  reasonFa: string;
};

type HedgeResult = {
  noteFa: string;
  items: HedgeItem[];
  uncovered: string[];
};

const ADDABLE_TYPES = Object.values(AssetType);

/** پیشنهاد چند استراتژی فعلاً از UI پنهان است. */
const SHOW_MULTI_STRATEGY = false;

function parseUserNumber(raw: string): number | null {
  const normalized = raw
    .trim()
    .replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch)))
    .replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)))
    .replace(/,/g, '')
    .replace(/٫/g, '.');
  if (!normalized) return null;
  const n = Number(normalized);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

type HoldingEdit = { qty: string; amount: string; last: 'qty' | 'amount' };

export default function PortfolioDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const [p, setP] = useState<Portfolio | null>(null);
  const [busy, setBusy] = useState('');
  const [cashAmount, setCashAmount] = useState('100000000');

  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [strategies, setStrategies] = useState<StrategyOption[] | null>(null);
  const [strategiesBusy, setStrategiesBusy] = useState(false);

  const [newSymbol, setNewSymbol] = useState('');
  const [newAssetType, setNewAssetType] = useState<AssetType>(AssetType.STOCK);
  const [addBy, setAddBy] = useState<'qty' | 'amount'>('qty');
  const [newQty, setNewQty] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [edits, setEdits] = useState<Record<string, HoldingEdit>>({});
  const [limitEdits, setLimitEdits] = useState<Record<string, { stop: string; take: string }>>({});

  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [hedge, setHedge] = useState<HedgeResult | null>(null);
  const [appliedSuggestions, setAppliedSuggestions] = useState<number[]>([]);
  /** پیشرفت راهنمای سبد ثبت‌شده؛ فقط برای راحتی همین مرورگر نگه داشته می‌شود */
  const [guide, setGuide] = useState({ analyzed: false, rebalanced: false, closed: false });
  const guideKey = `sabadyar_import_guide_${id}`;

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(guideKey) ?? 'null') as typeof guide | null;
      if (saved) setGuide((g) => ({ ...g, ...saved }));
    } catch {
      /* بدون حافظهٔ مرورگر هم راهنما کار می‌کند */
    }
  }, [guideKey]);

  function markGuide(patch: Partial<typeof guide>) {
    setGuide((g) => {
      const next = { ...g, ...patch };
      try {
        localStorage.setItem(guideKey, JSON.stringify(next));
      } catch {
        /* بدون حافظهٔ مرورگر هم راهنما کار می‌کند */
      }
      return next;
    });
  }

  useEffect(() => {
    if (analysis && !guide.analyzed) markGuide({ analyzed: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis]);

  useEffect(() => {
    if (guide.rebalanced || !p) return;
    const done =
      appliedSuggestions.length > 0 || p.snapshots.some((s) => s.kind === 'REBALANCE' || s.kind === 'SUGGESTION');
    if (done) markGuide({ rebalanced: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, appliedSuggestions]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [previewApply, setPreviewApply] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [aiOn, setAiOn] = useState({ portfolio: true, llm: true });

  async function load() {
    const data = await api<Portfolio>(`/portfolios/${id}`);
    setP(data);
  }

  /** وزن٪ نمایشی: سهم مبلغ از کل ارزش تخصیص‌یافته سبد */
  function displayWeightPct(amountRial: number, totalRial: number) {
    if (!totalRial || totalRial <= 0) return 0;
    return Math.round((amountRial / totalRial) * 1000) / 10;
  }

  async function loadChat() {
    const messages = await api<ChatMessage[]>(`/portfolios/${id}/chat`);
    setChat(messages);
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    Promise.all([load(), loadChat()]).catch(() => router.replace('/portfolios'));
    api<{ role?: string; aiPortfolioEnabled?: boolean; llmEnabled?: boolean }>('/users/me')
      .then((u) => {
        const admin = u.role === 'ADMIN';
        const llm = admin || u.llmEnabled !== false;
        setAiOn({ portfolio: admin || (llm && u.aiPortfolioEnabled !== false), llm });
      })
      .catch(() => undefined);
  }, [id, router]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat]);

  useEffect(() => {
    if (busy !== 'suggest' && busy !== 'hedge') return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [busy]);

  async function run(action: string, path: string, body?: unknown) {
    setBusy(action);
    try {
      await api(path, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      await load();
      toast.success('انجام شد.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function addSymbol(e: FormEvent) {
    e.preventDefault();
    if (!newSymbol.trim()) return;
    const quantity = addBy === 'qty' ? parseUserNumber(newQty) : null;
    const amountRial = addBy === 'amount' ? parseUserNumber(newAmount) : null;
    if (addBy === 'qty' && quantity == null) {
      toast.error('تعداد سهم را وارد کنید.');
      return;
    }
    if (addBy === 'amount' && amountRial == null) {
      toast.error('مبلغ کل خرید را وارد کنید.');
      return;
    }
    setBusy('add');
    try {
      await api(`/portfolios/${id}/items`, {
        method: 'POST',
        body: JSON.stringify({
          symbol: newSymbol.trim(),
          assetType: newAssetType,
          ...(addBy === 'qty' ? { quantity } : { amountRial }),
        }),
      });
      setNewSymbol('');
      setNewQty('');
      setNewAmount('');
      await load();
      toast.success('نماد اضافه شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  function rowEdit(item: Item): HoldingEdit {
    return (
      edits[item.symbol] ?? {
        qty: String(item.quantity ?? ''),
        amount: String(item.amountRial ?? ''),
        last: 'qty',
      }
    );
  }

  function patchRowEdit(item: Item, patch: Partial<HoldingEdit>) {
    setEdits((prev) => ({
      ...prev,
      [item.symbol]: {
        ...(prev[item.symbol] ?? {
          qty: String(item.quantity ?? ''),
          amount: String(item.amountRial ?? ''),
          last: 'qty' as const,
        }),
        ...patch,
      },
    }));
  }

  async function saveHolding(item: Item) {
    const edit = rowEdit(item);
    const body =
      edit.last === 'qty'
        ? { quantity: parseUserNumber(edit.qty) }
        : { amountRial: parseUserNumber(edit.amount) };
    const value = edit.last === 'qty' ? body.quantity : body.amountRial;
    if (value == null) {
      toast.error(
        edit.last === 'qty' ? 'تعداد سهم را درست وارد کنید.' : 'مبلغ کل را درست وارد کنید.',
      );
      return;
    }
    setBusy(`edit:${item.symbol}`);
    try {
      await api(`/portfolios/${id}/items/${encodeURIComponent(item.symbol)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setEdits((prev) => {
        const next = { ...prev };
        delete next[item.symbol];
        return next;
      });
      await load();
      toast.success('موقعیت به‌روز شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  function limitValue(item: Item, side: 'stop' | 'take') {
    const draft = limitEdits[item.symbol];
    if (draft) return side === 'stop' ? draft.stop : draft.take;
    const stored = side === 'stop' ? item.stopLossPct : item.takeProfitPct;
    return stored != null ? String(stored) : '';
  }

  function patchLimit(item: Item, side: 'stop' | 'take', value: string) {
    const clean = value.replace(/[^\d.]/g, '');
    setLimitEdits((prev) => ({
      ...prev,
      [item.symbol]: {
        stop: side === 'stop' ? clean : prev[item.symbol]?.stop ?? limitValue(item, 'stop'),
        take: side === 'take' ? clean : prev[item.symbol]?.take ?? limitValue(item, 'take'),
      },
    }));
  }

  async function saveLimits(item: Item) {
    const parse = (raw: string) => {
      const text = raw.trim();
      if (!text) return null;
      const n = Number(text);
      return Number.isFinite(n) ? n : Number.NaN;
    };
    const stopLossPct = parse(limitValue(item, 'stop'));
    const takeProfitPct = parse(limitValue(item, 'take'));
    if (Number.isNaN(stopLossPct) || Number.isNaN(takeProfitPct)) {
      toast.error('حد سود و حد ضرر را درست وارد کنید.');
      return;
    }
    setBusy(`limit:${item.symbol}`);
    try {
      await api(`/portfolios/${id}/items/${encodeURIComponent(item.symbol)}/limits`, {
        method: 'PATCH',
        body: JSON.stringify({ stopLossPct, takeProfitPct }),
      });
      setLimitEdits((prev) => {
        const next = { ...prev };
        delete next[item.symbol];
        return next;
      });
      await load();
      toast.success('حد سود و حد ضرر ذخیره شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function removeSymbol(symbol: string) {
    if (!confirm(`نماد «${symbol}» از سبد حذف شود؟`)) return;
    setBusy('remove');
    try {
      await api(`/portfolios/${id}/items/${encodeURIComponent(symbol)}`, {
        method: 'DELETE',
      });
      await load();
      toast.success('نماد حذف شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function clearChat() {
    if (!confirm('گفتگوهای قبلی پاک شوند؟ (در سیستم باقی می‌مانند)')) return;
    setBusy('clearChat');
    try {
      await api(`/portfolios/${id}/chat`, { method: 'DELETE' });
      setChat([]);
      toast.success('گفتگوها پاک شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function clearEvents() {
    if (!confirm('رویدادها پاک شوند؟ (در سیستم باقی می‌مانند)')) return;
    setBusy('clearEvents');
    try {
      await api(`/portfolios/${id}/events`, { method: 'DELETE' });
      await load();
      toast.success('رویدادها پاک شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function suggestPortfolio() {
    setBusy('suggest');
    try {
      await api(`/portfolios/${id}/suggest`, { method: 'POST' });
      await load();
      toast.success('پیشنهاد سبد آماده شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function suggestHedge() {
    setBusy('hedge');
    try {
      const res = await api<HedgeResult>(`/portfolios/${id}/hedge`, { method: 'POST' });
      setHedge(res);
      toast.success(res.items.length ? 'پوشش ریسک آماده شد.' : res.noteFa);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function exportExcel() {
    setExporting(true);
    try {
      const token = getToken();
      const res = await fetch(apiUrl(`/portfolios/${id}/export`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('ساخت فایل Excel ناموفق بود.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `sabadyar-${p?.name ?? id}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setExporting(false);
    }
  }

  async function analyzePortfolio() {
    setBusy('analyze');
    setAnalysis(null);
    setAppliedSuggestions([]);
    try {
      const res = await api<AnalysisResult>(`/portfolios/${id}/analyze`, { method: 'POST' });
      setAnalysis(res);
      toast.success('آنالیز سبد انجام شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  function suggestionIsActionable(s: AnalysisSuggestion) {
    if (!s.action || s.action === 'SKIP' || !s.symbol?.trim()) return false;
    if (s.action === 'REMOVE') return true;
    return (
      (s.quantity != null && s.quantity > 0) ||
      (s.amountRial != null && s.amountRial > 0) ||
      (s.weightPct != null && s.weightPct > 0)
    );
  }

  async function applyAllSuggestions() {
    if (!analysis) return;
    const suggestions = analysis.suggestions.filter(suggestionIsActionable);
    if (!suggestions.length) {
      toast.error('پیشنهاد قابل نوشتن در سبد در این فهرست نیست.');
      return;
    }
    setBusy('rebalance');
    try {
      await api(`/portfolios/${id}/apply-suggestions`, {
        method: 'POST',
        body: JSON.stringify({ suggestions: analysis.suggestions }),
      });
      setAppliedSuggestions(
        analysis.suggestions.flatMap((item, index) => (suggestionIsActionable(item) ? [index] : [])),
      );
      await load();
      setPreviewApply(false);
      toast.success('پیشنهادها روی سبد اعمال شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function applyOneSuggestion(s: AnalysisSuggestion, index: number) {
    if (s.action === 'SKIP' || appliedSuggestions.includes(index)) return;
    setBusy(`apply-sugg:${index}`);
    try {
      await api(`/portfolios/${id}/apply-suggestion`, {
        method: 'POST',
        body: JSON.stringify({
          titleFa: s.titleFa,
          bodyFa: s.bodyFa,
          ...(s.priority ? { priority: s.priority } : {}),
          ...(s.action ? { action: s.action } : {}),
          ...(s.symbol ? { symbol: s.symbol } : {}),
          ...(s.assetType ? { assetType: s.assetType } : {}),
          ...(s.quantity != null ? { quantity: s.quantity } : {}),
          ...(s.amountRial != null ? { amountRial: s.amountRial } : {}),
          ...(s.weightPct != null ? { weightPct: s.weightPct } : {}),
        }),
      });
      setAppliedSuggestions((prev) => [...prev, index]);
      await load();
      toast.success('پیشنهاد روی سبد اعمال شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function deletePortfolio() {
    setDeleting(true);
    try {
      await api(`/portfolios/${id}`, { method: 'DELETE' });
      toast.success('سبد حذف شد.');
      router.replace('/portfolios');
    } catch (err) {
      toast.error((err as Error).message);
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  async function loadStrategies() {
    setStrategiesBusy(true);
    try {
      const out = await api<{ strategies: StrategyOption[] }>(
        `/portfolios/${id}/suggest-strategies`,
        { method: 'POST' },
      );
      setStrategies(out.strategies ?? []);
      toast.success('پیشنهادهای استراتژی آماده شد.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setStrategiesBusy(false);
    }
  }

  async function applyStrategy(s: StrategyOption) {
    setBusy('apply');
    try {
      await api(`/portfolios/${id}/apply-strategy`, {
        method: 'POST',
        body: JSON.stringify(s),
      });
      setStrategies(null);
      await load();
      toast.success('استراتژی انتخاب‌شده اعمال شد.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function sendChat(e: FormEvent) {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    setChatInput('');
    setChatBusy(true);
    try {
      await api<ChatMessage>(`/portfolios/${id}/chat`, {
        method: 'POST',
        body: JSON.stringify({ message: text }),
      });
      await loadChat();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setChatBusy(false);
    }
  }

  function onPickPhysical(type: AssetType) {
    setNewAssetType(type);
    if (type === AssetType.PHYSICAL_GOLD) setNewSymbol('PHYSICAL_GOLD');
    if (type === AssetType.PHYSICAL_USD) setNewSymbol('PHYSICAL_USD');
  }

  if (!p) return <p className="text-navy-800/60">در حال بارگذاری...</p>;
  const latest = p.snapshots[0];
  const itemsTotal = latest
    ? latest.items.reduce((s, i) => s + (i.marketValueRial ?? i.amountRial ?? 0), 0)
    : 0;
  const costBasisTotal = latest
    ? latest.items.reduce((s, i) => {
        const avg = i.avgBuyPrice ?? i.unitPrice;
        const cost = i.costBasisRial ?? (avg != null ? avg * i.quantity : 0);
        return s + (cost || 0);
      }, 0)
    : 0;
  const feeTotal = latest
    ? latest.items.reduce((s, i) => s + (i.feeRial ?? 0), 0)
    : 0;
  const pnlTotal = latest
    ? latest.items.reduce((s, i) => s + (i.pnlRial ?? 0), 0)
    : 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">{p.name}</h1>
          <p className="mt-1 text-sm text-navy-800/55">
            استراتژی{' '}
            {p.strategy in STRATEGY_LABELS_FA
              ? STRATEGY_LABELS_FA[p.strategy as PortfolioStrategy]
              : p.strategy}
            {' · '}
            تاریخ تشکیل سبد {formatShamsiDate(p.formedAt ?? p.createdAt, 'long')}
          </p>
          <p className="mt-2 text-navy-800/70">
            سرمایه {formatRial(p.capitalRial)} · نقد {formatRial(p.cashRial)}
            {latest && (
              <>
                {' '}
                · ارزش تخصیص‌یافته {formatRial(itemsTotal)}
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {aiOn.portfolio && (
          <button
            type="button"
            className="btn-primary"
            disabled={!!busy}
            onClick={() => void suggestPortfolio()}
          >
            {busy === 'suggest' ? 'در حال دریافت پیشنهاد' : 'پیشنهاد سبد با هوش مصنوعی'}
          </button>
          )}
          {aiOn.portfolio && (
          <button
            className="btn-primary"
            disabled={!!busy || !latest}
            onClick={analyzePortfolio}
          >
            {busy === 'analyze' ? '...' : 'آنالیز سبد جاری با AI'}
          </button>
          )}
          {SHOW_MULTI_STRATEGY && (
            <button
              className="btn-primary"
              disabled
              onClick={loadStrategies}
            >
              پیشنهاد چند استراتژی AI
            </button>
          )}
          {aiOn.portfolio && (
          <button
            className="btn-secondary"
            disabled={!!busy}
            onClick={() => run('monthly', `/portfolios/${id}/monthly-evaluate`)}
          >
            ارزیابی ماهانه
          </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={exporting || !latest}
            onClick={() => void exportExcel()}
          >
            {exporting ? '...' : 'خروجی Excel'}
          </button>
          <button
            type="button"
            className="inline-flex items-center justify-center rounded-lg border border-red-700/30 bg-white px-5 py-2.5 text-sm font-medium text-red-700 transition hover:bg-red-50"
            disabled={!!busy || deleting}
            onClick={() => setConfirmDelete(true)}
          >
            حذف سبد
          </button>
        </div>
      </div>
      <DataFreshness keys={['stockPrices', 'goldUsd', 'iranNews', 'worldMarkets', 'fundReportMonth']} />
      {aiOn.portfolio && <ProfileHint />}

      {busy === 'suggest' && (
        <WaitingOverlay
          title="در حال دریافت پیشنهاد"
          description="پیشنهاد سبد بر اساس پروفایل، قیمت طلا و دلار، درس‌آموخته‌ها و اخبار در حال ساخته شدن است. لطفاً این صفحه را نبندید."
          steps={[
            'خواندن پروفایل و استراتژی...',
            'جمع کردن طلا، دلار، تورم و نرخ بهره...',
            'مرور درس‌آموخته‌ها و اخبار ایران و دنیا...',
            'System One: تعیین سهم هر کلاس دارایی...',
            'غربال روزانه و سهم‌های خرید صندوق‌های برتر...',
            'System One: سنجیدن سهم‌ها، دسته‌به‌دسته...',
            'System One: انتخاب صندوق طلا و صندوق...',
            'چیدن ترکیب نهایی با قیمت روز...',
          ]}
        />
      )}
      {busy === 'hedge' && (
        <WaitingOverlay
          title="در حال دریافت پوشش ریسک"
          description="اختیار فروش سررسیدنشدهٔ سهم‌های همین سبد بررسی می‌شود. لطفاً این صفحه را نبندید."
          steps={[
            'خواندن سهم‌های سبد...',
            'جدا کردن اختیارهای سررسیدنشده...',
            'سنجیدن قیمت اعمال و پرمیوم...',
            'انتخاب پوشش برای سهم‌های موجود...',
          ]}
        />
      )}

      {aiOn.portfolio && !guide.closed && p.snapshots.some((s) => s.meta?.imported) && (
        <ImportGuide
          analyzed={guide.analyzed}
          rebalanced={guide.rebalanced}
          busy={busy}
          onAnalyze={() => void analyzePortfolio()}
          onRebalance={() => void run('rebalance', `/portfolios/${id}/rebalance`)}
          onClose={() => markGuide({ closed: true })}
        />
      )}

      <IntelligencePanel portfolioId={id} analysisScore={analysis?.score ?? null} />

      {analysis && (
        <section className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">نتیجه آنالیز AI</h2>
            <div className="flex items-baseline gap-2">
              <span className="text-4xl font-bold text-navy-900">
                {analysis.score.toLocaleString('fa-IR')}
              </span>
              <span className="text-sm text-navy-800/55">از ۱۰۰</span>
            </div>
          </div>
          <p className="leading-7 text-navy-800/85">{analysis.summaryFa}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold text-emerald-800">نقاط قوت</h3>
              <ul className="mt-2 list-disc space-y-1 pe-5 text-sm text-navy-800/80">
                {analysis.strengthsFa.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-red-800">نقاط ضعف</h3>
              <ul className="mt-2 list-disc space-y-1 pe-5 text-sm text-navy-800/80">
                {analysis.weaknessesFa.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          </div>
          {analysis.suggestions.length > 0 && (
            <div className="space-y-2 border-t border-navy-900/10 pt-4">
              <h3 className="text-sm font-semibold">پیشنهادهای بهبود</h3>
              {analysis.suggestions.map((s, i) => {
                const applied = appliedSuggestions.includes(i);
                const skip = !suggestionIsActionable(s);
                const rowBusy = busy === `apply-sugg:${i}`;
                return (
                  <article
                    key={i}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-lg bg-navy-50/80 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{s.titleFa}</div>
                      <p className="mt-1 text-sm leading-7 text-navy-800/75">{s.bodyFa}</p>
                    </div>
                    <button
                      type="button"
                      className="btn-primary shrink-0 px-3 py-1.5 text-xs"
                      disabled={!!busy || skip || applied || !latest}
                      title={
                        skip ? 'این مورد مقدار مشخصی برای نوشتن در سبد ندارد' : undefined
                      }
                      onClick={() => applyOneSuggestion(s, i)}
                    >
                      {rowBusy ? '...' : applied ? 'اعمال شد' : 'انجام شود'}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
          <div className="flex flex-col items-start gap-2 border-t border-navy-900/10 pt-4">
            <p className="text-sm text-navy-800/65">
              پیشنهادهای دارای مقدار مشخص، به ترتیب روی ترکیب فعلی سبد نوشته می‌شوند.
            </p>
            <button
              type="button"
              className="btn-primary"
              disabled={!!busy || !latest || !analysis.suggestions.some(suggestionIsActionable)}
              onClick={() => setPreviewApply(true)}
            >
              {busy === 'rebalance' ? '...' : 'بازچینش بر اساس این پیشنهادها'}
            </button>
          </div>
        </section>
      )}

      {SHOW_MULTI_STRATEGY && strategies && strategies.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold">استراتژی‌های پیشنهادی</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {strategies.map((s, idx) => (
              <article key={idx} className="card flex flex-col gap-3">
                <div>
                  <h3 className="font-semibold text-navy-900">{s.labelFa}</h3>
                  <p className="mt-2 text-sm leading-7 text-navy-800/80">{s.strategySummaryFa}</p>
                </div>
                <ul className="space-y-1 text-xs text-navy-800/70">
                  {s.items.slice(0, 6).map((i) => (
                    <li key={i.symbol}>
                      {i.symbol} — {formatNum(i.weightPct)}٪
                      {p.capitalRial > 0 && (
                        <span className="text-navy-800/45">
                          {' '}
                          (~{formatRial((i.weightPct / 100) * p.capitalRial)})
                        </span>
                      )}
                      {i.assetType === 'PHYSICAL_GOLD' || i.assetType === 'PHYSICAL_USD'
                        ? ` (${ASSET_TYPE_LABELS_FA[i.assetType as AssetType] ?? i.assetType})`
                        : ''}
                    </li>
                  ))}
                  {s.items.length > 6 && (
                    <li className="text-navy-800/50">+ {s.items.length - 6} نماد دیگر</li>
                  )}
                </ul>
                <button
                  className="btn-primary mt-auto w-fit"
                  disabled={!!busy}
                  onClick={() => applyStrategy(s)}
                >
                  انتخاب این استراتژی
                </button>
              </article>
            ))}
          </div>
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-navy-800/65">
              اگر به‌جای انتخاب یکی از کارت‌ها می‌خواهید سبد یک‌جا با AI بازچینش شود:
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {aiOn.portfolio && (
              <button
                type="button"
                className="btn-primary"
                disabled={!!busy || !latest}
                onClick={() => run('rebalance', `/portfolios/${id}/rebalance`)}
              >
                {busy === 'rebalance' ? '...' : 'بازچینش سبد'}
              </button>
              )}
              <button
                type="button"
                className="text-sm text-navy-800/60 hover:underline"
                onClick={() => setStrategies(null)}
              >
                بستن
              </button>
            </div>
          </div>
        </section>
      )}

      {latest && (
        <section className="card space-y-4">
          <div>
            <div className="text-xs text-navy-800/50">{latest.kind}</div>
            <h2 className="mt-1 text-lg font-semibold">استراتژی و چرایی</h2>
            <p className="mt-2 leading-7 text-navy-800/80">{latest.strategySummaryFa}</p>
            {latest.performancePct != null && (
              <p className="mt-2 text-sm">بازده برآوردی: {formatNum(latest.performancePct)}٪</p>
            )}
          </div>

          <div>
            <h3 className="mb-3 text-sm font-semibold">ترکیب سبد</h3>
            <PortfolioPieChart
              items={latest.items.map((i) => ({
                symbol: i.symbol,
                weightPct: displayWeightPct(i.marketValueRial ?? i.amountRial, itemsTotal),
              }))}
            />
          </div>

          <div className="overflow-x-auto">
            <p className="mb-3 text-xs leading-6 text-navy-800/60">
              در هر ردیف تعداد یا مبلغ را عوض کنید و ذخیره کنید. فیلد دیگر از آخرین قیمت دیتابیس حساب
              می‌شود. وزن٪ فقط نمایشی است. سود و زیان پس از کسر کارمزد خرید روی بهای تمام‌شده و
              کارمزد فروش روی ارزش روز است. حد سود و حد ضرر خالی یعنی همان درصد تنظیمات کاربر.
              ردیف سبز یعنی قیمت به حد سود رسیده و ردیف قرمز یعنی به حد ضرر رسیده؛ هر دو سیگنال فروش‌اند.
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-navy-900/10 text-start">
                  <th className="py-2 pe-2 font-medium">نماد</th>
                  <th className="py-2 pe-2 font-medium">نوع</th>
                  <th className="py-2 pe-2 font-medium">وزن٪</th>
                  <th className="w-[5.25rem] py-2 pe-2 font-medium">تعداد</th>
                  <th className="w-[6.75rem] py-2 pe-2 font-medium">مبلغ (ریال)</th>
                  <th className="py-2 pe-2 font-medium">میانگین خرید</th>
                  <th className="py-2 pe-2 font-medium">آخرین قیمت</th>
                  <th className="py-2 pe-2 font-medium">کارمزد</th>
                  <th className="py-2 pe-2 font-medium">سود/زیان</th>
                  <th className="w-[4.5rem] py-2 pe-2 font-medium">حد سود٪</th>
                  <th className="w-[4.5rem] py-2 font-medium">حد ضرر٪</th>
                </tr>
              </thead>
              <tbody>
                {latest.items.map((i) => {
                  const market = i.marketValueRial ?? i.amountRial;
                  const avg = i.avgBuyPrice ?? i.unitPrice ?? null;
                  const last = i.lastPrice ?? null;
                  const fee = i.feeRial ?? 0;
                  const pnl = i.pnlRial ?? (avg != null && last != null ? (last - avg) * i.quantity - fee : 0);
                  const edit = rowEdit(i);
                  const rowBusy = busy === `edit:${i.symbol}`;
                  const limitBusy = busy === `limit:${i.symbol}`;
                  const stock = i.assetType === AssetType.STOCK;
                  const rowTone =
                    i.limitSignal === 'take'
                      ? 'bg-emerald-50'
                      : i.limitSignal === 'stop'
                        ? 'bg-red-50'
                        : '';
                  return (
                    <Fragment key={i.id}>
                      <tr className={`align-top ${rowTone}`}>
                        <td className="py-2 pe-2 text-xs font-medium whitespace-nowrap">{i.symbol}</td>
                        <td className="py-2 pe-2 text-xs text-navy-800/60">
                          {ASSET_TYPE_LABELS_FA[i.assetType as AssetType] ?? i.assetType}
                        </td>
                        <td className="py-2 pe-2 text-xs tabular-nums text-navy-800/90">
                          {formatNum(displayWeightPct(market, itemsTotal))}٪
                        </td>
                        <td className="py-2 pe-2">
                          <input
                            className="input !w-[5.25rem] !px-2 !py-1 text-xs tabular-nums"
                            inputMode="decimal"
                            value={edit.qty}
                            disabled={!!busy}
                            onChange={(e) =>
                              patchRowEdit(i, { qty: e.target.value, last: 'qty' })
                            }
                            aria-label={`تعداد ${i.symbol}`}
                          />
                        </td>
                        <td className="py-2 pe-2">
                          <input
                            className="input !w-[6.75rem] !px-2 !py-1 text-xs tabular-nums"
                            inputMode="decimal"
                            value={edit.amount}
                            disabled={!!busy}
                            onChange={(e) =>
                              patchRowEdit(i, { amount: e.target.value, last: 'amount' })
                            }
                            aria-label={`مبلغ ${i.symbol}`}
                          />
                        </td>
                        <td className="py-2 pe-2 text-xs tabular-nums">
                          {avg != null ? formatRial(avg) : '—'}
                        </td>
                        <td className="py-2 pe-2 text-xs tabular-nums">
                          {last != null ? formatRial(last) : '—'}
                        </td>
                        <td className="py-2 pe-2 text-xs tabular-nums text-navy-800/80">{formatRial(fee)}</td>
                        <td
                          className={`py-2 text-xs tabular-nums font-medium ${
                            pnl > 0 ? 'text-emerald-800' : pnl < 0 ? 'text-red-700' : 'text-navy-800/70'
                          }`}
                        >
                          {formatRial(pnl)}
                        </td>
                        <td className="py-2 pe-2">
                          {stock ? (
                            <input
                              className="input !w-[4.25rem] !px-2 !py-1 text-xs tabular-nums"
                              dir="ltr"
                              inputMode="decimal"
                              value={limitValue(i, 'take')}
                              placeholder={String(i.effectiveTakeProfitPct ?? 20)}
                              disabled={!!busy}
                              onChange={(e) => patchLimit(i, 'take', e.target.value)}
                              aria-label={`حد سود ${i.symbol}`}
                            />
                          ) : (
                            <span className="text-xs text-navy-800/40">—</span>
                          )}
                        </td>
                        <td className="py-2">
                          {stock ? (
                            <input
                              className="input !w-[4.25rem] !px-2 !py-1 text-xs tabular-nums"
                              dir="ltr"
                              inputMode="decimal"
                              value={limitValue(i, 'stop')}
                              placeholder={String(i.effectiveStopLossPct ?? 20)}
                              disabled={!!busy}
                              onChange={(e) => patchLimit(i, 'stop', e.target.value)}
                              aria-label={`حد ضرر ${i.symbol}`}
                            />
                          ) : (
                            <span className="text-xs text-navy-800/40">—</span>
                          )}
                        </td>
                      </tr>
                      <tr className={`border-b border-navy-900/5 ${rowTone}`}>
                        <td colSpan={11} className="pb-2 pt-0">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                            <button
                              type="button"
                              className="text-xs text-navy-900 hover:underline disabled:opacity-40"
                              disabled={!!busy || !edits[i.symbol]}
                              onClick={() => saveHolding(i)}
                            >
                              {rowBusy ? '...' : 'ذخیره'}
                            </button>
                            {stock ? (
                              <button
                                type="button"
                                className="text-xs text-navy-900 hover:underline disabled:opacity-40"
                                disabled={!!busy}
                                onClick={() => saveLimits(i)}
                              >
                                {limitBusy ? '...' : 'ذخیره حد'}
                              </button>
                            ) : null}
                            <span className="text-[10px] text-navy-800/45">
                              {edit.last === 'qty' ? 'بر اساس تعداد' : 'بر اساس مبلغ'}
                            </span>
                            <button
                              type="button"
                              className="text-xs text-red-700 hover:underline"
                              disabled={!!busy}
                              onClick={() => removeSymbol(i.symbol)}
                            >
                              حذف
                            </button>
                          </div>
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-navy-900/15 bg-navy-50/60">
                  <td className="py-3 pe-2 font-semibold" colSpan={2}>
                    جمع
                  </td>
                  <td className="py-3 pe-2 font-semibold tabular-nums">
                    {itemsTotal > 0 ? `${formatNum(100)}٪` : '—'}
                  </td>
                  <td className="py-3 pe-2 font-semibold tabular-nums">
                    {formatNum(latest.items.reduce((s, i) => s + (i.quantity || 0), 0))}
                  </td>
                  <td className="py-3 pe-2 font-semibold tabular-nums">
                    {formatRial(
                      latest.items.reduce((s, i) => s + (i.amountRial || 0), 0),
                    )}
                  </td>
                  <td className="py-3 pe-2 font-semibold tabular-nums text-navy-900">
                    <div className="text-[10px] font-normal text-navy-800/45">بهای تمام‌شده</div>
                    {formatRial(costBasisTotal)}
                  </td>
                  <td className="py-3 pe-2 font-semibold tabular-nums text-navy-900">
                    <div className="text-[10px] font-normal text-navy-800/45">ارزش روز</div>
                    {formatRial(itemsTotal)}
                  </td>
                  <td className="py-3 pe-2 font-semibold tabular-nums text-navy-900">
                    {formatRial(feeTotal)}
                  </td>
                  <td
                    className={`py-3 font-semibold tabular-nums ${
                      pnlTotal > 0
                        ? 'text-emerald-800'
                        : pnlTotal < 0
                          ? 'text-red-700'
                          : 'text-navy-900'
                    }`}
                  >
                    {formatRial(pnlTotal)}
                  </td>
                  <td className="py-3 pe-2" />
                  <td className="py-3" />
                </tr>
              </tfoot>
            </table>
            <p className="mt-3 text-sm text-navy-800/70">
              سقف سرمایه: {formatRial(p.capitalRial)}
            </p>
          </div>

          <details className="border-t border-navy-900/10 pt-4">
            <summary className="cursor-pointer text-sm font-semibold text-navy-900">چرایی هر نماد</summary>
            <ul className="mt-3 grid gap-3">
              {latest.items.map((i) => (
                <li key={`why-${i.id}`} className="rounded-xl border border-navy-900/10 bg-white px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-navy-900">{i.symbol}</span>
                    <span className="text-xs text-navy-800/50">
                      {ASSET_TYPE_LABELS_FA[i.assetType as AssetType] ?? i.assetType}
                      {' · '}
                      {formatNum(displayWeightPct(i.marketValueRial ?? i.amountRial, itemsTotal))}٪
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-7 text-navy-800/80">
                    {i.reasonFa?.trim() || 'دلیلی برای این نماد ثبت نشده است.'}
                  </p>
                </li>
              ))}
            </ul>
          </details>

          <form
            onSubmit={addSymbol}
            className="grid gap-3 border-t border-navy-900/10 pt-4 sm:grid-cols-2 lg:grid-cols-5"
          >
            <div>
              <label className="label">نماد جدید</label>
              <input
                className="input"
                value={newSymbol}
                onChange={(e) => setNewSymbol(e.target.value)}
                placeholder="مثلاً شپنا یا PHYSICAL_GOLD"
                required
              />
            </div>
            <div>
              <label className="label">نوع دارایی</label>
              <select
                className="input"
                value={newAssetType}
                onChange={(e) => onPickPhysical(e.target.value as AssetType)}
              >
                {ADDABLE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {ASSET_TYPE_LABELS_FA[t]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">ورود با</label>
              <select
                className="input"
                value={addBy}
                onChange={(e) => setAddBy(e.target.value as 'qty' | 'amount')}
              >
                <option value="qty">تعداد سهم</option>
                <option value="amount">مبلغ کل (ریال)</option>
              </select>
            </div>
            <div>
              <label className="label">
                {addBy === 'qty' ? 'تعداد' : 'مبلغ کل (ریال)'}
              </label>
              <input
                className="input"
                inputMode="decimal"
                value={addBy === 'qty' ? newQty : newAmount}
                onChange={(e) =>
                  addBy === 'qty' ? setNewQty(e.target.value) : setNewAmount(e.target.value)
                }
                placeholder={addBy === 'qty' ? 'مثلاً ۱۰۰' : 'مثلاً ۵۰۰۰۰۰۰۰'}
                required
              />
            </div>
            <div className="flex items-end">
              <button type="submit" className="btn-primary w-full" disabled={!!busy || !latest}>
                {busy === 'add' ? '...' : 'افزودن به سبد'}
              </button>
            </div>
            <p className="text-xs leading-6 text-navy-800/55 sm:col-span-2 lg:col-span-5">
              یکی از تعداد یا مبلغ را بدهید؛ دیگری از آخرین قیمت دیتابیس حساب می‌شود. وزن٪ لازم نیست.
            </p>
          </form>
        </section>
      )}

      {latest && (
        <section className="card space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">پوشش ریسک</h2>
              <p className="mt-1 text-sm leading-7 text-navy-800/65">
                برای سهم‌هایی که اختیار فروش سررسیدنشده دارند، پوشش پیشنهاد می‌شود. این پیشنهاد به سبد اضافه نمی‌شود.
              </p>
            </div>
            {aiOn.portfolio && (
              <button
                type="button"
                className="btn-primary"
                disabled={!!busy}
                onClick={() => void suggestHedge()}
              >
                {busy === 'hedge' ? 'در حال دریافت پوشش' : 'پیشنهاد پوشش ریسک'}
              </button>
            )}
          </div>
          {hedge && (
            <div className="space-y-3">
              <p className="text-sm leading-7 text-navy-800/80">{hedge.noteFa}</p>
              {hedge.uncovered.length > 0 && (
                <p className="text-sm leading-7 text-navy-800/60">
                  بدون اختیار فروش سررسیدنشده: {hedge.uncovered.join('، ')}
                </p>
              )}
              {hedge.items.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-navy-900/10 text-start">
                        <th className="py-2 pe-2 font-medium">سهم</th>
                        <th className="py-2 pe-2 font-medium">اختیار فروش</th>
                        <th className="py-2 pe-2 font-medium">اعمال</th>
                        <th className="py-2 pe-2 font-medium">پرمیوم</th>
                        <th className="py-2 pe-2 font-medium">روز مانده</th>
                        <th className="py-2 pe-2 font-medium">احتمال</th>
                        <th className="py-2 pe-2 font-medium">پوشش سهم</th>
                        <th className="py-2 pe-2 font-medium">قرارداد</th>
                        <th className="py-2 font-medium">هزینه</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hedge.items.map((item) => (
                        <tr key={`${item.underlying}-${item.symbol}`} className="border-b border-navy-900/5">
                          <td className="py-2 pe-2 font-medium">{item.underlying}</td>
                          <td className="py-2 pe-2">{item.symbol}</td>
                          <td className="py-2 pe-2 tabular-nums">{formatRial(item.strike)}</td>
                          <td className="py-2 pe-2 tabular-nums">{formatRial(item.premium)}</td>
                          <td className="py-2 pe-2 tabular-nums">{formatNum(item.daysLeft)}</td>
                          <td className="py-2 pe-2 tabular-nums">{formatNum(item.probabilityPct)}٪</td>
                          <td className="py-2 pe-2 tabular-nums">
                            {formatNum(item.coverShares)}
                            <span className="text-navy-800/50"> ({formatNum(item.coverPct)}٪)</span>
                          </td>
                          <td className="py-2 pe-2 tabular-nums">{formatNum(item.contracts)}</td>
                          <td className="py-2 tabular-nums">{formatRial(item.costRial)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {hedge.items.length > 0 && (
                <ul className="grid gap-2">
                  {hedge.items.map((item) => (
                    <li key={`why-${item.underlying}-${item.symbol}`} className="text-sm leading-7 text-navy-800/75">
                      <span className="font-medium text-navy-900">{item.symbol}</span>
                      {' · '}
                      {item.reasonFa}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}

      {aiOn.llm && <section className="card flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">گفتگو دربارهٔ سبد</h2>
            <p className="mt-1 text-sm text-navy-800/60">
              دربارهٔ ترکیب سبد، محدودیت‌ها، و وضعیت سهام یا دلار و طلا بپرسید — حتی اگر آن نماد الان در
              سبد نباشد. قیمت از دیتابیس خوانده می‌شود و ترجیحات شما ذخیره می‌گردد.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary text-xs"
            disabled={!!busy || chat.length === 0}
            onClick={clearChat}
          >
            {busy === 'clearChat' ? '...' : 'پاک کردن گفتگوها'}
          </button>
        </div>
        <div className="max-h-80 space-y-3 overflow-y-auto rounded-lg bg-navy-50/60 p-4">
          {chat.length === 0 && (
            <p className="text-sm text-navy-800/50">
              هنوز پیامی نیست. مثلاً بپرسید: «وضعیت شپنا چطور است؟» یا «دلار و طلا امروز چه قیمتی دارند؟»
            </p>
          )}
          {chat.map((m) => (
            <div
              key={m.id}
              className={`rounded-lg px-3 py-2 text-sm leading-7 ${
                m.role === 'user'
                  ? 'ms-8 bg-white text-navy-900'
                  : 'me-8 bg-navy-900/90 text-white'
              }`}
            >
              {m.contentFa}
            </div>
          ))}
          <div ref={chatEndRef} />
        </div>
        <form onSubmit={sendChat} className="flex gap-2">
          <input
            className="input flex-1"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="مثلاً وضعیت شپنا، دلار یا طلا..."
            disabled={chatBusy}
          />
          <button type="submit" className="btn-primary" disabled={chatBusy || !chatInput.trim()}>
            {chatBusy ? '...' : 'ارسال'}
          </button>
        </form>
      </section>}

      <section className="card grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-1">
          <label className="label">مبلغ (ریال)</label>
          <input className="input" value={cashAmount} onChange={(e) => setCashAmount(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
          <button
            className="btn-secondary"
            onClick={() =>
              run('deposit', `/portfolios/${id}/cash`, {
                type: 'DEPOSIT_CASH',
                amountRial: Number(cashAmount),
              })
            }
          >
            {aiOn.portfolio ? 'واریز نقد + بازچینش' : 'واریز نقد'}
          </button>
          <button
            className="btn-secondary"
            onClick={() =>
              run('sell', `/portfolios/${id}/cash`, {
                type: 'SELL',
                amountRial: Number(cashAmount),
                symbol: latest?.items[0]?.symbol,
              })
            }
          >
            {aiOn.portfolio ? 'ثبت فروش + بازچینش' : 'ثبت فروش'}
          </button>
        </div>
      </section>

      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">رویدادها</h2>
          <button
            type="button"
            className="btn-secondary text-xs"
            disabled={!!busy || p.events.length === 0}
            onClick={clearEvents}
          >
            {busy === 'clearEvents' ? '...' : 'پاک کردن رویدادها'}
          </button>
        </div>
        <ul className="mt-3 space-y-2 text-sm">
          {p.events.map((e) => (
            <li key={e.id} className="flex justify-between gap-4 border-b border-navy-900/5 py-2">
              <span>{e.noteFa ?? e.type}</span>
              <span className="text-navy-800/50">
                {formatShamsiDateTime(e.createdAt)}
              </span>
            </li>
          ))}
          {p.events.length === 0 && <li className="text-navy-800/50">رویدادی ثبت نشده</li>}
        </ul>
      </section>

      <PortfolioTrackRecord portfolioId={id} />
      <PortfolioCodalEvents portfolioId={id} />

      {previewApply && analysis && latest && (
        <ApplyPreviewModal
          suggestions={analysis.suggestions.filter(suggestionIsActionable)}
          holdings={latest.items}
          capitalRial={p.capitalRial}
          busy={busy === 'rebalance'}
          onCancel={() => setPreviewApply(false)}
          onConfirm={() => void applyAllSuggestions()}
        />
      )}

      {confirmDelete && (
        <ConfirmDeletePortfolioModal
          portfolioName={p.name}
          busy={deleting}
          onCancel={() => !deleting && setConfirmDelete(false)}
          onConfirm={deletePortfolio}
        />
      )}
    </div>
  );
}
