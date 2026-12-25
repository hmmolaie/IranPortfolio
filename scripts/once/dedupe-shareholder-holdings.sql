-- یک‌بار اجرا روی سرور: حذف مالکیت تابلو ۲ و ۳ و نماد تکراری از سهامداران عمده
--
-- صفحهٔ سهامدار همهٔ ردیف‌های ShareholderHolding را نشان می‌دهد، حتی اگر نماد
-- از فهرست بازار کنار رفته باشد. وامد2 و وامد3 و کگل2#… همان مالکیت نماد پایه هستند.
-- فاصلهٔ داخل نماد مثل «آ س پ» می‌ماند. رقم اوراق مثل اخزا202 پسوند تابلو نیست.
--
-- اگر همان سهامدار در همان روز روی نماد اصلی ردیف داشته باشد، ردیف اضافه پاک می‌شود.
-- اگر فقط روی تابلو ۲ یا ۳ ردیف باشد، همان ردیف به نماد اصلی منتقل می‌شود.
-- خود نمادها را این اسکریپت پاک نمی‌کند؛ برای آن scripts/once/dedupe-market-instruments.sql است.
--
-- از ریشهٔ مخزن روی سرور:
--
--   docker compose exec -T db psql -U sabadyar -d sabadyar -v ON_ERROR_STOP=1 < scripts/once/dedupe-shareholder-holdings.sql
--
-- اجرای دوباره چیزی برای حذف پیدا نمی‌کند.

\set ON_ERROR_STOP on

DROP FUNCTION IF EXISTS sabadyar_fold_fa(text);
DROP FUNCTION IF EXISTS sabadyar_canon_symbol(text);
DROP FUNCTION IF EXISTS sabadyar_board_base(text);

