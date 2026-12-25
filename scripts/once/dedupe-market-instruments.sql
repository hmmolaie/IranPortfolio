-- یک‌بار اجرا روی سرور: حذف نمادهای تکراری بازار
--
-- فملي و فملی یک نمادند. فملی2 و فملی3 اگر خود فملی باشد اضافه است.
-- فاصلهٔ داخل نماد مثل «آ س پ» می‌ماند. رقم اوراق مثل اخزا202 پسوند تابلو نیست.
-- اختیار پسوند تابلو ندارد و فقط ی/ک تکراری‌اش یکی می‌شود.
--
-- ردیف نگه‌داشته‌شده تازه‌ترین قیمت، بعد شناسهٔ بورسی، بعد نماد فارسی را دارد.
-- سابقهٔ سبد، صورت مالی، سهامدار و روزهای قیمتِ جامانده به همان ردیف منتقل می‌شود.
-- بعد ردیف اضافه پاک می‌شود.
--
-- پیش از اجرا API را با یکسان‌سازی نماد مستقر کنید تا اینجست شب دوباره اضافه نسازد.
-- از ریشهٔ مخزن روی سرور:
--
--   docker compose exec -T db psql -U sabadyar -d sabadyar -v ON_ERROR_STOP=1 < scripts/once/dedupe-market-instruments.sql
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

-- پیش‌نمایش خانوادهٔ فملی و شمار تکراری‌ها، پیش از هر حذف
SELECT i.symbol, i."assetType", i."isActive", i."insCode",
       (SELECT max(pb."tradeDate") FROM "PriceBar" pb WHERE pb."instrumentId" = i.id) AS last_date
FROM "Instrument" i
WHERE sabadyar_canon_symbol(i.symbol) LIKE 'فملی%'
ORDER BY i."assetType", i.symbol;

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
  count(*) FILTER (WHERE s.id <> f.keep_id) AS extras,
  count(*) FILTER (WHERE s.id <> f.keep_id AND sabadyar_board_base(s.canon) IS NULL) AS fold_extras,
  count(*) FILTER (WHERE s.id <> f.keep_id AND sabadyar_board_base(s.canon) IS NOT NULL) AS board_extras
FROM scored s
JOIN fold_winner w ON w."assetType" = s."assetType" AND w.canon = s.canon
JOIN final_keep f ON f.winner_id = w.id;

BEGIN;

CREATE TEMP TABLE scored AS
SELECT
  i.id,
  i.symbol,
  i."nameFa",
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
  w."assetType",
  w.canon,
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

CREATE TEMP TABLE keep_ids AS
SELECT DISTINCT keep_id AS id FROM final_keep;

-- روزهای قیمتی که فقط روی ردیف اضافه هستند به نماد اصلی می‌روند
INSERT INTO "PriceBar" (id, "instrumentId", "tradeDate", "lastPrice", "closePrice", eps, pe, volume, raw, "createdAt")
SELECT
  'm' || replace(gen_random_uuid()::text, '-', ''),
  moved.keep_id,
  moved."tradeDate",
  moved."lastPrice",
  moved."closePrice",
  moved.eps,
  moved.pe,
  moved.volume,
  moved.raw,
  moved."createdAt"
FROM (
  SELECT DISTINCT ON (d.keep_id, pb."tradeDate")
    d.keep_id,
    pb."tradeDate",
    pb."lastPrice",
    pb."closePrice",
    pb.eps,
    pb.pe,
    pb.volume,
    pb.raw,
    pb."createdAt"
  FROM "PriceBar" pb
  JOIN drop_map d ON d.drop_id = pb."instrumentId"
  WHERE NOT EXISTS (
    SELECT 1
    FROM "PriceBar" k
    WHERE k."instrumentId" = d.keep_id
      AND k."tradeDate" = pb."tradeDate"
  )
  ORDER BY d.keep_id, pb."tradeDate", pb."createdAt" DESC
) moved;

UPDATE "SnapshotItem" item
SET "instrumentId" = d.keep_id
FROM drop_map d
WHERE item."instrumentId" = d.drop_id;

UPDATE "FinancialStatement" st
SET
  "instrumentId" = d.keep_id,
  symbol = keep.canon
