import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import { safeUploadFileName } from '../funds/extract-report-text';
import { downloadFundReport } from '../funds/report-download';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse = require('pdf-parse') as (buf: Buffer) => Promise<{ text: string }>;

const MAX_FILE_BYTES = 35 * 1024 * 1024;
const MIN_TEXT_CHARS = 80;
const CHUNK_CHARS = 48_000;
const CHUNK_OVERLAP = 600;
const MAX_CHUNKS = 4;
const MAX_EXTRACT_CHARS = CHUNK_CHARS * MAX_CHUNKS + CHUNK_OVERLAP;
const MAX_LESSONS_PER_CHUNK = 12;
const MAX_TOTAL_LESSONS = 40;
const SOURCE_PREFIX = 'iran_economy_pdf';
const MACRO_SOURCE_PREFIX = 'macro_report';
const MACRO_CHUNKS = 3;

type ExtractedLesson = { titleFa: string; bodyFa: string };

type LlmLessonOut = {
  documentTitleFa?: string;
  lessons?: Array<{ titleFa?: string; bodyFa?: string; portfolioImplicationFa?: string }>;
};

type MacroVariable = { nameFa?: string; valueFa?: string; forecastFa?: string; horizonFa?: string };

type MacroReportOut = LlmLessonOut & {
  reportKindFa?: string;
  reportTitleFa?: string;
  reportDateFa?: string;
  summaryFa?: string;
  variables?: MacroVariable[];
};

export type MacroReportLesson = { id: string; titleFa: string; bodyFa: string; createdAt: Date };

export type MacroReportView = {
  source: string;
  reportDateFa: string | null;
  reportKindFa: string | null;
  reportTitleFa: string | null;
  summaryFa: string;
  createdAt: Date;
  lessons: MacroReportLesson[];
};