CREATE FUNCTION sabadyar_fold_fa(s text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(regexp_replace(
    replace(replace(replace(replace(replace(replace(coalesce(s, ''),
      'ي', 'ی'), 'ى', 'ی'), 'ك', 'ک'), 'ة', 'ه'),
      chr(8204), ''), chr(8205), ''),
    '\s+', ' ', 'g'));
$$;

CREATE FUNCTION sabadyar_canon_symbol(s text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT sabadyar_fold_fa(regexp_replace(coalesce(s, ''), '#.*$', ''));
$$;

CREATE FUNCTION sabadyar_board_base(s text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN c ~ '[^0-9۰-۹٠-٩][1-9۱-۹١٢٣٤٥٦٧٨٩]$'
      THEN btrim(left(c, char_length(c) - 1))
    ELSE NULL
  END
  FROM (SELECT sabadyar_canon_symbol(s) AS c) q;
$$;

-- پیش‌نمایش بانک سپه و شمار ردیف‌های اضافه، پیش از هر حذف
SELECT i.symbol, h.percent, h.shares, h."tradeDate"
FROM "ShareholderHolding" h
JOIN "Instrument" i ON i.id = h."instrumentId"
WHERE h."shareholderId" = 'cmx6govmz0ult01od3jc529bz'
  AND h."tradeDate" = (
    SELECT max(h2."tradeDate")
    FROM "ShareholderHolding" h2
    WHERE h2."shareholderId" = h."shareholderId"
      AND h2."instrumentId" = h."instrumentId"
  )
ORDER BY i.symbol;

WITH scored AS (
  SELECT
    i.id,
    i."assetType",
    sabadyar_canon_symbol(i.symbol) AS canon
  FROM "Instrument" i
  WHERE i."assetType" <> 'INDEX'
),
fold_winner AS (
  SELECT DISTINCT ON (s."assetType", s.canon)
    s.id,
    s."assetType",
    s.canon
  FROM scored s
  JOIN "Instrument" i ON i.id = s.id
  ORDER BY
    s."assetType",
    s.canon,
    (SELECT max(pb."tradeDate") FROM "PriceBar" pb WHERE pb."instrumentId" = i.id) DESC NULLS LAST,
    (i."insCode" IS NOT NULL) DESC,
    (i.symbol = s.canon) DESC,
    i."isActive" DESC,
    i.id
),
final_keep AS (
  SELECT
    w.id AS winner_id,
    COALESCE(b.id, w.id) AS keep_id
  FROM fold_winner w
  LEFT JOIN fold_winner b
    ON b."assetType" = w."assetType"
   AND w."assetType" <> 'OPTION'
   AND b.canon = sabadyar_board_base(w.canon)
)
SELECT
  count(*) AS extra_holdings,
  count(DISTINCT h."shareholderId") AS holders,
  count(DISTINCT h."instrumentId") AS extra_instruments
FROM "ShareholderHolding" h
JOIN scored s ON s.id = h."instrumentId"
JOIN fold_winner w ON w."assetType" = s."assetType" AND w.canon = s.canon
JOIN final_keep f ON f.winner_id = w.id
WHERE s.id <> f.keep_id;

BEGIN;

CREATE TEMP TABLE scored AS
SELECT
  i.id,
  i.symbol,
  i."assetType",
  i."insCode",
  i."isActive",
  sabadyar_canon_symbol(i.symbol) AS canon,
  (SELECT max(pb."tradeDate") FROM "PriceBar" pb WHERE pb."instrumentId" = i.id) AS last_date
FROM "Instrument" i
WHERE i."assetType" <> 'INDEX';

CREATE TEMP TABLE fold_winner AS
SELECT DISTINCT ON ("assetType", canon)
  id,
  "assetType",
  canon
FROM scored
ORDER BY
  "assetType",
  canon,
  last_date DESC NULLS LAST,
  ("insCode" IS NOT NULL) DESC,
  (symbol = canon) DESC,
  "isActive" DESC,
  id;

CREATE TEMP TABLE final_keep AS
SELECT
  w.id AS winner_id,
  COALESCE(b.id, w.id) AS keep_id
FROM fold_winner w
LEFT JOIN fold_winner b
  ON b."assetType" = w."assetType"
 AND w."assetType" <> 'OPTION'
 AND b.canon = sabadyar_board_base(w.canon);

CREATE TEMP TABLE drop_map AS
SELECT s.id AS drop_id, f.keep_id
FROM scored s
JOIN fold_winner w ON w."assetType" = s."assetType" AND w.canon = s.canon
JOIN final_keep f ON f.winner_id = w.id
WHERE s.id <> f.keep_id;

INSERT INTO drop_map (drop_id, keep_id)
SELECT i.id, k.id
FROM "Instrument" i
JOIN "Instrument" k
  ON k."assetType" = i."assetType"
 AND sabadyar_canon_symbol(k.symbol) = sabadyar_board_base(i.symbol)
 AND k.symbol NOT LIKE '%#%'
WHERE i."assetType" NOT IN ('INDEX', 'OPTION')
  AND sabadyar_board_base(i.symbol) IS NOT NULL
  AND i.id <> k.id
  AND NOT EXISTS (SELECT 1 FROM drop_map d WHERE d.drop_id = i.id);

INSERT INTO drop_map (drop_id, keep_id)
SELECT i.id, k.id
FROM "Instrument" i
JOIN "Instrument" k
  ON k."assetType" = i."assetType"
 AND sabadyar_canon_symbol(k.symbol) = sabadyar_canon_symbol(i.symbol)
 AND k.symbol NOT LIKE '%#%'
 AND k.id <> i.id
WHERE i.symbol LIKE '%#%'
  AND NOT EXISTS (SELECT 1 FROM drop_map d WHERE d.drop_id = i.id);

-- ردیفی که نماد اصلی همان روز ندارد به نماد اصلی می‌رود
UPDATE "ShareholderHolding" h
SET "instrumentId" = d.keep_id
FROM drop_map d
WHERE h."instrumentId" = d.drop_id
  AND NOT EXISTS (
    SELECT 1
    FROM "ShareholderHolding" k
    WHERE k."shareholderId" = h."shareholderId"
      AND k."instrumentId" = d.keep_id
      AND k."tradeDate" = h."tradeDate"
  );

DELETE FROM "ShareholderHolding" h
WHERE h."instrumentId" IN (SELECT drop_id FROM drop_map);

SELECT count(*) AS holdings_after FROM "ShareholderHolding";

SELECT i.symbol, h.percent, h.shares, h."tradeDate"
FROM "ShareholderHolding" h
JOIN "Instrument" i ON i.id = h."instrumentId"
WHERE h."shareholderId" = 'cmx6govmz0ult01od3jc529bz'
  AND h."tradeDate" = (
    SELECT max(h2."tradeDate")
    FROM "ShareholderHolding" h2
    WHERE h2."shareholderId" = h."shareholderId"
      AND h2."instrumentId" = h."instrumentId"
  )
ORDER BY i.symbol;

COMMIT;

DROP FUNCTION IF EXISTS sabadyar_board_base(text);
DROP FUNCTION IF EXISTS sabadyar_canon_symbol(text);
DROP FUNCTION IF EXISTS sabadyar_fold_fa(text);
