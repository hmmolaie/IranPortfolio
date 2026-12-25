#!/usr/bin/env python3
"""دانلود اکسل صورت وضعیت پورتفوی صندوق از کدال.

فقط پیوست اکسل ردیف‌هایی را می‌گیرد که عنوانشان «صورت وضعیت پورتفوی صندوق سرمایه گذاری» دارد.
نام فایل: نماد - نام شرکت - عنوان بدون تاریخ آخر - تاریخ بدون /
اگر فایل در پوشهٔ data باشد آن ردیف رد می‌شود. بعد از ساختن ۱۰۰ فایل تازه برنامه تمام می‌شود.
"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
PROGRESS = ROOT / "progress.json"
SEARCH_URL = "https://search.codal.ir/api/search/v2/q"
SITE_URL = "https://www.codal.ir"
TITLE_MARKS = (
    "صورت وضعیت پورتفوی صندوق سرمایه گذاری",
    "صورت وضعیت پرتفوی صندوق سرمایه گذاری",
)
TARGET_FILES = 100
MAX_PAGES = 800
PAGE_PAUSE_SEC = 6.0
DOWNLOAD_PAUSE_SEC = 8.0
MAX_BYTES = 40 * 1024 * 1024
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

SEARCH_PARAMS = {
    "Audited": "true",
    "AuditorRef": "-1",
    "Category": "3",
    "Childs": "true",
    "CompanyState": "-1",
    "CompanyType": "-1",
    "Consolidatable": "true",
    "IsNotAudited": "false",
    "Length": "-1",
    "LetterType": "8",
    "Mains": "true",
    "NotAudited": "true",
    "NotConsolidatable": "true",
    "Publisher": "false",
    "TracingNo": "-1",
    "search": "true",
}


def latin_digits(text: str) -> str:
    table = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
    return text.translate(table)


def fold(text: str) -> str:
    text = latin_digits(text or "")
    text = text.replace("ي", "ی").replace("ى", "ی").replace("ك", "ک").replace("ة", "ه")
    text = text.replace("\u200c", " ").replace("\u200f", "").replace("\u200e", "")
    return re.sub(r"\s+", " ", text).strip()


def title_matches(title: str) -> bool:
    folded = fold(title)
    return any(mark in folded for mark in TITLE_MARKS)


def trailing_date(title: str) -> str | None:
    folded = latin_digits(title)
    match = re.search(r"(1[34]\d{2})[/\-](\d{1,2})[/\-](\d{1,2})\s*$", folded)
    if not match:
        return None
    year, month, day = match.group(1), int(match.group(2)), int(match.group(3))
    if month < 1 or month > 12 or day < 1 or day > 31:
        return None
    return f"{year}{month:02d}{day:02d}"


def title_without_trailing_date(title: str) -> str:
    cleaned = latin_digits(title).strip()
    return re.sub(r"\s*1[34]\d{2}[/\-]\d{1,2}[/\-]\d{1,2}\s*$", "", cleaned).strip()


def safe_part(text: str) -> str:
    text = fold(text)
    text = re.sub(r'[<>:"/\\|?*]', " ", text)
    text = re.sub(r"\s+", " ", text).strip(" .")
    return text or "بدون‌نام"


def file_stem(symbol: str, company: str, title: str, date_key: str) -> str:
    title_part = title_without_trailing_date(title) or fold(title)
    stem = " - ".join(
        [
            safe_part(symbol),
            safe_part(company),
            safe_part(title_part),
            date_key,
        ]
    )
    # مسیر ویندوز؛ پسوند جدا حساب می‌شود
    if len(stem) > 180:
        stem = stem[:180].rstrip(" .")
    return stem


def saved_count() -> int:
    total = 0
    for path in DATA.iterdir():
        if path.suffix.lower() in {".xls", ".xlsx", ".xlsm"} and path.is_file() and path.stat().st_size > 0:
            total += 1
    return total


def existing_file(stem: str) -> Path | None:
    for ext in (".xls", ".xlsx", ".xlsm"):
        path = DATA / f"{stem}{ext}"
        if path.is_file() and path.stat().st_size > 0:
            return path
    return None


def host_ok(url: str) -> bool:
    host = urllib.parse.urlparse(url).hostname or ""
    host = host.lower()
    return host == "codal.ir" or host.endswith(".codal.ir")


def absolute_codal_url(raw: str) -> str | None:
    raw = (raw or "").strip()
    if not raw:
        return None
    url = urllib.parse.urljoin(SITE_URL + "/", raw)
    if not host_ok(url):
        return None
    return url


def http_get(url: str, accept: str, timeout: int) -> tuple[bytes, str]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": accept,
            "Referer": SITE_URL + "/",
        },
    )
    last_error = "No response"
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                data = res.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    raise RuntimeError("File is larger than 40 MB")
                return data, res.headers.get("Content-Type", "")
        except urllib.error.HTTPError as exc:
            last_error = str(exc)
            if exc.code == 429:
                retry_after = (exc.headers.get("Retry-After") or "").strip()
                wait = 180 * (attempt + 1)
                if retry_after.isdigit():
                    wait = max(wait, int(retry_after))
                print(f"Codal rate limit. Waiting {wait} seconds.")
                time.sleep(wait)
                continue
            time.sleep(2 * (attempt + 1))
        except (urllib.error.URLError, TimeoutError, RuntimeError) as exc:
            last_error = str(exc)
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(last_error)


def search_page(page: int) -> dict:
    params = dict(SEARCH_PARAMS)
    params["PageNumber"] = str(page)
    url = SEARCH_URL + "?" + urllib.parse.urlencode(params)
    raw, _ = http_get(url, "application/json", 40)
    try:
        payload = json.loads(raw.decode("utf-8"))
    except json.JSONDecodeError as exc:
        raise RuntimeError("Codal search response was not JSON") from exc
    if not isinstance(payload, dict) or not isinstance(payload.get("Letters"), list):
        raise RuntimeError("Unexpected Codal search response")
    return payload


def excel_kind(data: bytes, content_type: str) -> str | None:
    if len(data) < 200:
        return None
    if data[:2] == b"PK":
        return ".xlsx"
    if data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        return ".xls"
    head = data[:400].lstrip().lower()
    # اکسل کدال اغلب جدول HTML است و از همان پیوند پیوست اکسل می‌آید
    if head.startswith(b"<html") or head.startswith(b"<!doctype") or b"<table" in data[:4000].lower():
        if b"<table" in data[:20000].lower() or "excel" in content_type.lower() or "html" in content_type.lower():
            return ".xls"
    return None


def download_excel(url: str) -> tuple[bytes, str]:
    data, content_type = http_get(url, "*/*", 120)
    kind = excel_kind(data, content_type)
    if not kind:
        raise RuntimeError("Attachment was not an Excel file")
    return data, kind


def attachment_excel_url(row: dict) -> str | None:
    raw = str(row.get("AttachmentUrl") or row.get("Url") or "")
    page_url = absolute_codal_url(raw)
    if not page_url or "attachment.aspx" not in page_url.lower():
        has_attachment = row.get("HasAttachment") is True or str(row.get("HasAttachment")).lower() == "true"
        if not has_attachment or not page_url:
            return None
    html_bytes, _ = http_get(page_url, "text/html", 40)
    html = html_bytes.decode("utf-8", "replace").replace("&#39;", "'").replace("&amp;", "&")
    for chunk in re.split(r"<tr\b", html, flags=re.I):
        low = chunk.lower()
        if "xls.gif" not in low and ".xlsx" not in low and ".xls" not in low:
            continue
        match = re.search(r"DownloadFile\.aspx\?id=[^'\"\s<]+", chunk, flags=re.I)
        if not match:
            continue
        file_url = urllib.parse.urljoin(page_url, match.group(0))
        if host_ok(file_url):
            return file_url
    return None


def excel_url_for(row: dict) -> str | None:
    has_excel = row.get("HasExcel") is True or str(row.get("HasExcel")).lower() == "true"
    excel_url = absolute_codal_url(str(row.get("ExcelUrl") or ""))
    if has_excel and excel_url:
        return excel_url
    return attachment_excel_url(row)


def load_progress() -> int:
    if not PROGRESS.is_file():
        return 1
    try:
        payload = json.loads(PROGRESS.read_text(encoding="utf-8"))
        page = int(payload.get("nextPage") or 1)
        return page if page >= 1 else 1
    except (OSError, ValueError, json.JSONDecodeError, TypeError):
        return 1


def save_progress(next_page: int) -> None:
    PROGRESS.write_text(json.dumps({"nextPage": next_page}, ensure_ascii=False), encoding="utf-8")


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    DATA.mkdir(parents=True, exist_ok=True)
    saved = saved_count()
    skipped = 0
    no_excel = 0
    page = load_progress()
    page_count = max(page, 1)
    print("Codal portfolio Excel crawl started.")
    if saved:
        print(f"Existing files in data: {saved}.")
    if page > 1:
        print(f"Resuming from page {page}.")
    if saved >= TARGET_FILES:
        print(f"Done. Files present: {saved}.")
        return 0

    while page <= page_count and page <= MAX_PAGES and saved < TARGET_FILES:
        try:
            payload = search_page(page)
        except Exception as exc:
            print(f"Page {page} failed: {exc}")
            return 1
        page_count = max(1, int(payload.get("Page") or 1))
        letters = payload.get("Letters") or []
        print(f"Page {page} of {page_count}: {len(letters)} notices")

        for row in letters:
            if saved >= TARGET_FILES:
                break
            if not isinstance(row, dict):
                continue
            title = str(row.get("Title") or "").strip()
            if not title_matches(title):
                continue
            symbol = str(row.get("Symbol") or "").strip()
            company = str(row.get("CompanyName") or "").strip()
            if not symbol or not company:
                continue
            try:
                excel_url = excel_url_for(row)
            except Exception as exc:
                print(f"Attachment failed ({symbol}): {exc}")
                time.sleep(DOWNLOAD_PAUSE_SEC)
                continue
            if not excel_url:
                no_excel += 1
                continue
            date_key = trailing_date(title)
            if not date_key:
                published = latin_digits(str(row.get("PublishDateTime") or ""))
                match = re.search(r"(1[34]\d{2})[/\-](\d{1,2})[/\-](\d{1,2})", published)
                if not match:
                    print(f"Title date not found: {symbol} | {title}")
                    continue
                date_key = f"{match.group(1)}{int(match.group(2)):02d}{int(match.group(3)):02d}"
            stem = file_stem(symbol, company, title, date_key)
            if existing_file(stem):
                skipped += 1
                continue
            try:
                data, ext = download_excel(excel_url)
            except Exception as exc:
                print(f"Download failed ({symbol}): {exc}")
                time.sleep(DOWNLOAD_PAUSE_SEC)
                continue
            path = DATA / f"{stem}{ext}"
            if path.exists():
                skipped += 1
                continue
            path.write_bytes(data)
            saved += 1
            print(f"{saved}/{TARGET_FILES} saved: {path.name}")
            time.sleep(DOWNLOAD_PAUSE_SEC)

        page += 1
        save_progress(page)
        if page <= page_count and saved < TARGET_FILES:
            time.sleep(PAGE_PAUSE_SEC)

    print(f"Done. Files present: {saved}. Skipped existing: {skipped}. No Excel attachment: {no_excel}.")
    if saved < TARGET_FILES:
        print("Stopped before 100 files. No more matching Excel attachments were found.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