@Injectable()
export class LessonsService {
  private readonly logger = new Logger(LessonsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  list(userId: string) {
    return this.prisma.lesson.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      // درس گزارش صندوق: نام صندوق و ماه همان گزارش در صفحه نوشته می‌شود
      include: {
        fundReport: {
          select: { fundName: true, reportMonth: true, reportYear: true, reportMonthNum: true, fundDefinitionId: true },
        },
      },
    });
  }

  async createManual(userId: string, data: { titleFa: string; bodyFa: string }) {
    const titleFa = data.titleFa.replace(/\s+/g, ' ').trim().slice(0, 180);
    const bodyFa = data.bodyFa.trim().slice(0, 4000);
    if (titleFa.length < 2) throw new BadRequestException('عنوان درس را بنویسید');
    if (bodyFa.length < 4) throw new BadRequestException('متن درس را بنویسید');
    const dup = await this.dropDuplicates(userId, [{ titleFa, bodyFa }]);
    if (!dup.length) {
      throw new BadRequestException('درسی با همین عنوان قبلاً ثبت شده است');
    }
    return this.prisma.lesson.create({
      data: { userId, titleFa, bodyFa, source: 'manual' },
    });
  }

  async remove(userId: string, id: string) {
    const row = await this.prisma.lesson.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('درس‌آموخته پیدا نشد');
    await this.prisma.lesson.delete({ where: { id } });
    return { ok: true };
  }

  async ingestIranEconomyPdf(userId: string, file: Express.Multer.File) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('فایل PDF ارسال نشده است');
    }
    if (file.buffer.length > MAX_FILE_BYTES) {
      throw new BadRequestException('حجم فایل نباید بیشتر از ۳۵ مگابایت باشد');
    }
    if (!isPdfFile(file)) {
      throw new BadRequestException('فقط فایل PDF اقتصاد ایران پذیرفته می‌شود');
    }

    let extractedText = '';
    try {
      const parsed = await pdfParse(file.buffer);
      extractedText = (parsed.text || '').replace(/\u0000/g, '').trim().slice(0, MAX_EXTRACT_CHARS);
    } catch (e) {
      this.logger.warn(`استخراج PDF ناموفق: ${(e as Error).message}`);
      throw new BadRequestException('خواندن متن PDF ناموفق بود. فایل متنی (نه فقط تصویر) بفرستید.');
    }
    if (extractedText.length < MIN_TEXT_CHARS) {
      throw new BadRequestException(
        'متن قابل استفاده‌ای از PDF استخراج نشد. فایل باید متنی باشد، نه اسکن تصویر.',
      );
    }

    const dir = path.join(process.cwd(), 'uploads', 'lessons');
    await fs.mkdir(dir, { recursive: true });
    const storedName = safeUploadFileName(file.originalname || 'iran-economy.pdf');
    await fs.writeFile(path.join(dir, storedName), file.buffer);

    const chunks = chunkText(extractedText, CHUNK_CHARS, CHUNK_OVERLAP, MAX_CHUNKS);
    const originalName = path.basename(file.originalname || storedName);
    const source = `${SOURCE_PREFIX}:${originalName}`;
    const system = await this.llm.getSystemPrompt(userId, 'iran_economy_pdf_lessons');

    const collected: ExtractedLesson[] = [];
    let lastError: string | undefined;
    for (let i = 0; i < chunks.length; i += 1) {
      try {
        const out = await this.llm.chatJson<LlmLessonOut>(
          'iran_economy_pdf_lessons',
          system,
          `نام فایل: ${originalName}
بخش ${i + 1} از ${chunks.length}

متن PDF:
${chunks[i]}`,
          userId,
        );
        collected.push(...normalizeLessons(out));
      } catch (e) {
        lastError = (e as Error).message?.slice(0, 240) || 'خطای نامشخص';
        this.logger.warn(`استخراج درس از بخش ${i + 1} ناموفق: ${lastError}`);
      }
    }

    if (!collected.length) {
      throw new BadRequestException(
        lastError
          ? `مدل نتوانست درس‌آموخته استخراج کند. (${lastError})`
          : 'مدل درس‌آموخته‌ای از این فایل برنگرداند.',
      );
    }

    const unique = await this.dropDuplicates(userId, collected);
    if (!unique.length) {
      throw new BadRequestException('درس‌آموخته‌های این فایل قبلاً در پایگاه ثبت شده است.');
    }

    const created = [];
    for (const lesson of unique.slice(0, MAX_TOTAL_LESSONS)) {
      created.push(
        await this.prisma.lesson.create({
          data: {
            userId,
            titleFa: lesson.titleFa,
            bodyFa: lesson.bodyFa,
            source,
          },
        }),
      );
    }

    return {
      fileName: originalName,
      extractedChars: extractedText.length,
      chunkCount: chunks.length,
      createdCount: created.length,
      lessons: created,
    };
  }

  /** گزارش‌های کلانی که از صفحهٔ اخبار به درس تبدیل شده‌اند، تازه‌ترین گروه اول */
  async listMacroReports(ownerId: string): Promise<MacroReportView[]> {
    const rows = await this.prisma.lesson.findMany({
      where: { userId: ownerId, source: { startsWith: `${MACRO_SOURCE_PREFIX}:` } },
      orderBy: { createdAt: 'desc' },
      take: 80,
      select: { id: true, titleFa: true, bodyFa: true, source: true, createdAt: true },
    });
    const groups = new Map<string, MacroReportView>();
    for (const row of rows) {
      const source = row.source ?? '';
      let group = groups.get(source);
      if (!group) {
        group = {
          source,
          reportDateFa: null,
          reportKindFa: null,
          reportTitleFa: null,
          summaryFa: '',
          createdAt: row.createdAt,
          lessons: [],
        };
        groups.set(source, group);
      }
      if (row.createdAt > group.createdAt) group.createdAt = row.createdAt;
      if (row.titleFa.startsWith('خلاصه ')) {
        const parsed = parseMacroSummary(row.bodyFa);
        group.reportDateFa = parsed.reportDateFa;
        group.reportKindFa = parsed.reportKindFa;
        group.reportTitleFa = parsed.reportTitleFa;
        group.summaryFa = parsed.summaryFa;
        continue;
      }
      group.lessons.push({
        id: row.id,
        titleFa: row.titleFa,
        bodyFa: stripMacroHeader(row.bodyFa),
        createdAt: row.createdAt,
      });
    }
    return [...groups.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /**
   * PDF یا نشانی یک گزارش کلان (بانک مرکزی، سازمان برنامه، لایحه بودجه، شاپرک).
   * مدل تاریخ، متغیرها و پیش‌بینی‌ها را بیرون می‌کشد و به‌صورت درس ذخیره می‌کند.
   */
  async ingestMacroReport(
    userId: string,
    input: { file?: Express.Multer.File; sourceUrl?: string },
  ) {
    const loaded = await this.loadMacroPdf(input);
    let extractedText = '';
    try {
      const parsed = await pdfParse(loaded.buffer);
      extractedText = (parsed.text || '').replace(/\u0000/g, '').trim().slice(0, MAX_EXTRACT_CHARS);
    } catch (e) {
      this.logger.warn(`استخراج PDF گزارش کلان ناموفق: ${(e as Error).message}`);
      throw new BadRequestException('خواندن متن PDF ناموفق بود. فایل متنی (نه فقط تصویر) بفرستید.');
    }
    if (extractedText.length < MIN_TEXT_CHARS) {
      throw new BadRequestException('متن قابل استفاده‌ای از PDF استخراج نشد. فایل باید متنی باشد، نه اسکن تصویر.');
    }

    const dir = path.join(process.cwd(), 'uploads', 'lessons');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, safeUploadFileName(loaded.fileName)), loaded.buffer);

    const chunks = chunkText(extractedText, CHUNK_CHARS, CHUNK_OVERLAP, MACRO_CHUNKS);
    const system = await this.llm.getSystemPrompt(userId, 'macro_report_lessons');
    const merged = emptyMacroMerge();
    let lastError: string | undefined;
    for (let i = 0; i < chunks.length; i += 1) {
      try {
        const out = await this.llm.chatJson<MacroReportOut>(
          'macro_report_lessons',
          system,
          `نام فایل: ${loaded.fileName}
بخش ${i + 1} از ${chunks.length}

متن گزارش:
${chunks[i]}`,
          userId,
        );
        mergeMacroOut(merged, out);
      } catch (e) {
        lastError = (e as Error).message?.slice(0, 240) || 'خطای نامشخص';
        this.logger.warn(`استخراج گزارش کلان از بخش ${i + 1} ناموفق: ${lastError}`);
      }
    }

    const reportDateFa = cleanLine(merged.reportDateFa) || firstJalaliDate(extractedText) || '';
    const reportKindFa = cleanLine(merged.reportKindFa) || 'گزارش کلان';
    const reportTitleFa = cleanLine(merged.reportTitleFa) || loaded.fileName;
    const summaryFa = cleanLine(merged.summaryFa);
    const collected = macroLessonsFrom(merged, reportDateFa, reportKindFa, reportTitleFa, summaryFa);
    if (!collected.length) {
      throw new BadRequestException(
        lastError
          ? `مدل نتوانست متغیر یا پیش‌بینی از گزارش استخراج کند. (${lastError})`
          : 'مدل متغیر یا پیش‌بینی‌ای از این گزارش برنگرداند.',
      );
    }

    const unique = await this.dropDuplicates(userId, collected);
    if (!unique.length) {
      throw new BadRequestException('درس‌آموخته‌های این گزارش قبلاً ثبت شده است.');
    }

    const source = `${MACRO_SOURCE_PREFIX}:${Date.now().toString(36)}`;
    const created = [];
    for (const lesson of unique.slice(0, MAX_TOTAL_LESSONS)) {
      created.push(
        await this.prisma.lesson.create({
          data: { userId, titleFa: lesson.titleFa, bodyFa: lesson.bodyFa, source },
        }),
      );
    }

    return {
      fileName: loaded.fileName,
      sourceUrl: loaded.sourceUrl,
      reportDateFa: reportDateFa || null,
      reportKindFa,
      reportTitleFa,
      summaryFa,
      createdCount: created.length,
      lessons: created,
    };
  }

  private async loadMacroPdf(input: { file?: Express.Multer.File; sourceUrl?: string }): Promise<{
    buffer: Buffer;
    fileName: string;
    sourceUrl: string | null;
  }> {
    const sourceUrl = input.sourceUrl?.trim() ?? '';
    if (input.file?.buffer?.length) {
      if (input.file.buffer.length > MAX_FILE_BYTES) {
        throw new BadRequestException('حجم فایل نباید بیشتر از ۳۵ مگابایت باشد');
      }
      if (!isPdfFile(input.file)) throw new BadRequestException('فقط فایل PDF پذیرفته می‌شود');
      return {
        buffer: input.file.buffer,
        fileName: path.basename(input.file.originalname || 'macro-report.pdf'),
        sourceUrl: sourceUrl || null,
      };
    }
    if (!sourceUrl) throw new BadRequestException('فایل PDF یا نشانی گزارش را بدهید');
    try {
      const downloaded = await downloadFundReport(sourceUrl);
      if (!isPdfBuffer(downloaded.buffer, downloaded.originalname, downloaded.mimetype)) {
        throw new BadRequestException('نشانی به یک PDF ختم نشد. نشانی مستقیم فایل PDF را بدهید.');
      }
      return { buffer: downloaded.buffer, fileName: downloaded.originalname || 'macro-report.pdf', sourceUrl: downloaded.url };
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException((e as Error).message?.slice(0, 300) || 'دانلود گزارش ناموفق بود');
    }
  }

  private async dropDuplicates(userId: string, incoming: ExtractedLesson[]): Promise<ExtractedLesson[]> {
    const existing = await this.prisma.lesson.findMany({
      where: { userId },
      select: { titleFa: true },
      orderBy: { createdAt: 'desc' },
      take: 400,
    });
    const seen = new Set(existing.map((l) => normTitle(l.titleFa)));
    const out: ExtractedLesson[] = [];
    for (const lesson of incoming) {
      const key = normTitle(lesson.titleFa);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(lesson);
    }
    return out;
  }
}

