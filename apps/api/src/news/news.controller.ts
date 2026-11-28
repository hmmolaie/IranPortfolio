import { Body, Controller, Get, Post, Put, Query, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { NewsService } from './news.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard } from '../auth/admin.guard';

class SaveRefreshScheduleDto {
  @IsInt()
  @Min(0)
  @Max(23)
  iranNewsHour!: number;

  @IsInt()
  @Min(0)
  @Max(59)
  iranNewsMinute!: number;

  @IsInt()
  @Min(0)
  @Max(23)
  worldHour!: number;

  @IsInt()
  @Min(0)
  @Max(59)
  worldMinute!: number;

  @IsInt()
  @Min(0)
  @Max(23)
  marketHour!: number;

  @IsInt()
  @Min(0)
  @Max(59)
  marketMinute!: number;

  @IsInt()
  @Min(1)
  @Max(24)
  spotIntervalHours!: number;

  @IsInt()
  @Min(0)
  @Max(23)
  codalHour!: number;

  @IsInt()
  @Min(0)
  @Max(59)
  codalMinute!: number;
}

class ListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  days?: number;
}

@Controller('news')
@UseGuards(JwtAuthGuard)
export class NewsController {
  constructor(private readonly news: NewsService) {}

  @Get()
  list(@Req() req: { user: { userId: string } }, @Query() query: ListQueryDto) {
    return this.news.list(req.user.userId, query.days ?? 14);
  }

  @Post('refresh')
  @UseGuards(AdminGuard)
  refresh(@Req() req: { user: { userId: string } }) {
    return this.news.refresh(req.user.userId, { force: true });
  }

  /** خلاصهٔ درس‌های استخراج‌شده از گزارش‌های کلان */
  @Get('macro-reports')
  macroReports() {
    return this.news.macroReports();
  }

  /** PDF یا نشانی گزارش بانک مرکزی، سازمان برنامه، لایحه بودجه یا شاپرک */
  @Post('macro-reports')
  @UseGuards(AdminGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 35 * 1024 * 1024 } }))
  ingestMacroReport(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('sourceUrl') sourceUrl?: string,
  ) {
    return this.news.ingestMacroReport(req.user.userId, file, sourceUrl);
  }

  @Get('schedule')
  @UseGuards(AdminGuard)
  schedule() {
    return this.news.getRefreshSchedule();
  }

  @Put('schedule')
  @UseGuards(AdminGuard)
  saveSchedule(@Body() body: SaveRefreshScheduleDto) {
    return this.news.saveRefreshSchedule(body);
  }
}
