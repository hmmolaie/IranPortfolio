'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { adminApiErrorText, api, getToken } from '@/lib/api';
import { TelegramBotLink } from '@/components/TelegramBotLink';
import { useToast } from '@/components/Toast';
import { WebAuthnSettings } from '@/components/WebAuthnSettings';
import { OnlineUsersPanel } from '@/components/OnlineUsersPanel';
import { WalletAdminPanel, WalletPanel } from './wallet-panel';
import { CodalSyncPanel } from './codal-sync-panel';
import { NewsIngestPanel } from './news-ingest-panel';
import { formatShamsiDate, formatShamsiDateTime } from '@/lib/shamsi-date';

type ProviderId = 'openrouter' | 'openai' | 'custom';

type FundDefinition = {
  id: string;
  nameFa: string;
  symbolCode?: string | null;
  description?: string | null;
  websiteUrl?: string | null;
  isActive: boolean;
};

type LlmPrompt = {
  purpose: string;
  labelFa: string;
  descriptionFa: string;
  systemPrompt: string;
  defaultSystemPrompt: string;
  isCustom: boolean;
};

type SettingsTab =
  | 'profile'
  | 'password'
  | 'webauthn'
  | 'funds'
  | 'prompts'
  | 'llm'
  | 'llmErrors'
  | 'spotPrices'
  | 'worldApis'
  | 'iranMarketApi'
  | 'refreshTimes'
  | 'codalSync'
  | 'newsIngest'
  | 'telegramAssistant'
  | 'mobileLogin'
  | 'onlineUsers'
  | 'fees'
  | 'wallet'
  | 'walletAdmin';

const TABS: { id: SettingsTab; label: string; adminOnly?: boolean }[] = [
  { id: 'profile', label: 'پروفایل' },
  { id: 'password', label: 'تغییر رمز عبور' },
  { id: 'webauthn', label: 'اثر انگشت و چهره' },
  { id: 'wallet', label: 'کیف پول' },
  { id: 'funds', label: 'صندوق‌ها', adminOnly: true },
  { id: 'prompts', label: 'پرامپت‌ها', adminOnly: true },
  { id: 'llm', label: 'API مدل زبانی', adminOnly: true },
  { id: 'llmErrors', label: 'خطاهای مشاهده شده', adminOnly: true },
  { id: 'spotPrices', label: 'API قیمت لحظه‌ای دلار و طلا', adminOnly: true },
  { id: 'worldApis', label: 'API اقتصاد دنیا', adminOnly: true },
  { id: 'iranMarketApi', label: 'API بورس ایران', adminOnly: true },
  { id: 'refreshTimes', label: 'ساعت به‌روزرسانی', adminOnly: true },
  { id: 'codalSync', label: 'به‌روزرسانی اطلاعات از کدال', adminOnly: true },
  { id: 'newsIngest', label: 'دریافت اخبار از طریق API', adminOnly: true },
  { id: 'telegramAssistant', label: 'دستیار تلگرام', adminOnly: true },
  { id: 'walletAdmin', label: 'تنظیمات کیف پول', adminOnly: true },
  { id: 'mobileLogin', label: 'ورود از طریق موبایل', adminOnly: true },
  { id: 'onlineUsers', label: 'کاربران آنلاین', adminOnly: true },
  { id: 'fees', label: 'کارمزدها', adminOnly: true },
];

const FEE_FIELDS = [
  { key: 'stockBuyPct', label: 'کارمزد خرید بازار سهام تهران' },
  { key: 'stockSellPct', label: 'کارمزد فروش بازار سهام تهران' },
  { key: 'physicalUsdBuyPct', label: 'کارمزد خرید دلار فیزیکی' },
  { key: 'physicalUsdSellPct', label: 'کارمزد فروش دلار فیزیکی' },
  { key: 'physicalGoldBuyPct', label: 'کارمزد خرید طلای فیزیکی' },
  { key: 'physicalGoldSellPct', label: 'کارمزد فروش طلای فیزیکی' },
] as const;

function parseFeePct(raw: string): number {
  const normalized = raw
    .trim()
    .replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch)))
    .replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)))
    .replace(/,/g, '.')
    .replace(/٫/g, '.');
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0 || value > 30) {
    throw new Error('هر کارمزد باید عددی بین ۰ و ۳۰ درصد باشد.');
  }
  return value;
}

function clockValue(hour: number, minute: number) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function errorPurposeFa(purpose: string): string {
  if (purpose === 'market_ingest') return 'به‌روزرسانی بازار';
  if (purpose === 'backend') return 'بک‌اند';
  if (purpose === 'system') return 'سیستم';
  if (purpose === 'codal_statements') return 'به‌روزرسانی از کدال';
  if (purpose === 'financial_statement_analysis') return 'آنالیز صورت مالی';
  return purpose;
}

const PROVIDERS: Record<
  ProviderId,
  { label: string; baseUrl: string; model: string; hint: string }
> = {
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free, google/gemma-3-27b-it:free',
    hint: 'کلید sk-or-v1-... از openrouter.ai — مدل‌های رایگان ممکن است ۴۲۹ بدهند.',
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    hint: 'کلید sk-... از platform.openai.com',
  },
  custom: {
    label: 'سفارشی (سازگار با OpenAI)',
    baseUrl: '',
    model: '',
    hint: 'هر endpoint سازگار با /chat/completions (مثلاً DeepSeek، Groq، Azure).',
  },
};

function detectProvider(baseUrl: string): ProviderId {
  if (baseUrl.includes('openrouter.ai')) return 'openrouter';
  if (baseUrl.includes('api.openai.com')) return 'openai';
  return 'custom';
}