type MacroMerge = {
  reportKindFa: string;
  reportTitleFa: string;
  reportDateFa: string;
  summaryFa: string;
  variables: Array<{ nameFa: string; valueFa: string; forecastFa: string; horizonFa: string }>;
  lessons: ExtractedLesson[];
};

function emptyMacroMerge(): MacroMerge {
  return { reportKindFa: '', reportTitleFa: '', reportDateFa: '', summaryFa: '', variables: [], lessons: [] };
}

function cleanLine(raw: unknown, max = 500): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function latinDigits(raw: string): string {
  return raw
    .replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch)))
    .replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)));
}

function firstJalaliDate(text: string): string | null {
  const m = latinDigits(text).match(/1[34]\d{2}\s*[\/\-.]\s*\d{1,2}\s*[\/\-.]\s*\d{1,2}/);
  if (!m) return null;
  const parts = m[0].replace(/\s/g, '').split(/[\/\-.]/);
  if (parts.length < 3) return null;
  return `${parts[0]}/${parts[1].padStart(2, '0')}/${parts[2].padStart(2, '0')}`;
}

function mergeMacroOut(into: MacroMerge, out: MacroReportOut | null | undefined) {
  if (!into.reportKindFa) into.reportKindFa = cleanLine(out?.reportKindFa, 80);
  if (!into.reportTitleFa) into.reportTitleFa = cleanLine(out?.reportTitleFa, 180);
  if (!into.reportDateFa) into.reportDateFa = cleanLine(out?.reportDateFa, 40);
  const summary = cleanLine(out?.summaryFa, 2000);
  if (summary && !into.summaryFa.includes(summary)) {
    into.summaryFa = into.summaryFa ? `${into.summaryFa}\n${summary}` : summary;
  }
  const seenVar = new Set(into.variables.map((v) => normTitle(v.nameFa)));
  for (const item of (out?.variables ?? []).slice(0, 16)) {
    const nameFa = cleanLine(item?.nameFa, 80);
    if (nameFa.length < 2 || seenVar.has(normTitle(nameFa))) continue;
    seenVar.add(normTitle(nameFa));
    into.variables.push({
      nameFa,
      valueFa: cleanLine(item?.valueFa, 200),
      forecastFa: cleanLine(item?.forecastFa, 300),
      horizonFa: cleanLine(item?.horizonFa, 80),
    });
  }
  into.lessons.push(...normalizeLessons(out));
}