FROM drop_map d
JOIN scored keep ON keep.id = d.keep_id
WHERE st."instrumentId" = d.drop_id;

UPDATE "InstrumentProfile" p
SET "instrumentId" = d.keep_id
FROM drop_map d
WHERE p."instrumentId" = d.drop_id
  AND NOT EXISTS (
    SELECT 1 FROM "InstrumentProfile" k WHERE k."instrumentId" = d.keep_id
  );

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

CREATE TEMP TABLE drop_ins AS
SELECT d.keep_id, i."insCode"
FROM drop_map d
JOIN "Instrument" i ON i.id = d.drop_id
WHERE i."insCode" IS NOT NULL;

UPDATE "Instrument"
SET "insCode" = NULL
WHERE id IN (SELECT drop_id FROM drop_map)
  AND "insCode" IS NOT NULL;

UPDATE "Instrument" k
SET "insCode" = x."insCode"
FROM (
  SELECT DISTINCT ON (keep_id) keep_id, "insCode"
  FROM drop_ins
  ORDER BY keep_id
) x
WHERE k.id = x.keep_id
  AND k."insCode" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "Instrument" o WHERE o."insCode" = x."insCode"
  );

DELETE FROM "Instrument"
WHERE id IN (SELECT drop_id FROM drop_map);

UPDATE "Instrument" i
SET
  symbol = s.canon,
  "nameFa" = COALESCE(NULLIF(sabadyar_fold_fa(i."nameFa"), ''), i."nameFa"),
  "isActive" = true,
  "updatedAt" = NOW()
FROM scored s
JOIN keep_ids k ON k.id = s.id
WHERE i.id = s.id
  AND (
    i.symbol IS DISTINCT FROM s.canon
    OR i."nameFa" IS DISTINCT FROM COALESCE(NULLIF(sabadyar_fold_fa(i."nameFa"), ''), i."nameFa")
    OR i."isActive" = false
  );

-- غربال روزانه و کدال نماد را به‌صورت متن نگه می‌دارند
DELETE FROM "StockScreenDaily" s
WHERE s.symbol IS DISTINCT FROM sabadyar_canon_symbol(s.symbol)
  AND EXISTS (
    SELECT 1
    FROM "StockScreenDaily" k
    WHERE k."tradeDate" = s."tradeDate"
      AND k.symbol = sabadyar_canon_symbol(s.symbol)
  );

UPDATE "StockScreenDaily"
SET symbol = sabadyar_canon_symbol(symbol)
WHERE symbol IS DISTINCT FROM sabadyar_canon_symbol(symbol);

DELETE FROM "StockScreenDaily" s
WHERE sabadyar_board_base(s.symbol) IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM "StockScreenDaily" b
    WHERE b."tradeDate" = s."tradeDate"
      AND b.symbol = sabadyar_board_base(s.symbol)
  );

DELETE FROM "CodalNoticeFetch" f
WHERE f.symbol IS DISTINCT FROM sabadyar_canon_symbol(f.symbol)
  AND EXISTS (
    SELECT 1 FROM "CodalNoticeFetch" k WHERE k.symbol = sabadyar_canon_symbol(f.symbol)
  );

UPDATE "CodalNoticeFetch"
SET symbol = sabadyar_canon_symbol(symbol)
WHERE symbol IS DISTINCT FROM sabadyar_canon_symbol(symbol);

UPDATE "CodalNotice"
SET symbol = sabadyar_canon_symbol(symbol)
WHERE symbol IS DISTINCT FROM sabadyar_canon_symbol(symbol);

UPDATE "FinancialStatement"
SET symbol = sabadyar_canon_symbol(symbol)
WHERE symbol IS DISTINCT FROM sabadyar_canon_symbol(symbol);

SELECT count(*) AS instruments_after FROM "Instrument" WHERE "assetType" <> 'INDEX';

SELECT i.symbol, i."assetType", i."isActive", i."insCode"
FROM "Instrument" i
WHERE sabadyar_canon_symbol(i.symbol) LIKE 'فملی%'
ORDER BY i."assetType", i.symbol;

COMMIT;

DROP FUNCTION IF EXISTS sabadyar_board_base(text);
DROP FUNCTION IF EXISTS sabadyar_canon_symbol(text);
DROP FUNCTION IF EXISTS sabadyar_fold_fa(text);