export default function SettingsPage() {
  const router = useRouter();
  const toast = useToast();
  const [tab, setTab] = useState<SettingsTab>('profile');
  const [isAdmin, setIsAdmin] = useState(false);
  const [email, setEmail] = useState('');
  const [profile, setProfile] = useState({
    name: '',
    riskTolerance: 5,
    horizonMonths: 12,
    notes: '',
    investmentPreferencesFa: '',
    constraintsFa: '',
    mobilePhone: '',
    liquidityNeed: '',
    maxDrawdownPct: '',
    inflationSensitivity: '',
    fxSensitivity: '',
    objectiveFa: '',
    stopLossPct: '20',
    takeProfitPct: '20',
  });
  const [provider, setProvider] = useState<ProviderId>('openrouter');
  const [llm, setLlm] = useState({
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    systemModel: '',
    systemOneBaseUrl: 'https://system-one.dev/v1',
    systemOneApiToken: '',
    searchBaseUrl: '',
    searchModel: '',
    searchApiToken: '',
    apiToken: '',
    usePlatformFallback: true,
    hasToken: false,
    hasSystemOneToken: false,
    hasSearchToken: false,
  });
  const [fundDefs, setFundDefs] = useState<FundDefinition[]>([]);
  const [newFund, setNewFund] = useState({ nameFa: '', symbolCode: '', description: '', websiteUrl: '' });
  const [editingFund, setEditingFund] = useState<FundDefinition | null>(null);
  const [editFundForm, setEditFundForm] = useState({
    nameFa: '',
    symbolCode: '',
    description: '',
    websiteUrl: '',
  });
  const [fundBusy, setFundBusy] = useState(false);
  const [prompts, setPrompts] = useState<LlmPrompt[]>([]);
  const [openPrompt, setOpenPrompt] = useState<string | null>(null);
  const [promptBusy, setPromptBusy] = useState('');
  const [llmTestBusy, setLlmTestBusy] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<{
    ok: boolean;
    messageFa: string;
    reply?: string;
    model?: string;
    latencyMs?: number;
  } | null>(null);
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [llmBusy, setLlmBusy] = useState(false);
  const [spotUri, setSpotUri] = useState('');
  const [spotBusy, setSpotBusy] = useState(false);
  const [spotFeedback, setSpotFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [spotLatest, setSpotLatest] = useState<{
    dateKey?: string;
    usdIrr?: number | null;
    goldGramRial?: number | null;
  } | null>(null);
  const [worldApis, setWorldApis] = useState({ bitpinMarketsUrl: '', yahooQuoteUrl: '' });
  const [brsForm, setBrsForm] = useState({ baseUrl: 'https://Api.BrsApi.ir', apiToken: '' });
  const [brsFunctions, setBrsFunctions] = useState<
    Array<{
      id: string;
      nameFa: string;
      path: string;
      paramsFa: string;
      dailyQuota: string;
      usedByApp: boolean;
    }>
  >([]);
  const [brsHasToken, setBrsHasToken] = useState(false);
  const [brsBusy, setBrsBusy] = useState(false);
  const [brsFeedback, setBrsFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [worldApiBusy, setWorldApiBusy] = useState(false);
  const [worldApiFeedback, setWorldApiFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [refreshTimes, setRefreshTimes] = useState({
    iranNewsHour: 8,
    iranNewsMinute: 0,
    worldHour: 7,
    worldMinute: 0,
    marketHour: 22,
    marketMinute: 0,
    spotIntervalHours: 1,
    codalHour: 1,
    codalMinute: 0,
    goldHour: 6,
    goldMinute: 10,
  });
  const [refreshTimeBusy, setRefreshTimeBusy] = useState(false);
  const [refreshTimeFeedback, setRefreshTimeFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [tgMe, setTgMe] = useState<{
    configured: boolean;
    botNameFa: string;
    botUsername: string;
        deepLink: string | null;
        linked: boolean;
        linkedOnThisAccount?: boolean;
      } | null>(null);
  const [assistForm, setAssistForm] = useState({
    botNameFa: 'دستیار سبدیار',
    botUsername: '',
    botToken: '',
    enabled: true,
  });
  const [assistMeta, setAssistMeta] = useState({ hasToken: false, deepLink: null as string | null });
  const [assistBusy, setAssistBusy] = useState(false);
  const [assistFeedback, setAssistFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [llmErrors, setLlmErrors] = useState<
    Array<{
      id: string;
      purpose: string | null;
      statusCode: number | null;
      message: string;
      detail: string;
      createdAt: string;
    }>
  >([]);
  const [llmErrorsBusy, setLlmErrorsBusy] = useState(false);
  const [feeForm, setFeeForm] = useState({
    stockBuyPct: '0',
    stockSellPct: '0',
    physicalUsdBuyPct: '0',
    physicalUsdSellPct: '0',
    physicalGoldBuyPct: '0',
    physicalGoldSellPct: '0',
  });
  const [feeBusy, setFeeBusy] = useState(false);
  const [mobileLoginEnabled, setMobileLoginEnabled] = useState(false);
  const [mobileLoginRows, setMobileLoginRows] = useState<
    Array<{
      id: string;
      ip: string | null;
      location: string | null;
      mobilePhone: string | null;
      createdAt: string;
      updatedAt: string;
    }>
  >([]);
  const [mobileLoginBusy, setMobileLoginBusy] = useState(false);

  const visibleTabs = TABS.filter((t) => !t.adminOnly || isAdmin);

  async function loadPrompts() {
    const list = await api<LlmPrompt[]>('/llm/prompts');
    setPrompts(list);
  }

  async function loadFundDefs() {
    const defs = await api<FundDefinition[]>('/funds/definitions?includeInactive=true');
    setFundDefs(defs);
  }

  async function loadRefreshTimes() {
    const cfg = await api<{
      iranNewsHour: number;
      iranNewsMinute: number;
      worldHour: number;
      worldMinute: number;
      marketHour?: number;
      marketMinute?: number;
      spotIntervalHours?: number;
      codalHour?: number;
      codalMinute?: number;
    }>('/news/schedule');
    const gold = await api<{ goldHour?: number; goldMinute?: number }>('/gold-market/schedule').catch(() => ({
      goldHour: 6,
      goldMinute: 10,
    }));
    setRefreshTimes({
      iranNewsHour: cfg.iranNewsHour ?? 8,
      iranNewsMinute: cfg.iranNewsMinute ?? 0,
      worldHour: cfg.worldHour ?? 7,
      worldMinute: cfg.worldMinute ?? 0,
      marketHour: cfg.marketHour ?? 22,
      marketMinute: cfg.marketMinute ?? 0,
      spotIntervalHours: cfg.spotIntervalHours ?? 1,
      codalHour: cfg.codalHour ?? 1,
      codalMinute: cfg.codalMinute ?? 0,
      goldHour: gold.goldHour ?? 6,
      goldMinute: gold.goldMinute ?? 10,
    });
  }

  async function loadWorldApis() {
    const cfg = await api<{ bitpinMarketsUrl: string; yahooQuoteUrl: string }>('/world-markets/source-api');
    setWorldApis({
      bitpinMarketsUrl: cfg.bitpinMarketsUrl ?? '',
      yahooQuoteUrl: cfg.yahooQuoteUrl ?? '',
    });
  }

  async function loadSpotConfig() {
    try {
      const c = await api<{ uri: string } | null>('/prices/config');
      setSpotUri(c?.uri?.trim() ? c.uri : '');
    } catch {
      /* non-admin or unavailable */
    }
  }

  async function loadSpotLatest() {
    try {
      const p = await api<{
        dateKey?: string;
        usdIrr?: number | null;
        goldGramRial?: number | null;
      } | null>('/prices/latest');
      setSpotLatest(p);
    } catch {
      /* ignore */
    }
  }

  async function loadTelegramMe() {
    try {
      const s = await api<{
        configured: boolean;
        botNameFa: string;
        botUsername: string;
        deepLink: string | null;
        linked: boolean;
        linkedOnThisAccount?: boolean;
      }>('/telegram/me');
      setTgMe(s);
    } catch {
      /* ignore */
    }
  }


  async function loadMobileLogins() {
    const data = await api<{
      enabled: boolean;
      rows: Array<{
        id: string;
        ip: string | null;
        location: string | null;
        mobilePhone: string | null;
        createdAt: string;
        updatedAt: string;
      }>;
    }>('/mobile-login/admin');
    setMobileLoginEnabled(data.enabled);
    setMobileLoginRows(data.rows);
  }

  async function loadTradeFees() {
    const data = await api<Record<(typeof FEE_FIELDS)[number]['key'], number>>('/trade-fees');
    setFeeForm({
      stockBuyPct: String(data.stockBuyPct ?? 0),
      stockSellPct: String(data.stockSellPct ?? 0),
      physicalUsdBuyPct: String(data.physicalUsdBuyPct ?? 0),
      physicalUsdSellPct: String(data.physicalUsdSellPct ?? 0),
      physicalGoldBuyPct: String(data.physicalGoldBuyPct ?? 0),
      physicalGoldSellPct: String(data.physicalGoldSellPct ?? 0),
    });
  }

  async function saveTradeFees(e: FormEvent) {
    e.preventDefault();
    setFeeBusy(true);
    try {
      const body = Object.fromEntries(FEE_FIELDS.map((field) => [field.key, parseFeePct(feeForm[field.key])]));
      const saved = await api<Record<(typeof FEE_FIELDS)[number]['key'], number>>('/trade-fees', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      setFeeForm({
        stockBuyPct: String(saved.stockBuyPct),
        stockSellPct: String(saved.stockSellPct),
        physicalUsdBuyPct: String(saved.physicalUsdBuyPct),
        physicalUsdSellPct: String(saved.physicalUsdSellPct),
        physicalGoldBuyPct: String(saved.physicalGoldBuyPct),
        physicalGoldSellPct: String(saved.physicalGoldSellPct),
      });
      toast.success('کارمزدها ذخیره شد.');
    } catch (err) {
      toast.error(adminApiErrorText(err));
    } finally {
      setFeeBusy(false);
    }
  }

  async function loadLlmErrors() {
    const rows = await api<
      Array<{
        id: string;
        purpose: string | null;
        statusCode: number | null;
        message: string;
        detail: string;
        createdAt: string;
      }>
    >('/llm/errors');
    setLlmErrors(rows);
  }

  async function clearLlmErrors() {
    if (!confirm('خطاهای ثبت‌شدهٔ مدل زبانی حذف شوند؟')) return;
    setLlmErrorsBusy(true);
    try {
      await api('/llm/errors', { method: 'DELETE' });
      setLlmErrors([]);
      toast.success('خطاها حذف شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLlmErrorsBusy(false);
    }
  }

  async function clearMobileLoginLogs() {
    if (!confirm('همهٔ لاگ‌های ورود با موبایل حذف شوند؟')) return;
    setMobileLoginBusy(true);
    try {
      await api('/mobile-login/admin/logs', { method: 'DELETE' });
      setMobileLoginRows([]);
      toast.success('لاگ‌ها حذف شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setMobileLoginBusy(false);
    }
  }

  async function saveMobileLoginEnabled(enabled: boolean) {
    setMobileLoginBusy(true);
    try {
      const saved = await api<{ enabled: boolean }>('/mobile-login/admin/config', {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      });
      setMobileLoginEnabled(saved.enabled);
      toast.success(saved.enabled ? 'ورود با موبایل روشن شد.' : 'ورود با موبایل خاموش شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setMobileLoginBusy(false);
    }
  }

  async function loadAssistantConfig() {
    try {
      const c = await api<{
        botNameFa?: string;
        botUsername?: string;
        enabled?: boolean;
        hasToken?: boolean;
        deepLink?: string | null;
      }>('/telegram-assistant/config');
      setAssistForm({
        botNameFa: c.botNameFa?.trim() || 'دستیار سبدیار',
        botUsername: c.botUsername?.trim() || '',
        botToken: '',
        enabled: c.enabled ?? true,
      });
      setAssistMeta({
        hasToken: Boolean(c.hasToken),
        deepLink: c.deepLink ?? null,
      });
    } catch {
      /* non-admin */
    }
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    api<{
      email?: string;
      name?: string;
      role?: string;
      profile?: {
        riskTolerance: number;
        horizonMonths: number;
        notes?: string | null;
        investmentPreferencesFa?: string | null;
        constraintsFa?: string | null;
        mobilePhone?: string | null;
        liquidityNeed?: string | null;
        maxDrawdownPct?: number | null;
        inflationSensitivity?: string | null;
        fxSensitivity?: string | null;
        objectiveFa?: string | null;
        stopLossPct?: number | null;
        takeProfitPct?: number | null;
      };
    }>('/users/me').then((u) => {
      const admin = u.role === 'ADMIN';
      setIsAdmin(admin);
      setEmail(u.email ?? '');
      setProfile({
        name: u.name ?? '',
        riskTolerance: u.profile?.riskTolerance ?? 5,
        horizonMonths: u.profile?.horizonMonths ?? 12,
        notes: u.profile?.notes ?? '',
        investmentPreferencesFa: u.profile?.investmentPreferencesFa ?? '',
        constraintsFa: u.profile?.constraintsFa ?? '',
        mobilePhone: u.profile?.mobilePhone ?? '',
        liquidityNeed: u.profile?.liquidityNeed ?? '',
        maxDrawdownPct: u.profile?.maxDrawdownPct != null ? String(u.profile.maxDrawdownPct) : '',
        inflationSensitivity: u.profile?.inflationSensitivity ?? '',
        fxSensitivity: u.profile?.fxSensitivity ?? '',
        objectiveFa: u.profile?.objectiveFa ?? '',
        stopLossPct: String(u.profile?.stopLossPct ?? 20),
        takeProfitPct: String(u.profile?.takeProfitPct ?? 20),
      });
      loadTelegramMe().catch(() => undefined);
      if (admin) {
        loadSpotConfig().catch(() => undefined);
        loadSpotLatest().catch(() => undefined);
        loadWorldApis().catch(() => undefined);
        loadRefreshTimes().catch(() => undefined);
        loadAssistantConfig().catch(() => undefined);
      }
    });
    api<{
      baseUrl: string;
      model: string;
      systemModel?: string;
      systemOneBaseUrl?: string;
      usePlatformFallback: boolean;
      hasToken: boolean;
      hasSystemOneToken?: boolean;
      searchBaseUrl?: string;
      searchModel?: string;
      hasSearchToken?: boolean;
    } | null>('/llm/settings')
      .then((s) => {
        if (!s) return;
        setProvider(detectProvider(s.baseUrl));
        setLlm((prev) => ({
          ...prev,
          baseUrl: s.baseUrl,
          model: s.model,
          systemModel: s.systemModel ?? '',
          systemOneBaseUrl: s.systemOneBaseUrl || 'https://system-one.dev/v1',
          usePlatformFallback: s.usePlatformFallback,
          hasToken: s.hasToken,
          hasSystemOneToken: Boolean(s.hasSystemOneToken),
          searchBaseUrl: s.searchBaseUrl ?? '',
          searchModel: s.searchModel ?? '',
          hasSearchToken: Boolean(s.hasSearchToken),
        }));
      })
      .catch(() => undefined);
    loadFundDefs().catch(() => undefined);
    loadPrompts().catch(() => undefined);
  }, [router]);

  useEffect(() => {
    if (tab === 'spotPrices' && isAdmin) {
      loadSpotConfig().catch(() => undefined);
      loadSpotLatest().catch(() => undefined);
    }
    if (tab === 'worldApis' && isAdmin) {
      loadWorldApis().catch(() => undefined);
    }
    if (tab === 'iranMarketApi' && isAdmin) {
      loadBrsApi().catch(() => undefined);
    }
    if (tab === 'refreshTimes' && isAdmin) {
      loadRefreshTimes().catch(() => undefined);
    }
    if (tab === 'telegramAssistant' && isAdmin) {
      loadAssistantConfig().catch(() => undefined);
    }
    if (tab === 'mobileLogin' && isAdmin) {
      loadMobileLogins().catch(() => undefined);
    }
    if (tab === 'fees' && isAdmin) {
      loadTradeFees().catch(() => undefined);
    }
    if (tab === 'llmErrors' && isAdmin) {
      loadLlmErrors().catch(() => undefined);
    }
  }, [tab, isAdmin]);

  async function saveRefreshTimes(e: FormEvent) {
    e.preventDefault();
    setRefreshTimeBusy(true);
    setRefreshTimeFeedback(null);
    try {
      const { goldHour, goldMinute, ...rest } = refreshTimes;
      const saved = await api<{
        iranNewsHour: number;
        iranNewsMinute: number;
        worldHour: number;
        worldMinute: number;
        marketHour: number;
        marketMinute: number;
        spotIntervalHours: number;
        codalHour: number;
        codalMinute: number;
      }>('/news/schedule', {
        method: 'PUT',
        body: JSON.stringify(rest),
      });
      const gold = await api<{ goldHour: number; goldMinute: number }>('/gold-market/schedule', {
        method: 'PUT',
        body: JSON.stringify({ goldHour, goldMinute }),
      });
      setRefreshTimes({ ...saved, goldHour: gold.goldHour, goldMinute: gold.goldMinute });
      const text = 'ساعت‌های به‌روزرسانی ذخیره شد.';
      setRefreshTimeFeedback({ ok: true, text });
      toast.success(text);
    } catch (err) {
      const text = (err as Error).message || 'ذخیره ساعت ناموفق بود.';
      setRefreshTimeFeedback({ ok: false, text });
      toast.error(text);
    } finally {
      setRefreshTimeBusy(false);
    }
  }

  async function loadBrsApi() {
    const cfg = await api<{
      baseUrl: string;
      hasToken: boolean;
      functions: Array<{
        id: string;
        nameFa: string;
        path: string;
        paramsFa: string;
        dailyQuota: string;
        usedByApp: boolean;
      }>;
    }>('/market/brs-api');
    setBrsForm((prev) => ({ ...prev, baseUrl: cfg.baseUrl, apiToken: '' }));
    setBrsHasToken(cfg.hasToken);
    setBrsFunctions(cfg.functions);
  }

  async function saveBrsApi(e: FormEvent) {
    e.preventDefault();
    setBrsBusy(true);
    setBrsFeedback(null);
    try {
      await api('/market/brs-api', {
        method: 'PUT',
        body: JSON.stringify({
          baseUrl: brsForm.baseUrl.trim(),
          ...(brsForm.apiToken.trim() ? { apiToken: brsForm.apiToken.trim() } : {}),
        }),
      });
      setBrsForm((prev) => ({ ...prev, apiToken: '' }));
      await loadBrsApi();
      const text = 'تنظیمات API بورس ایران ذخیره شد.';
      setBrsFeedback({ ok: true, text });
      toast.success(text);
    } catch (err) {
      const text = (err as Error).message || 'ذخیره ناموفق بود.';
      setBrsFeedback({ ok: false, text });
      toast.error(text);
    } finally {
      setBrsBusy(false);
    }
  }

  async function testBrsApi() {
    setBrsBusy(true);
    setBrsFeedback(null);
    try {
      const res = await api<{ messageFa: string }>('/market/brs-api/test', { method: 'POST' });
      setBrsFeedback({ ok: true, text: res.messageFa });
      toast.success(res.messageFa);
    } catch (err) {
      const text = (err as Error).message || 'تست اتصال ناموفق بود.';
      setBrsFeedback({ ok: false, text });
      toast.error(text);
    } finally {
      setBrsBusy(false);
    }
  }

  async function saveWorldApis(e: FormEvent) {
    e.preventDefault();
    setWorldApiBusy(true);
    setWorldApiFeedback(null);
    try {
      const saved = await api<{ bitpinMarketsUrl: string; yahooQuoteUrl: string }>(
        '/world-markets/source-api',
        {
          method: 'PUT',
          body: JSON.stringify({
            bitpinMarketsUrl: worldApis.bitpinMarketsUrl.trim(),
            yahooQuoteUrl: worldApis.yahooQuoteUrl.trim(),
          }),
        },
      );
      setWorldApis({
        bitpinMarketsUrl: saved.bitpinMarketsUrl,
        yahooQuoteUrl: saved.yahooQuoteUrl,
      });
      const text = 'آدرس API بیت‌پین و یاهو فایننس ذخیره شد.';
      setWorldApiFeedback({ ok: true, text });
      toast.success(text);
    } catch (err) {
      const text = (err as Error).message || 'ذخیره آدرس‌ها ناموفق بود.';
      setWorldApiFeedback({ ok: false, text });
      toast.error(text);
    } finally {
      setWorldApiBusy(false);
    }
  }

  async function saveSpotConfig(e: FormEvent) {
    e.preventDefault();
    setSpotBusy(true);
    setSpotFeedback(null);
    try {
      const saved = await api<{ uri: string }>('/prices/config', {
        method: 'PUT',
        body: JSON.stringify({ uri: spotUri.trim() }),
      });
      if (saved?.uri) setSpotUri(saved.uri);
      const text = 'آدرس API قیمت با موفقیت ذخیره شد و پاسخ JSON تأیید شد.';
      setSpotFeedback({ ok: true, text });
      toast.success(text);
    } catch (err) {
      const text = (err as Error).message || 'ذخیره آدرس ناموفق بود.';
      setSpotFeedback({ ok: false, text });
      toast.error(text);
    } finally {
      setSpotBusy(false);
    }
  }

  async function refreshSpotPrices() {
    setSpotBusy(true);
    setSpotFeedback(null);
    try {
      const row = await api<{
        dateKey: string;
        usdIrr?: number | null;
        goldGramRial?: number | null;
      }>('/prices/refresh', { method: 'POST' });
      setSpotLatest(row);
      const parts = [
        row.usdIrr != null ? `دلار ${row.usdIrr.toLocaleString('fa-IR')}` : null,
        row.goldGramRial != null ? `طلا ${row.goldGramRial.toLocaleString('fa-IR')}` : null,
      ].filter(Boolean);
      const text =
        parts.length > 0
          ? `به‌روزرسانی موفق بود (${parts.join(' · ')})`
          : 'به‌روزرسانی موفق بود و قیمت امروز ذخیره شد.';
      setSpotFeedback({ ok: true, text });
      toast.success(text);
    } catch (err) {
      const text = (err as Error).message || 'به‌روزرسانی قیمت ناموفق بود.';
      setSpotFeedback({ ok: false, text });
      toast.error(text);
    } finally {
      setSpotBusy(false);
    }
  }

  const walletReturnHandled = useRef(false);
  useEffect(() => {
    if (walletReturnHandled.current) return;
    const flag = new URLSearchParams(window.location.search).get('wallet');
    if (flag !== 'ok' && flag !== 'fail') return;
    walletReturnHandled.current = true;
    setTab('wallet');
    if (flag === 'ok') toast.success('کیف پول شارژ شد.');
    else toast.error('پرداخت انجام نشد.');
    window.history.replaceState({}, '', '/settings');
  }, [toast]);

  useEffect(() => {
    if (!isAdmin && tab !== 'profile' && tab !== 'password' && tab !== 'webauthn' && tab !== 'wallet') {
      setTab('profile');
    }
  }, [isAdmin, tab]);

  function applyProvider(next: ProviderId) {
    setProvider(next);
    const p = PROVIDERS[next];
    setLlm((prev) => ({
      ...prev,
      baseUrl: p.baseUrl || prev.baseUrl,
      model: p.model || prev.model,
    }));
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setProfileBusy(true);
    try {
      await api('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          name: profile.name,
          riskTolerance: Number(profile.riskTolerance),
          horizonMonths: Number(profile.horizonMonths),
          notes: profile.notes,
          investmentPreferencesFa: profile.investmentPreferencesFa,
          constraintsFa: profile.constraintsFa,
          mobilePhone: profile.mobilePhone,
          liquidityNeed: profile.liquidityNeed || null,
          maxDrawdownPct: Number(profile.maxDrawdownPct) >= 1 ? Number(profile.maxDrawdownPct) : null,
          inflationSensitivity: profile.inflationSensitivity || null,
          fxSensitivity: profile.fxSensitivity || null,
          objectiveFa: profile.objectiveFa || null,
          stopLossPct: Number(profile.stopLossPct) >= 0.1 ? Number(profile.stopLossPct) : 20,
          takeProfitPct: Number(profile.takeProfitPct) >= 0.1 ? Number(profile.takeProfitPct) : 20,
        }),
      });
      toast.success('پروفایل ذخیره شد.');
      loadTelegramMe().catch(() => undefined);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setProfileBusy(false);
    }
  }


  async function saveAssistant(e: FormEvent) {
    e.preventDefault();
    setAssistBusy(true);
    setAssistFeedback(null);
    try {
      await api('/telegram-assistant/config', {
        method: 'PUT',
        body: JSON.stringify({
          botNameFa: assistForm.botNameFa.trim(),
          botUsername: assistForm.botUsername.trim().replace(/^@/, ''),
          enabled: assistForm.enabled,
          ...(assistForm.botToken.trim() ? { botToken: assistForm.botToken.trim() } : {}),
        }),
      });
      setAssistForm((p) => ({ ...p, botToken: '' }));
      await loadAssistantConfig();
      const text = 'تنظیمات دستیار تلگرام ذخیره شد.';
      setAssistFeedback({ ok: true, text });
      toast.success(text);
    } catch (err) {
      const text = (err as Error).message || 'ذخیره دستیار ناموفق بود.';
      setAssistFeedback({ ok: false, text });
      toast.error(text);
    } finally {
      setAssistBusy(false);
    }
  }

  async function testAssistant() {
    setAssistBusy(true);
    setAssistFeedback(null);
    try {
      const res = await api<{ ok: boolean; messageFa?: string; botUsername?: string }>(
        '/telegram-assistant/test',
        { method: 'POST' },
      );
      const text = res.messageFa ?? 'اتصال برقرار است.';
      setAssistFeedback({ ok: true, text });
      toast.success(text);
    } catch (err) {
      const text = (err as Error).message || 'تست دستیار ناموفق بود.';
      setAssistFeedback({ ok: false, text });
      toast.error(text);
    } finally {
      setAssistBusy(false);
    }
  }

  async function unlinkTelegram() {
    setProfileBusy(true);
    try {
      await api('/telegram/unlink', { method: 'POST' });
      await loadTelegramMe();
      toast.success('اتصال تلگرام قطع شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setProfileBusy(false);
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      toast.error('رمز عبور جدید و تکرار آن یکسان نیستند.');
      return;
    }
    setPasswordBusy(true);
    try {
      await api('/users/me/password', {
        method: 'PATCH',
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword,
        }),
      });
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      toast.success('رمز عبور با موفقیت تغییر کرد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPasswordBusy(false);
    }
  }

  async function saveLlm(e: FormEvent) {
    e.preventDefault();
    setLlmBusy(true);
    try {
      await api('/llm/settings', {
        method: 'PUT',
        body: JSON.stringify({
          baseUrl: llm.baseUrl,
          model: llm.model,
          systemModel: llm.systemModel,
          systemOneBaseUrl: llm.systemOneBaseUrl,
          usePlatformFallback: llm.usePlatformFallback,
          ...(llm.apiToken ? { apiToken: llm.apiToken } : {}),
          ...(llm.systemOneApiToken ? { systemOneApiToken: llm.systemOneApiToken } : {}),
          searchBaseUrl: llm.searchBaseUrl,
          searchModel: llm.searchModel,
          ...(llm.searchApiToken ? { searchApiToken: llm.searchApiToken } : {}),
        }),
      });
      setLlm((prev) => ({
        ...prev,
        apiToken: '',
        systemOneApiToken: '',
        searchApiToken: '',
        hasToken: prev.hasToken || Boolean(llm.apiToken),
        hasSystemOneToken: prev.hasSystemOneToken || Boolean(llm.systemOneApiToken),
        hasSearchToken: prev.hasSearchToken || Boolean(llm.searchApiToken),
      }));
      toast.success('تنظیمات LLM ذخیره شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLlmBusy(false);
    }
  }

  async function testLlm() {
    setLlmTestBusy(true);
    setLlmTestResult(null);
    try {
      const res = await api<{
        ok: boolean;
        messageFa?: string;
        error?: string;
        reply?: string;
        model?: string;
        latencyMs?: number;
      }>('/llm/test', {
        method: 'POST',
        body: JSON.stringify({
          baseUrl: llm.baseUrl.trim() || undefined,
          model: llm.model.trim() || undefined,
          ...(llm.apiToken.trim() ? { apiToken: llm.apiToken.trim() } : {}),
        }),
      });
      setLlmTestResult({
        ok: res.ok,
        messageFa: res.messageFa ?? (res.ok ? 'اتصال برقرار است.' : res.error ?? 'تست ناموفق'),
        reply: res.reply,
        model: res.model,
        latencyMs: res.latencyMs,
      });
      if (res.ok) toast.success(res.messageFa ?? 'اتصال LLM برقرار است.');
      else toast.error(res.messageFa ?? res.error ?? 'تست LLM ناموفق بود.');
    } catch (err) {
      const message = (err as Error).message;
      setLlmTestResult({ ok: false, messageFa: message });
      toast.error(message);
    } finally {
      setLlmTestBusy(false);
    }
  }

  async function addFund(e: FormEvent) {
    e.preventDefault();
    if (!newFund.nameFa.trim()) return;
    setFundBusy(true);
    try {
      await api('/funds/definitions', {
        method: 'POST',
        body: JSON.stringify({
          nameFa: newFund.nameFa.trim(),
          symbolCode: newFund.symbolCode.trim() || undefined,
          description: newFund.description.trim() || undefined,
          websiteUrl: newFund.websiteUrl.trim() || undefined,
        }),
      });
      setNewFund({ nameFa: '', symbolCode: '', description: '', websiteUrl: '' });
      await loadFundDefs();
      toast.success('صندوق اضافه شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setFundBusy(false);
    }
  }

  async function deactivateFund(id: string, name: string) {
    if (!confirm(`صندوق «${name}» غیرفعال شود؟`)) return;
    setFundBusy(true);
    try {
      await api(`/funds/definitions/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false }),
      });
      await loadFundDefs();
      if (editingFund?.id === id) setEditingFund(null);
      toast.success('صندوق غیرفعال شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setFundBusy(false);
    }
  }

  async function activateFund(id: string, name: string) {
    if (!confirm(`صندوق «${name}» فعال شود؟`)) return;
    setFundBusy(true);
    try {
      await api(`/funds/definitions/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: true }),
      });
      await loadFundDefs();
      toast.success('صندوق فعال شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setFundBusy(false);
    }
  }

  function openEditFund(fund: FundDefinition) {
    setEditingFund(fund);
    setEditFundForm({
      nameFa: fund.nameFa,
      symbolCode: fund.symbolCode ?? '',
      description: fund.description ?? '',
      websiteUrl: fund.websiteUrl ?? '',
    });
  }

  async function saveEditFund(e: FormEvent) {
    e.preventDefault();
    if (!editingFund) return;
    setFundBusy(true);
    try {
      await api(`/funds/definitions/${editingFund.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          nameFa: editFundForm.nameFa.trim(),
          symbolCode: editFundForm.symbolCode.trim() || undefined,
          description: editFundForm.description.trim() || undefined,
          websiteUrl: editFundForm.websiteUrl.trim(),
        }),
      });
      await loadFundDefs();
      setEditingFund(null);
      toast.success('صندوق به‌روز شد.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setFundBusy(false);
    }
  }

  function updatePromptText(purpose: string, systemPrompt: string) {
    setPrompts((prev) => prev.map((p) => (p.purpose === purpose ? { ...p, systemPrompt } : p)));
  }

  async function savePrompt(purpose: string) {
    const p = prompts.find((x) => x.purpose === purpose);
    if (!p) return;
    setPromptBusy(purpose);
    try {
      await api(`/llm/prompts/${purpose}`, {
        method: 'PUT',
        body: JSON.stringify({ systemPrompt: p.systemPrompt }),
      });
      await loadPrompts();
      toast.success(`پرامپت «${p.labelFa}» ذخیره شد.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPromptBusy('');
    }
  }

  async function resetPrompt(purpose: string) {
    const p = prompts.find((x) => x.purpose === purpose);
    if (!p || !confirm(`پرامپت «${p.labelFa}» به پیش‌فرض برگردد؟`)) return;
    setPromptBusy(purpose);
    try {
      await api(`/llm/prompts/${purpose}`, { method: 'DELETE' });
      await loadPrompts();
      toast.success(`پرامپت «${p.labelFa}» بازنشانی شد.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPromptBusy('');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">تنظیمات</h1>
        <p className="mt-2 text-navy-800/70">پروفایل، کیف پول، ورود زیست‌سنجی، پرامپت‌ها، صندوق‌ها، اتصال مدل زبانی و دستیار تلگرام</p>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <nav
          className="flex shrink-0 gap-1 overflow-x-auto rounded-xl border border-navy-900/10 bg-white p-1.5 lg:w-56 lg:flex-col lg:overflow-visible"
          aria-label="بخش‌های تنظیمات"
        >
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={clsx(
                'whitespace-nowrap rounded-lg px-3 py-2.5 text-start text-sm font-medium transition',
                tab === t.id
                  ? 'bg-navy-900 text-white shadow-sm'
                  : 'text-navy-800/65 hover:bg-navy-50 hover:text-navy-900',
              )}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1">
      {tab === 'profile' && (
        <div className="space-y-6">
          <section className="card max-w-2xl space-y-4">
            <h2 className="text-lg font-semibold">حساب کاربری</h2>
            <div>
              <label className="label">نام کاربری</label>
              <input className="input bg-navy-50/80" value={email} readOnly dir="ltr" />
            </div>
          </section>

          <form onSubmit={saveProfile} className="card grid max-w-2xl gap-4">
            <h2 className="text-lg font-semibold">پروفایل سرمایه‌گذاری</h2>
            <div>
              <label className="label">نام نمایشی</label>
              <input
                className="input"
                value={profile.name}
                onChange={(e) => setProfile({ ...profile, name: e.target.value })}
              />
            </div>
            <div>
              <label className="label">موبایل (برای پیام تلگرام)</label>
              <input
                className="input"
                value={profile.mobilePhone}
                onChange={(e) => setProfile({ ...profile, mobilePhone: e.target.value })}
                placeholder="09121234567"
                dir="ltr"
                inputMode="tel"
              />
              <p className="mt-1 text-xs text-navy-800/55">
                با ثبت موبایل، خلاصه فقط در روز و ساعتی که مدیر برای ربات گذاشته می‌رسد، و فقط وقتی که ربات تلگرام را با همین شماره
                وصل کرده باشید. لینک ربات:
              </p>
              <p className="mt-1 text-xs">
                <TelegramBotLink />
              </p>
            </div>
            <div>
              <label className="label">تحمل ریسک (۱–۱۰)</label>
              <input
                className="input"
                type="number"
                min={1}
                max={10}
                value={profile.riskTolerance}
                onChange={(e) => setProfile({ ...profile, riskTolerance: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">افق سرمایه‌گذاری (ماه)</label>
              <input
                className="input"
                type="number"
                min={1}
                value={profile.horizonMonths}
                onChange={(e) => setProfile({ ...profile, horizonMonths: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">نیاز به نقدشوندگی</label>
              <select
                className="input"
                value={profile.liquidityNeed}
                onChange={(e) => setProfile({ ...profile, liquidityNeed: e.target.value })}
              >
                <option value="">اعلام نشده</option>
                <option value="LOW">کم</option>
                <option value="MEDIUM">متوسط</option>
                <option value="HIGH">زیاد</option>
              </select>
            </div>
            <div>
              <label className="label">حداکثر افت قابل قبول (درصد)</label>
              <input
                className="input"
                dir="ltr"
                inputMode="numeric"
                value={profile.maxDrawdownPct}
                onChange={(e) => setProfile({ ...profile, maxDrawdownPct: e.target.value.replace(/[^\d]/g, '') })}
              />
            </div>
            <div>
              <label className="label">حد ضرر پیش‌فرض سهم‌ها (درصد)</label>
              <input
                className="input"
                dir="ltr"
                inputMode="decimal"
                value={profile.stopLossPct}
                onChange={(e) => setProfile({ ...profile, stopLossPct: e.target.value.replace(/[^\d.]/g, '') })}
              />
              <p className="mt-1 text-xs text-navy-800/55">اگر برای سهم عددی نگذاشته باشید همین درصد از میانگین خرید پایین‌تر حد ضرر است. پیش‌فرض ۲۰.</p>
            </div>
            <div>
              <label className="label">حد سود پیش‌فرض سهم‌ها (درصد)</label>
              <input
                className="input"
                dir="ltr"
                inputMode="decimal"
                value={profile.takeProfitPct}
                onChange={(e) => setProfile({ ...profile, takeProfitPct: e.target.value.replace(/[^\d.]/g, '') })}
              />
              <p className="mt-1 text-xs text-navy-800/55">اگر برای سهم عددی نگذاشته باشید همین درصد از میانگین خرید بالاتر حد سود است. پیش‌فرض ۲۰.</p>
            </div>
            <div>
              <label className="label">حساسیت به تورم</label>
              <select
                className="input"
                value={profile.inflationSensitivity}
                onChange={(e) => setProfile({ ...profile, inflationSensitivity: e.target.value })}
              >
                <option value="">اعلام نشده</option>
                <option value="LOW">کم</option>
                <option value="MEDIUM">متوسط</option>
                <option value="HIGH">زیاد</option>
              </select>
            </div>
            <div>
              <label className="label">حساسیت به ارز</label>
              <select
                className="input"
                value={profile.fxSensitivity}
                onChange={(e) => setProfile({ ...profile, fxSensitivity: e.target.value })}
              >
                <option value="">اعلام نشده</option>
                <option value="LOW">کم</option>
                <option value="MEDIUM">متوسط</option>
                <option value="HIGH">زیاد</option>
              </select>
            </div>
            <div>
              <label className="label">هدف سرمایه‌گذاری</label>
              <input
                className="input"
                value={profile.objectiveFa}
                maxLength={300}
                onChange={(e) => setProfile({ ...profile, objectiveFa: e.target.value })}
              />
            </div>
            <div>
              <label className="label">علاقه‌مندی‌های سرمایه‌گذاری</label>
              <textarea
                className="input min-h-[5rem]"
                value={profile.investmentPreferencesFa}
                onChange={(e) => setProfile({ ...profile, investmentPreferencesFa: e.target.value })}
                placeholder="مثلاً تمایل به سهام صنعتی، اجتناب از نمادهای پرنوسان..."
              />
            </div>
            <div>
              <label className="label">محدودیت‌ها</label>
              <textarea
                className="input min-h-[5rem]"
                value={profile.constraintsFa}
                onChange={(e) => setProfile({ ...profile, constraintsFa: e.target.value })}
                placeholder="مثلاً بدون اهرم، حداکثر ۲۰٪ طلا، عدم سرمایه‌گذاری در بانک‌ها..."
              />
            </div>
            <button className="btn-primary w-fit" disabled={profileBusy}>
              {profileBusy ? 'در حال ذخیره...' : 'ذخیره پروفایل'}
            </button>
          </form>

          <section className="card max-w-2xl space-y-3">
            <h2 className="text-lg font-semibold">پیام تلگرام</h2>
            <p className="text-sm leading-7 text-navy-800/75">
              ۱. موبایل را در همین صفحه ذخیره کنید.
              <br />
              ۲. ربات را در تلگرام باز کنید، /start بزنید و همان شماره را بفرستید.
              <br />
              در روزها و ساعتی که مدیر برای ربات مشخص کرده، نمودار سبد، پیشنهاد بهبود، اخبار و فرصت‌های سرمایه‌گذاری به‌صورت متن و فایل صوتی فارسی با صدای زن (حداکثر حدود دو دقیقه) می‌آید.
            </p>
            <p className="text-sm">
              لینک ربات:
              <br />
              <TelegramBotLink />
            </p>
            {isAdmin && tgMe && !tgMe.configured && (
              <p className="text-sm text-navy-800/70">
                ارسال خودکار بعد از ذخیرهٔ توکن و انتخاب روز و ساعت، در بخش اطلاع‌رسانی تلگرام فعال می‌شود.
              </p>
            )}
            {tgMe && (
              <>
                <p className="text-sm">
                  وضعیت اتصال:{' '}
                  <strong>{tgMe.linked ? 'وصل شده' : 'هنوز وصل نشده'}</strong>
                </p>
                {tgMe.linked && tgMe.linkedOnThisAccount === false && (
                  <p className="text-sm leading-7 text-navy-800/70">
                    همین شماره در حساب دیگری به ربات وصل است. پیام آزمایشی به همان چت تلگرام می‌رود.
                  </p>
                )}
                {tgMe.linked && (
                  <button
                    type="button"
                    className="btn-secondary w-fit"
                    disabled={profileBusy}
                    onClick={unlinkTelegram}
                  >
                    قطع اتصال تلگرام
                  </button>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'password' && (
        <form onSubmit={savePassword} className="card grid max-w-2xl gap-4">
          <h2 className="text-lg font-semibold">تغییر رمز عبور</h2>
          <div>
            <label className="label">رمز عبور فعلی</label>
            <input
              className="input"
              type="password"
              value={passwordForm.currentPassword}
              onChange={(e) =>
                setPasswordForm({ ...passwordForm, currentPassword: e.target.value })
              }
              required
              autoComplete="current-password"
            />
          </div>
          <div>
            <label className="label">رمز عبور جدید</label>
            <input
              className="input"
              type="password"
              minLength={8}
              value={passwordForm.newPassword}
              onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })}
              required
              autoComplete="new-password"
            />
          </div>
          <div>
            <label className="label">تکرار رمز عبور جدید</label>
            <input
              className="input"
              type="password"
              minLength={8}
              value={passwordForm.confirmPassword}
              onChange={(e) =>
                setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })
              }
              required
              autoComplete="new-password"
            />
          </div>
          <button type="submit" className="btn-primary w-fit" disabled={passwordBusy}>
            {passwordBusy ? 'در حال ذخیره...' : 'تغییر رمز عبور'}
          </button>
        </form>
      )}

      {tab === 'webauthn' && <WebAuthnSettings />}

      {tab === 'wallet' && <WalletPanel />}

      {tab === 'walletAdmin' && isAdmin && <WalletAdminPanel />}

      {tab === 'funds' && isAdmin && (
        <section className="space-y-4">
          <p className="text-sm text-navy-800/70">
            نام صندوق‌ها را اینجا تعریف و مدیریت کنید؛ در صفحه صندوق‌ها فقط موارد فعال در لیست انتخاب
            می‌شوند.
          </p>

          <div className="card overflow-x-auto p-0">
            <table className="min-w-full text-sm">
              <thead className="bg-navy-900 text-white">
                <tr>
                  <th className="px-4 py-3 text-start font-medium">نام صندوق</th>
                  <th className="px-4 py-3 text-start font-medium">کد / نماد</th>
                  <th className="px-4 py-3 text-start font-medium">سایت</th>
                  <th className="px-4 py-3 text-start font-medium">وضعیت</th>
                  <th className="px-4 py-3 text-start font-medium">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {fundDefs.map((f) => (
                  <tr
                    key={f.id}
                    className={clsx(
                      'border-b border-navy-900/5 odd:bg-white even:bg-navy-50/40',
                      !f.isActive && 'opacity-60',
                    )}
                  >
                    <td className="px-4 py-3 font-medium">{f.nameFa}</td>
                    <td className="px-4 py-3 text-navy-800/70">{f.symbolCode || '—'}</td>
                    <td className="px-4 py-3 text-navy-800/70">
                      {f.websiteUrl ? (
                        <a
                          href={f.websiteUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-navy-800 underline"
                          dir="ltr"
                        >
                          {f.websiteUrl.replace(/^https?:\/\//, '')}
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={clsx(
                          'rounded-full px-2.5 py-0.5 text-xs font-medium',
                          f.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800',
                        )}
                      >
                        {f.isActive ? 'فعال' : 'غیرفعال'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="text-xs text-navy-800 hover:underline"
                          onClick={() => openEditFund(f)}
                          disabled={fundBusy}
                        >
                          ویرایش
                        </button>
                        {f.isActive ? (
                          <button
                            type="button"
                            className="text-xs text-red-700 hover:underline"
                            onClick={() => deactivateFund(f.id, f.nameFa)}
                            disabled={fundBusy}
                          >
                            غیرفعال
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="text-xs text-emerald-700 hover:underline"
                            onClick={() => activateFund(f.id, f.nameFa)}
                            disabled={fundBusy}
                          >
                            فعال‌سازی
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {fundDefs.length === 0 && (
              <p className="p-6 text-sm text-navy-800/60">هنوز صندوقی تعریف نشده.</p>
            )}
          </div>

          {editingFund && (
            <form onSubmit={saveEditFund} className="card grid max-w-2xl gap-4">
              <h2 className="text-lg font-semibold">ویرایش صندوق</h2>
              <div>
                <label className="label">نام صندوق</label>
                <input
                  className="input"
                  value={editFundForm.nameFa}
                  onChange={(e) => setEditFundForm({ ...editFundForm, nameFa: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="label">کد / نماد (اختیاری)</label>
                <input
                  className="input"
                  value={editFundForm.symbolCode}
                  onChange={(e) => setEditFundForm({ ...editFundForm, symbolCode: e.target.value })}
                />
              </div>
              <div>
                <label className="label">سایت (اختیاری)</label>
                <input
                  className="input"
                  type="text"
                  inputMode="url"
                  dir="ltr"
                  placeholder="https://"
                  value={editFundForm.websiteUrl}
                  onChange={(e) => setEditFundForm({ ...editFundForm, websiteUrl: e.target.value })}
                />
              </div>
              <div>
                <label className="label">توضیحات (اختیاری)</label>
                <textarea
                  className="input min-h-[4rem]"
                  value={editFundForm.description}
                  onChange={(e) => setEditFundForm({ ...editFundForm, description: e.target.value })}
                />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn-primary" disabled={fundBusy}>
                  {fundBusy ? '...' : 'ذخیره'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEditingFund(null)}
                >
                  انصراف
                </button>
              </div>
            </form>
          )}

          <form onSubmit={addFund} className="card grid max-w-2xl gap-4">
            <h2 className="text-lg font-semibold">افزودن صندوق</h2>
            <div>
              <label className="label">نام صندوق</label>
              <input
                className="input"
                value={newFund.nameFa}
                onChange={(e) => setNewFund({ ...newFund, nameFa: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="label">کد / نماد (اختیاری)</label>
              <input
                className="input"
                value={newFund.symbolCode}
                onChange={(e) => setNewFund({ ...newFund, symbolCode: e.target.value })}
              />
            </div>
            <div>
              <label className="label">سایت (اختیاری)</label>
              <input
                className="input"
                type="text"
                inputMode="url"
                dir="ltr"
                placeholder="https://"
                value={newFund.websiteUrl}
                onChange={(e) => setNewFund({ ...newFund, websiteUrl: e.target.value })}
              />
            </div>
            <div>
              <label className="label">توضیحات (اختیاری)</label>
              <textarea
                className="input min-h-[4rem]"
                value={newFund.description}
                onChange={(e) => setNewFund({ ...newFund, description: e.target.value })}
              />
            </div>
            <button type="submit" className="btn-secondary w-fit" disabled={fundBusy}>
              افزودن صندوق
            </button>
          </form>
        </section>
      )}

      {tab === 'prompts' && isAdmin && (
        <section className="card max-w-3xl space-y-4">
          <p className="text-sm text-navy-800/70">
            متن system هر بخش نرم‌افزار را ویرایش کنید. پس از ذخیره، همان پرامپت به مدل ارسال می‌شود.
          </p>
          <div className="space-y-3">
            {prompts.map((p) => {
              const isOpen = openPrompt === p.purpose;
              return (
                <div key={p.purpose} className="rounded-lg border border-navy-900/10">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-start"
                    onClick={() => setOpenPrompt(isOpen ? null : p.purpose)}
                  >
                    <div>
                      <div className="font-medium">{p.labelFa}</div>
                      <div className="text-xs text-navy-800/55">{p.descriptionFa}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-xs">
                      {p.isCustom && (
                        <span className="rounded bg-gold-400/20 px-2 py-0.5 text-gold-600">سفارشی</span>
                      )}
                      <span className="text-navy-800/40">{isOpen ? '▲' : '▼'}</span>
                    </div>
                  </button>
                  {isOpen && (
                    <div className="space-y-3 border-t border-navy-900/10 px-4 py-3">
                      <div>
                        <label className="label">شناسه</label>
                        <input className="input font-mono text-xs" value={p.purpose} readOnly dir="ltr" />
                      </div>
                      <div>
                        <label className="label">پرامپت system</label>
                        <textarea
                          className="input min-h-[12rem] font-mono text-xs leading-6"
                          value={p.systemPrompt}
                          onChange={(e) => updatePromptText(p.purpose, e.target.value)}
                          dir="auto"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={promptBusy === p.purpose}
                          onClick={() => savePrompt(p.purpose)}
                        >
                          {promptBusy === p.purpose ? '...' : 'ذخیره پرامپت'}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={promptBusy === p.purpose}
                          onClick={() => resetPrompt(p.purpose)}
                        >
                          بازگشت به پیش‌فرض
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {tab === 'llm' && isAdmin && (
        <form onSubmit={saveLlm} className="card grid max-w-2xl gap-4">
          <p className="rounded-lg bg-navy-50 px-3 py-2 text-sm text-navy-800/80">
            اشتراک Cursor API عمومی برای اپلیکیشن‌های بیرونی ندارد؛ فقط داخل IDE کار می‌کند. برای پیپ از
            OpenRouter، OpenAI یا هر سرویس سازگار با OpenAI استفاده کنید.
          </p>

          <div>
            <label className="label">ارائه‌دهنده</label>
            <select
              className="input"
              value={provider}
              onChange={(e) => applyProvider(e.target.value as ProviderId)}
            >
              {(Object.keys(PROVIDERS) as ProviderId[]).map((id) => (
                <option key={id} value={id}>
                  {PROVIDERS[id].label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-navy-800/55">{PROVIDERS[provider].hint}</p>
          </div>

          <div>
            <label className="label">Base URL</label>
            <input
              className="input"
              value={llm.baseUrl}
              onChange={(e) => {
                const baseUrl = e.target.value;
                setLlm({ ...llm, baseUrl });
                setProvider(detectProvider(baseUrl));
              }}
              dir="ltr"
            />
          </div>
          <div>
            <label className="label">مدل (چندتایی با ویرگول = جایگزین خودکار)</label>
            <input
              className="input"
              value={llm.model}
              onChange={(e) => setLlm({ ...llm, model: e.target.value })}
              dir="ltr"
              placeholder="model-a:free, model-b:free"
            />
          </div>
          <div>
            <label className="label">API Token</label>
            <input
              className="input"
              type="password"
              value={llm.apiToken}
              onChange={(e) => setLlm({ ...llm, apiToken: e.target.value })}
              placeholder={llm.hasToken ? 'برای جایگزینی توکن جدید وارد کنید' : 'sk-...'}
              dir="ltr"
            />
          </div>
          <div>
            <label className="label">
              <span dir="ltr">Base url (System-one)</span>
            </label>
            <input
              className="input"
              value={llm.systemOneBaseUrl}
              onChange={(e) => setLlm({ ...llm, systemOneBaseUrl: e.target.value })}
              dir="ltr"
            />
          </div>
          <div>
            <label className="label">مدل system-one</label>
            <input
              className="input"
              value={llm.systemModel}
              onChange={(e) => setLlm({ ...llm, systemModel: e.target.value })}
              dir="ltr"
              placeholder="jev"
            />
            <p className="mt-1 text-xs leading-6 text-navy-800/55">
              فقط برای تشکیل سبد. این مدل متن نمی‌سازد؛ آنالیز سبد، اخبار و بقیه از مدل بالا می‌آیند. اگر خالی
              باشد تشکیل سبد انجام نمی‌شود.
            </p>
          </div>
          <div>
            <label className="label">کلید System One</label>
            <input
              className="input"
              type="password"
              value={llm.systemOneApiToken}
              onChange={(e) => setLlm({ ...llm, systemOneApiToken: e.target.value })}
              placeholder={llm.hasSystemOneToken ? 'برای جایگزینی کلید جدید وارد کنید' : ''}
              dir="ltr"
            />
          </div>
          <div>
            <label className="label">نشانی سرویس جستجوی زنده (وب و X)</label>
            <input
              className="input"
              value={llm.searchBaseUrl}
              onChange={(e) => setLlm({ ...llm, searchBaseUrl: e.target.value })}
              dir="ltr"
              placeholder="https://api.x.ai/v1"
            />
            <p className="mt-1 text-xs leading-6 text-navy-800/55">
              فقط برای بخش‌هایی که خبر را از جستجوی زنده می‌گیرند: اخبار روزانه، اخبار کلان اقتصاد دنیا و
              خبرنامهٔ شخصی. باید سرویسی باشد که ابزار جستجو دارد. اگر نشانی یا کلید خالی باشد، همان اتصال
              مدل زبانی بالا استفاده می‌شود.
            </p>
          </div>
          <div>
            <label className="label">مدل سرویس جستجوی زنده</label>
            <input
              className="input"
              value={llm.searchModel}
              onChange={(e) => setLlm({ ...llm, searchModel: e.target.value })}
              dir="ltr"
              placeholder="grok-4"
            />
          </div>
          <div>
            <label className="label">کلید سرویس جستجوی زنده</label>
            <input
              className="input"
              type="password"
              value={llm.searchApiToken}
              onChange={(e) => setLlm({ ...llm, searchApiToken: e.target.value })}
              placeholder={llm.hasSearchToken ? 'برای جایگزینی کلید جدید وارد کنید' : ''}
              dir="ltr"
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={llm.usePlatformFallback}
              onChange={(e) => setLlm({ ...llm, usePlatformFallback: e.target.checked })}
            />
            در صورت نبود توکن شخصی، از کلید پلتفرم استفاده شود
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary w-fit" disabled={llmBusy || llmTestBusy}>
              {llmBusy ? 'در حال ذخیره...' : 'ذخیره LLM'}
            </button>
            <button
              type="button"
              className="btn-secondary w-fit"
              disabled={llmTestBusy}
              onClick={testLlm}
            >
              {llmTestBusy ? 'در حال تست...' : 'تست LLM'}
            </button>
          </div>
          {llmTestResult && (
            <div
              className={`rounded-lg px-3 py-3 text-sm leading-7 ${
                llmTestResult.ok
                  ? 'bg-emerald-50 text-emerald-900'
                  : 'bg-red-50 text-red-800'
              }`}
            >
              <p className="font-medium">{llmTestResult.messageFa}</p>
              {llmTestResult.ok && (
                <ul className="mt-2 space-y-1 text-xs opacity-90">
                  {llmTestResult.model && (
                    <li>
                      مدل:{' '}
                      <span className="font-mono" dir="ltr">
                        {llmTestResult.model}
                      </span>
                    </li>
                  )}
                  {llmTestResult.latencyMs != null && (
                    <li>
                      زمان پاسخ: {llmTestResult.latencyMs.toLocaleString('fa-IR')} میلی‌ثانیه
                    </li>
                  )}
                  {llmTestResult.reply && (
                    <li>
                      پاسخ مدل:{' '}
                      <span className="font-mono" dir="ltr">
                        {llmTestResult.reply}
                      </span>
                    </li>
                  )}
                </ul>
              )}
            </div>
          )}
        </form>
      )}

      {tab === 'spotPrices' && isAdmin && (
        <form onSubmit={saveSpotConfig} className="card grid max-w-2xl gap-4">
          <p className="text-sm leading-7 text-navy-800/75">
            منبع پیش‌فرض بیت‌پین است (تتر برای دلار آزاد، انس طلای دیجیتال برای گرم ۱۸ عیار).
            آدرس زیر فقط اگر بخواهید منبع دیگری بگذارید لازم است. خواندن در پس‌زمینه است و با باز شدن صفحه انجام نمی‌شود.
            فاصله را در بخش ساعت به‌روزرسانی عوض کنید.
          </p>
          <div>
            <label className="label">آدرس API جایگزین (اختیاری)</label>
            <input
              className="input"
              value={spotUri}
              onChange={(e) => setSpotUri(e.target.value)}
              placeholder="https://api.bitpin.ir/v1/mkt/markets/"
              dir="ltr"
            />
          </div>
          {spotLatest && (
            <div className="rounded-lg border border-navy-100 bg-white px-3 py-3 text-sm text-navy-800/80">
              <div>آخرین ذخیره: {formatShamsiDate(spotLatest.dateKey)}</div>
              <div className="mt-1">
                دلار:{' '}
                {spotLatest.usdIrr != null
                  ? spotLatest.usdIrr.toLocaleString('fa-IR')
                  : '—'}{' '}
                ریال
              </div>
              <div className="mt-1">
                طلا (گرم):{' '}
                {spotLatest.goldGramRial != null
                  ? spotLatest.goldGramRial.toLocaleString('fa-IR')
                  : '—'}{' '}
                ریال
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary w-fit" disabled={spotBusy}>
              {spotBusy ? 'در حال ذخیره...' : 'ذخیره آدرس'}
            </button>
            <button
              type="button"
              className="btn-secondary w-fit"
              disabled={spotBusy}
              onClick={refreshSpotPrices}
            >
              {spotBusy ? 'در حال به‌روزرسانی...' : 'به‌روزرسانی الان'}
            </button>
          </div>
          {spotFeedback && (
            <div
              className={clsx(
                'rounded-lg px-3 py-3 text-sm leading-7',
                spotFeedback.ok
                  ? 'bg-emerald-50 text-emerald-900'
                  : 'bg-red-50 text-red-800',
              )}
              role={spotFeedback.ok ? 'status' : 'alert'}
            >
              {spotFeedback.ok ? '✓ ' : '! '}
              {spotFeedback.text}
            </div>
          )}
        </form>
      )}

      {tab === 'worldApis' && isAdmin && (
        <form onSubmit={saveWorldApis} className="card grid max-w-2xl gap-4">
          <p className="text-sm leading-7 text-navy-800/75">
            این دو نشانی برای فهرست بازار بیت‌پین و قیمت جهانی یاهو فایننس استفاده می‌شوند. اگر عوض
            شوند، همگام‌سازی بعدی اقتصاد دنیا و قیمت دلار و طلا از بیت‌پین همان آدرس تازه را می‌خواند.
          </p>
          <div>
            <label className="label">آدرس API بیت‌پین</label>
            <input
              className="input"
              value={worldApis.bitpinMarketsUrl}
              onChange={(e) => setWorldApis({ ...worldApis, bitpinMarketsUrl: e.target.value })}
              placeholder="https://api.bitpin.ir/v1/mkt/markets/"
              dir="ltr"
              required
            />
          </div>
          <div>
            <label className="label">آدرس API یاهو فایننس</label>
            <input
              className="input"
              value={worldApis.yahooQuoteUrl}
              onChange={(e) => setWorldApis({ ...worldApis, yahooQuoteUrl: e.target.value })}
              placeholder="https://query1.finance.yahoo.com/v7/finance/quote"
              dir="ltr"
              required
            />
          </div>
          <button type="submit" className="btn-primary w-fit" disabled={worldApiBusy}>
            {worldApiBusy ? 'در حال ذخیره...' : 'ذخیره آدرس‌ها'}
          </button>
          {worldApiFeedback && (
            <div
              className={clsx(
                'rounded-lg px-3 py-3 text-sm leading-7',
                worldApiFeedback.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-800',
              )}
              role={worldApiFeedback.ok ? 'status' : 'alert'}
            >
              {worldApiFeedback.ok ? '✓ ' : '! '}
              {worldApiFeedback.text}
            </div>
          )}
        </form>
      )}

      {tab === 'iranMarketApi' && isAdmin && (
        <form onSubmit={saveBrsApi} className="card grid max-w-3xl gap-4">
          <p className="text-sm leading-7 text-navy-800/75">
            به‌روزرسانی نمادها، شاخص و اختیار معامله از این نشانی و توکن خوانده می‌شود. توکن در صفحه
            نشان داده نمی‌شود.
          </p>
          <div>
            <label className="label">نشانی پایه</label>
            <input
              className="input"
              value={brsForm.baseUrl}
              onChange={(e) => setBrsForm({ ...brsForm, baseUrl: e.target.value })}
              placeholder="https://Api.BrsApi.ir"
              dir="ltr"
              spellCheck={false}
              required
            />
          </div>
          <div>
            <label className="label">توکن</label>
            <input
              className="input"
              type="password"
              value={brsForm.apiToken}
              onChange={(e) => setBrsForm({ ...brsForm, apiToken: e.target.value })}
              placeholder={brsHasToken ? 'برای جایگزینی توکن جدید وارد کنید' : 'کلید وب‌سرویس'}
              dir="ltr"
              spellCheck={false}
            />
            <p className="mt-1 text-xs leading-6 text-navy-800/55">
              توکن ذخیره شده: {brsHasToken ? 'بله' : 'خیر'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary w-fit" disabled={brsBusy}>
              {brsBusy ? 'در حال انجام...' : 'ذخیره'}
            </button>
            <button type="button" className="btn-secondary w-fit" disabled={brsBusy} onClick={testBrsApi}>
              تست اتصال
            </button>
          </div>
          {brsFeedback && (
            <div
              className={clsx(
                'rounded-lg px-3 py-3 text-sm leading-7',
                brsFeedback.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-800',
              )}
              role={brsFeedback.ok ? 'status' : 'alert'}
            >
              {brsFeedback.ok ? '✓ ' : '! '}
              {brsFeedback.text}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-navy-900/10 text-navy-800/60">
                  <th className="px-2 py-2 text-right font-medium">کارکرد</th>
                  <th className="px-2 py-2 text-right font-medium">مسیر</th>
                  <th className="px-2 py-2 text-right font-medium">سقف روزانه</th>
                </tr>
              </thead>
              <tbody>
                {brsFunctions.map((row) => (
                  <tr key={row.id} className="border-b border-navy-900/5 align-top">
                    <td className="px-2 py-2">
                      <div>{row.nameFa}</div>
                      <div className="mt-1 text-xs leading-5 text-navy-800/55">{row.paramsFa}</div>
                      {row.usedByApp && (
                        <div className="mt-1 text-xs text-emerald-800">در به‌روزرسانی بازار استفاده می‌شود</div>
                      )}
                    </td>
                    <td className="px-2 py-2 font-mono text-xs" dir="ltr">
                      {row.path}
                    </td>
                    <td className="px-2 py-2">{row.dailyQuota}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </form>
      )}

      {tab === 'refreshTimes' && isAdmin && (
        <form onSubmit={saveRefreshTimes} className="card grid max-w-2xl gap-4">
          <p className="text-sm leading-7 text-navy-800/75">
            ساعت‌ها به وقت تهران است. اخبار ایران و اخبار اقتصاد دنیا فقط در همان ساعت، یک‌بار خوانده می‌شوند.
            اگر خطا بدهد همان روز دوباره تلاش نمی‌شود و یک خطا در «خطاهای مشاهده شده» می‌ماند. بازار سهام در ساعت
            زیر و فقط در پس‌زمینه خوانده می‌شود؛ اگر میلهٔ همان روز معاملاتی نیاید،
            هر ۱۵ دقیقه دوباره تلاش می‌شود و یک و دو ساعت بعد اختیار و شاخص جاافتاده هم چک می‌شود. باز کردن صفحه
            فقط آخرین دادهٔ ذخیره‌شده را نشان می‌دهد. دلار و طلا جدا از این ساعت‌ها، با فاصلهٔ ساعتی زیر و فقط در
            پس‌زمینه خوانده می‌شوند.
          </p>
          <div>
            <label className="label">ساعت اخبار ایران</label>
            <input
              className="input max-w-[10rem]"
              type="time"
              dir="ltr"
              value={clockValue(refreshTimes.iranNewsHour, refreshTimes.iranNewsMinute)}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (!Number.isInteger(h) || !Number.isInteger(m)) return;
                setRefreshTimes({ ...refreshTimes, iranNewsHour: h, iranNewsMinute: m });
              }}
            />
          </div>
          <div>
            <label className="label">ساعت اقتصاد دنیا</label>
            <input
              className="input max-w-[10rem]"
              type="time"
              dir="ltr"
              value={clockValue(refreshTimes.worldHour, refreshTimes.worldMinute)}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (!Number.isInteger(h) || !Number.isInteger(m)) return;
                setRefreshTimes({ ...refreshTimes, worldHour: h, worldMinute: m });
              }}
            />
          </div>
          <div>
            <label className="label">ساعت بازار سهام ایران</label>
            <input
              className="input max-w-[10rem]"
              type="time"
              dir="ltr"
              value={clockValue(refreshTimes.marketHour, refreshTimes.marketMinute)}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (!Number.isInteger(h) || !Number.isInteger(m)) return;
                setRefreshTimes({ ...refreshTimes, marketHour: h, marketMinute: m });
              }}
            />
          </div>
          <div>
            <label className="label">ساعت صورت‌های مالی کدال</label>
            <input
              className="input max-w-[10rem]"
              type="time"
              dir="ltr"
              value={clockValue(refreshTimes.codalHour, refreshTimes.codalMinute)}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (!Number.isInteger(h) || !Number.isInteger(m)) return;
                setRefreshTimes({ ...refreshTimes, codalHour: h, codalMinute: m });
              }}
            />
            <p className="mt-1 text-xs leading-6 text-navy-800/55">
              روزی یک‌بار صورت‌های مالی تازهٔ کدال دانلود و آنالیز می‌شود؛ بازهٔ تاریخ در تب «به‌روزرسانی اطلاعات از کدال» است.
            </p>
          </div>
          <div>
            <label className="label">ساعت بازار طلای جهانی</label>
            <input
              className="input max-w-[10rem]"
              type="time"
              dir="ltr"
              value={clockValue(refreshTimes.goldHour, refreshTimes.goldMinute)}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (!Number.isInteger(h) || !Number.isInteger(m)) return;
                setRefreshTimes({ ...refreshTimes, goldHour: h, goldMinute: m });
              }}
            />
            <p className="mt-1 text-xs leading-6 text-navy-800/55">
              روزی یک‌بار ذخایر صندوق بین‌المللی پول و موجودی صندوق‌های طلا خوانده می‌شود و پیش‌بینی هر چهار مقیاس پرسیده می‌شود.
            </p>
          </div>
          <div>
            <label className="label">فاصلهٔ دلار و طلا (ساعت)</label>
            <input
              className="input max-w-[10rem]"
              type="number"
              min={1}
              max={24}
              step={1}
              dir="ltr"
              value={refreshTimes.spotIntervalHours}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (!Number.isInteger(n)) return;
                setRefreshTimes({ ...refreshTimes, spotIntervalHours: n });
              }}
            />
            <p className="mt-1 text-xs leading-6 text-navy-800/55">
              ۱ یعنی هر ساعت. صفحهٔ اقتصاد فقط قیمت ذخیره‌شده را نشان می‌دهد.
            </p>
          </div>
          <button type="submit" className="btn-primary w-fit" disabled={refreshTimeBusy}>
            {refreshTimeBusy ? 'در حال ذخیره...' : 'ذخیره ساعت‌ها'}
          </button>
          {refreshTimeFeedback && (
            <div
              className={clsx(
                'rounded-lg px-3 py-3 text-sm leading-7',
                refreshTimeFeedback.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-800',
              )}
              role={refreshTimeFeedback.ok ? 'status' : 'alert'}
            >
              {refreshTimeFeedback.ok ? '✓ ' : '! '}
              {refreshTimeFeedback.text}
            </div>
          )}
        </form>
      )}

      {tab === 'codalSync' && isAdmin && <CodalSyncPanel />}

      {tab === 'newsIngest' && isAdmin && <NewsIngestPanel />}

      {tab === 'telegramAssistant' && isAdmin && (
        <form onSubmit={saveAssistant} className="card grid max-w-2xl gap-4">
          <p className="text-sm leading-7 text-navy-800/75">
            این ربات دوطرفه است و با ربات یک‌طرفهٔ خلاصهٔ صبح فرق دارد. توکن جدا از BotFather بسازید.
            سؤال را به فارسی جواب می‌دهد، لینک صفحه را ترجمه یا خلاصه می‌کند، PDF را به PDF فارسی راست‌چین
            برمی‌گرداند، و لینک یوتیوب را به متن و فایل صوتی فارسی تبدیل می‌کند. کارهای طولانی با پیام صبر همراه است.
          </p>
          {assistMeta.deepLink && (
            <p className="text-sm">
              لینک ربات:
              <br />
              <a className="font-mono underline" href={assistMeta.deepLink} target="_blank" rel="noreferrer" dir="ltr">
                {assistMeta.deepLink}
              </a>
            </p>
          )}
          <div>
            <label className="label">نام ربات</label>
            <input
              className="input"
              value={assistForm.botNameFa}
              onChange={(e) => setAssistForm({ ...assistForm, botNameFa: e.target.value })}
              placeholder="دستیار سبدیار"
            />
          </div>
          <div>
            <label className="label">نام کاربری ربات (بدون @)</label>
            <input
              className="input"
              value={assistForm.botUsername}
              onChange={(e) => setAssistForm({ ...assistForm, botUsername: e.target.value })}
              placeholder="my_assistant_bot"
              dir="ltr"
            />
          </div>
          <div>
            <label className="label">توکن ربات</label>
            <input
              className="input"
              type="password"
              value={assistForm.botToken}
              onChange={(e) => setAssistForm({ ...assistForm, botToken: e.target.value })}
              placeholder={assistMeta.hasToken ? 'برای جایگزینی توکن جدید وارد کنید' : 'از BotFather'}
              dir="ltr"
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={assistForm.enabled}
              onChange={(e) => setAssistForm({ ...assistForm, enabled: e.target.checked })}
            />
            دستیار فعال باشد و به پیام‌ها جواب بدهد
          </label>
          <div className="rounded-lg border border-navy-100 bg-white px-3 py-3 text-sm text-navy-800/80">
            توکن ذخیره شده: {assistMeta.hasToken ? 'بله' : 'خیر'}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary w-fit" disabled={assistBusy}>
              {assistBusy ? 'در حال ذخیره...' : 'ذخیره دستیار'}
            </button>
            <button
              type="button"
              className="btn-secondary w-fit"
              disabled={assistBusy || !assistMeta.hasToken}
              onClick={testAssistant}
            >
              تست اتصال
            </button>
          </div>
          {assistFeedback && (
            <div
              className={clsx(
                'rounded-lg px-3 py-3 text-sm leading-7',
                assistFeedback.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-800',
              )}
              role={assistFeedback.ok ? 'status' : 'alert'}
            >
              {assistFeedback.ok ? '✓ ' : '! '}
              {assistFeedback.text}
            </div>
          )}
        </form>
      )}

      {tab === 'onlineUsers' && isAdmin && <OnlineUsersPanel />}

      {tab === 'mobileLogin' && isAdmin && (
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold">ورود از طریق موبایل</h2>
          <p className="text-sm leading-7 text-navy-800/70">
            این مسیر در منوی سایت نیست. فقط آی‌پی، موقعیت با اجازهٔ مرورگر و شمارهٔ موبایل ذخیره می‌شود. ارسال پیامک هنوز وصل نیست.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={mobileLoginEnabled}
              disabled={mobileLoginBusy}
              onChange={(e) => saveMobileLoginEnabled(e.target.checked).catch(() => undefined)}
            />
            ورود با موبایل فعال باشد
          </label>
          <button
            type="button"
            className="btn-secondary w-fit"
            disabled={mobileLoginBusy || mobileLoginRows.length === 0}
            onClick={() => clearMobileLoginLogs().catch(() => undefined)}
          >
            حذف لاگ‌ها
          </button>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-navy-900/10 text-navy-800/60">
                  <th className="px-2 py-2 text-start font-medium">زمان</th>
                  <th className="px-2 py-2 text-start font-medium">آی‌پی</th>
                  <th className="px-2 py-2 text-start font-medium">موقعیت</th>
                  <th className="px-2 py-2 text-start font-medium">موبایل</th>
                </tr>
              </thead>
              <tbody>
                {mobileLoginRows.map((row) => (
                  <tr key={row.id} className="border-b border-navy-900/5">
                    <td className="px-2 py-2 whitespace-nowrap">{formatShamsiDateTime(row.updatedAt)}</td>
                    <td className="px-2 py-2" dir="ltr">{row.ip || '—'}</td>
                    <td className="px-2 py-2" dir="ltr">{row.location || '—'}</td>
                    <td className="px-2 py-2" dir="ltr">{row.mobilePhone || '—'}</td>
                  </tr>
                ))}
                {mobileLoginRows.length === 0 && (
                  <tr>
                    <td className="px-2 py-4 text-navy-800/50" colSpan={4}>
                      هنوز رکوردی ثبت نشده است.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'llmErrors' && isAdmin && (
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold">خطاهای مشاهده شده</h2>
          <p className="text-sm leading-7 text-navy-800/70">
            خطای مدل زبانی، خطای بک‌اند و خطای سیستم، چه با دکمه و چه خودکار، با متن فنی اینجا می‌ماند.
          </p>
          <button
            type="button"
            className="btn-secondary w-fit"
            disabled={llmErrorsBusy || llmErrors.length === 0}
            onClick={() => clearLlmErrors().catch(() => undefined)}
          >
            حذف خطاها
          </button>
          <div className="space-y-3">
            {llmErrors.map((row) => (
              <article key={row.id} className="rounded-lg border border-navy-900/10 bg-white px-3 py-3">
                <p className="text-sm text-navy-900">
                  {formatShamsiDateTime(row.createdAt)}
                  {row.purpose ? (
                    <>
                      {' · '}
                      <span dir="ltr">{errorPurposeFa(row.purpose)}</span>
                    </>
                  ) : null}
                  {row.statusCode != null ? ` · ${row.statusCode}` : ''}
                </p>
                <pre
                  className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs leading-6 text-navy-800/80"
                  dir="ltr"
                >
                  {row.detail || row.message}
                </pre>
              </article>
            ))}
            {llmErrors.length === 0 && (
              <p className="text-sm text-navy-800/50">خطایی ثبت نشده است.</p>
            )}
          </div>
        </section>
      )}

      {tab === 'fees' && isAdmin && (
        <form className="card space-y-4" onSubmit={(e) => saveTradeFees(e).catch(() => undefined)}>
          <h2 className="text-lg font-semibold">کارمزدها</h2>
          <p className="text-sm leading-7 text-navy-800/70">
            عدد را به درصد بنویسید. مثلاً ۰٫۵ یعنی نیم‌درصد از مبلغ معامله. سهام، صندوق، صندوق طلا و اختیار از کارمزد بازار سهام تهران استفاده می‌کنند. تا وقتی صفر باشد، از سود کسر نمی‌شود.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {FEE_FIELDS.map((field) => (
              <label key={field.key} className="block space-y-1 text-sm">
                <span>{field.label}</span>
                <input
                  className="input tabular-nums"
                  inputMode="decimal"
                  value={feeForm[field.key]}
                  disabled={feeBusy}
                  onChange={(e) => setFeeForm((prev) => ({ ...prev, [field.key]: e.target.value }))}
                />
              </label>
            ))}
          </div>
          <button type="submit" className="btn-primary" disabled={feeBusy}>
            {feeBusy ? '...' : 'ذخیره کارمزدها'}
          </button>
        </form>
      )}
        </div>
      </div>
    </div>
  );
}