function macroHeader(dateFa: string, kindFa: string, titleFa: string): string {
  return [`تاریخ گزارش: ${dateFa || 'نامشخص'}`, `نوع گزارش: ${kindFa}`, titleFa ? `عنوان: ${titleFa}` : '']
    .filter(Boolean)
    .join('\n');
}

function macroLessonsFrom(
  merged: MacroMerge,
  reportDateFa: string,
  reportKindFa: string,
  reportTitleFa: string,
  summaryFa: string,
): ExtractedLesson[] {
  if (!summaryFa && merged.variables.length === 0 && merged.lessons.length === 0) return [];
  const dateLabel = reportDateFa || 'بدون تاریخ';
  const header = macroHeader(reportDateFa, reportKindFa, reportTitleFa);
  const variableLines = merged.variables.map((v) => {
    const bits = [v.nameFa];
    if (v.valueFa) bits.push(`مقدار: ${v.valueFa}`);
    if (v.forecastFa) bits.push(`پیش‌بینی: ${v.forecastFa}${v.horizonFa ? ` (${v.horizonFa})` : ''}`);
    return bits.join(' — ');
  });
  const lessonDigest = merged.lessons
    .map((lesson) => `${lesson.titleFa}: ${lesson.bodyFa}`)
    .join('\n')
    .slice(0, 1500);
  const summaryBody = [header, summaryFa || lessonDigest, variableLines.length ? `متغیرها و پیش‌بینی‌ها:\n${variableLines.join('\n')}` : '']
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 4000);
  const out: ExtractedLesson[] = [];
  if (summaryBody.length >= 20) {
    out.push({
      titleFa: `خلاصه ${dateLabel}: ${reportKindFa}`.replace(/\s+/g, ' ').trim().slice(0, 180),
      bodyFa: summaryBody,
    });
  }
  for (const variable of merged.variables) {
    const lines = [header];
    if (variable.valueFa) lines.push(`مقدار: ${variable.valueFa}`);
    if (variable.forecastFa) lines.push(`پیش‌بینی: ${variable.forecastFa}`);
    if (variable.horizonFa) lines.push(`افق: ${variable.horizonFa}`);
    const bodyFa = lines.join('\n').slice(0, 4000);
    if (bodyFa.length < 20) continue;
    out.push({
      titleFa: `${variable.nameFa} — ${dateLabel}`.replace(/\s+/g, ' ').trim().slice(0, 180),
      bodyFa,
    });
  }
  for (const lesson of merged.lessons) {
    const bodyFa = lesson.bodyFa.includes('تاریخ گزارش:') ? lesson.bodyFa : `${header}\n\n${lesson.bodyFa}`.slice(0, 4000);
    out.push({
      titleFa: `${lesson.titleFa} — ${dateLabel}`.replace(/\s+/g, ' ').trim().slice(0, 180),
      bodyFa,
    });
  }
  return out;
}

