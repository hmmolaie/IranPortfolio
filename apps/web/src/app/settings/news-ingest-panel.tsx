'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';

type Status = { hasKey: boolean; apiKey: string; updatedAt: string | null };

const IRAN_PATH = '/api/get_x_news_for_Iran';
const WORLD_PATH = '/api/get_x_news_for_world_economy';

export function NewsIngestPanel() {
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  useEffect(() => {
    api<Status>('/news-ingest')
      .then((row) => {
        setStatus(row);
        setApiKey(row.apiKey ?? '');
      })
      .catch((e) => toast.error((e as Error).message));
    // فقط یک‌بار هنگام باز شدن تب
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function generate() {
    setBusy(true);
    try {
      const row = await api<Status>('/news-ingest/generate', { method: 'POST' });
      setStatus(row);
      setApiKey(row.apiKey ?? '');
      toast.success('کلید تازه ساخته شد. کلید قبلی دیگر کار نمی‌کند.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    try {
      const row = await api<Status>('/news-ingest', { method: 'PUT', body: JSON.stringify({ apiKey }) });
      setStatus(row);
      setApiKey(row.apiKey ?? '');
      toast.success('کلید ذخیره شد.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card max-w-3xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold">دریافت اخبار از طریق API</h2>
        <p className="mt-2 text-sm leading-7 text-navy-800/70">
          این دو مسیر بدون ورود کاربر باز هستند و خبر را در صفحهٔ اخبار ایران و اقتصاد دنیا می‌نویسند. هر فراخوانی باید کلید را بفرستد.
        </p>
      </div>

      <div className="space-y-3">
        <label className="block text-sm">
          <span className="mb-1 block text-navy-800/70">کلید API</span>
          <input
            className="input w-full"
            dir="ltr"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="هنوز کلیدی نیست"
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void generate()}>
            {busy ? 'در حال انجام...' : 'ساخت کلید جدید'}
          </button>
          <button type="button" className="btn-primary" disabled={busy || apiKey.trim().length < 16} onClick={() => void save()}>
            ذخیرهٔ کلید
          </button>
        </div>
        <p className="text-xs text-navy-800/55">
          {status?.hasKey ? 'یک کلید فعال است.' : 'تا وقتی کلید ذخیره نشود، هر دو مسیر خطای احراز هویت می‌دهند.'}
        </p>
      </div>

      <div className="space-y-2 text-sm">
        <p className="font-medium">اخبار ایران</p>
        <p className="text-navy-800/70">
          خبر همان روز در صفحهٔ اخبار ایران اضافه می‌شود. سقف روز هفت خبر کلان و سه فرصت است.
        </p>
        <code className="block overflow-x-auto rounded-lg bg-navy-50 px-3 py-2 text-xs" dir="ltr">
          {origin}
          {IRAN_PATH}
        </code>
      </div>

      <div className="space-y-2 text-sm">
        <p className="font-medium">اقتصاد دنیا</p>
        <p className="text-navy-800/70">خبر در صفحهٔ اقتصاد دنیا اضافه می‌شود. حداکثر پنج خبر برای هر روز.</p>
        <code className="block overflow-x-auto rounded-lg bg-navy-50 px-3 py-2 text-xs" dir="ltr">
          {origin}
          {WORLD_PATH}
        </code>
      </div>

      <div className="space-y-3 text-sm leading-7">
        <p className="font-medium">راهنمای فراخوانی</p>
        <p>روش درخواست برای هر دو مسیر:</p>
        <code className="block rounded-lg bg-navy-50 px-3 py-2 text-xs" dir="ltr">
          POST
        </code>
        <p>کلید را در این سرآیند بفرستید:</p>
        <code className="block rounded-lg bg-navy-50 px-3 py-2 text-xs" dir="ltr">
          X-Api-Key
        </code>
        <p>بدنه از نوع JSON است. عنوان تکراری همان روز ذخیره نمی‌شود.</p>
        <p>نمونهٔ اخبار ایران:</p>
        <pre className="overflow-x-auto rounded-lg bg-navy-50 px-3 py-2 text-xs leading-6" dir="ltr">{`curl -X POST '${origin}${IRAN_PATH}' \\
  -H 'Content-Type: application/json' \\
  -H 'X-Api-Key: YOUR_KEY' \\
  -d '{
    "summaryFa": "خلاصهٔ روز",
    "items": [
      {
        "titleFa": "عنوان خبر",
        "summaryFa": "متن خبر حداقل ده نویسه",
        "marketImpactFa": "اثر روی بازار",
        "impactDirection": "bullish",
        "category": "macro",
        "relevanceScore": 8
      }
    ]
  }'`}</pre>
        <p>
          برای فرصت سرمایه‌گذاری، فیلد دسته را روی مقدار فرصت بگذارید. مقدارهای مجاز جهت اثر: صعودی، نزولی، خنثی و مختلط با همین شناسه‌های انگلیسی در نمونه.
        </p>
        <p>دستهٔ خبر کلان:</p>
        <code className="block rounded-lg bg-navy-50 px-3 py-2 text-xs" dir="ltr">
          macro
        </code>
        <p>دستهٔ فرصت:</p>
        <code className="block rounded-lg bg-navy-50 px-3 py-2 text-xs" dir="ltr">
          opportunity
        </code>
        <p>نمونهٔ اقتصاد دنیا:</p>
        <pre className="overflow-x-auto rounded-lg bg-navy-50 px-3 py-2 text-xs leading-6" dir="ltr">{`curl -X POST '${origin}${WORLD_PATH}' \\
  -H 'Content-Type: application/json' \\
  -H 'X-Api-Key: YOUR_KEY' \\
  -d '{
    "summaryFa": "خلاصهٔ اقتصاد جهان",
    "items": [
      {
        "titleFa": "عنوان خبر",
        "summaryFa": "متن خبر حداقل ده نویسه",
        "assetImpactFa": "اثر روی نفت یا طلا",
        "iranImpactFa": "اثر روی اقتصاد ایران",
        "impactDirection": "bearish",
        "relevanceScore": 7
      }
    ]
  }'`}</pre>
        <p>پاسخ موفق تعداد خبرهای ثبت‌شده و ردشده را برمی‌گرداند. بدون کلید یا با کلید نادرست، درخواست رد می‌شود.</p>
      </div>
    </div>
  );
}
