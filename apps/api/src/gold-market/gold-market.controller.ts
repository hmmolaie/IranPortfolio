import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { GoldMarketService } from './gold-market.service';
import type { GoldRange } from './gold-view';

class GoldQueryDto {
  @IsOptional()
  @IsIn(['day', 'week', 'month', 'year'])
  range?: GoldRange;
}

class GoldScheduleDto {
  @IsInt()
  @Min(0)
  @Max(23)
  goldHour!: number;

  @IsInt()
  @Min(0)
  @Max(59)
  goldMinute!: number;
}

@Controller('gold-market')
@UseGuards(JwtAuthGuard)
export class GoldMarketController {
  constructor(private readonly gold: GoldMarketService) {}

  @Get()
  view(@Query() query: GoldQueryDto) {
    return this.gold.view(query.range ?? 'month');
  }

  @Post('refresh')
  @UseGuards(AdminGuard)
  refresh() {
    return this.gold.refresh();
  }

  @Get('schedule')
  @UseGuards(AdminGuard)
  schedule() {
    return this.gold.schedule();
  }

  @Put('schedule')
  @UseGuards(AdminGuard)
  saveSchedule(@Body() body: GoldScheduleDto) {
    return this.gold.saveSchedule(body.goldHour, body.goldMinute);
  }
}