function parseMacroSummary(body: string): {
  reportDateFa: string | null;
  reportKindFa: string | null;
  reportTitleFa: string | null;
  summaryFa: string;
} {
  let reportDateFa: string | null = null;
  let reportKindFa: string | null = null;
  let reportTitleFa: string | null = null;
  const rest: string[] = [];
  for (const line of body.split('\n')) {
    if (line.startsWith('تاریخ گزارش:')) reportDateFa = line.slice('تاریخ گزارش:'.length).trim() || null;
    else if (line.startsWith('نوع گزارش:')) reportKindFa = line.slice('نوع گزارش:'.length).trim() || null;
    else if (line.startsWith('عنوان:')) reportTitleFa = line.slice('عنوان:'.length).trim() || null;
    else rest.push(line);
  }
  return { reportDateFa, reportKindFa, reportTitleFa, summaryFa: rest.join('\n').trim() };
}

function stripMacroHeader(body: string): string {
  return body
    .split('\n')
    .filter((line) => !line.startsWith('تاریخ گزارش:') && !line.startsWith('نوع گزارش:') && !line.startsWith('عنوان:'))
    .join('\n')
    .trim();
}

function isPdfBuffer(buffer: Buffer, name: string, mime: string): boolean {
  const lower = `${name} ${mime}`.toLowerCase();
  if (lower.includes('pdf')) return true;
  return buffer.subarray(0, 4).toString('utf8') === '%PDF';
}

function isPdfFile(file: Express.Multer.File): boolean {
  const name = (file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();
  if (name.endsWith('.pdf') || mime.includes('pdf')) return true;
  return file.buffer.subarray(0, 4).toString('utf8') === '%PDF';
}

function chunkText(text: string, size: number, overlap: number, maxChunks: number): string[] {
  if (text.length <= size) return [text];
  const chunks: string[] = [];
  let i = 0;
  while (i < text.length && chunks.length < maxChunks) {
    chunks.push(text.slice(i, i + size));
    i += Math.max(1, size - overlap);
  }
  return chunks;
}

function normTitle(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeLessons(out: LlmLessonOut | null | undefined): ExtractedLesson[] {
  const raw = Array.isArray(out?.lessons) ? out.lessons : [];
  const lessons: ExtractedLesson[] = [];
  for (const item of raw.slice(0, MAX_LESSONS_PER_CHUNK)) {
    const titleFa = String(item?.titleFa ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    let bodyFa = String(item?.bodyFa ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4000);
    const implication = String(item?.portfolioImplicationFa ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1200);
    if (implication && !bodyFa.includes(implication)) {
      bodyFa = bodyFa ? `${bodyFa}\n\nاثر روی سبد: ${implication}` : implication;
    }
    if (titleFa.length < 4 || bodyFa.length < 20) continue;
    lessons.push({ titleFa, bodyFa });
  }
  return lessons;
}
