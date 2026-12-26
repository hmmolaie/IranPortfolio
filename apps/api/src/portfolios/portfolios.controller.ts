import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { UserRole } from '@prisma/client';
import { AssetType, PortfolioStrategy } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PortfoliosService } from './portfolios.service';
import { PortfolioInsightsService } from './portfolio-insights.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

/** دارایی‌ای که کاربر همین حالا دارد؛ یکی از تعداد یا مبلغ کافی است. */
class HoldingDto {
  @IsString()
  @MaxLength(64)
  symbol!: string;

  @IsEnum(AssetType)
  assetType!: AssetType;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  quantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amountRial?: number;

  /** میانگین قیمت خرید برای سود و زیان واقعی؛ خالی یعنی آخرین قیمت */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  avgBuyPrice?: number;
}

class CreatePortfolioDto {
  @IsString()
  name!: string;

  @IsEnum(PortfolioStrategy)
  strategy!: PortfolioStrategy;

  /** برای سبد از صفر لازم است؛ برای سبد فعلی از ارزش دارایی‌ها و نقد حساب می‌شود. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  capitalRial?: number;

  @IsOptional()
  @IsString()
  description?: string;

  /** سبد فعلی کاربر؛ اگر باشد سبد بدون مدل و از همین دارایی‌ها ساخته می‌شود. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => HoldingDto)
  holdings?: HoldingDto[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  cashRial?: number;
}

class WeightItemDto {
  @IsString()
  symbol!: string;

  @IsNumber()
  weightPct!: number;

  @IsOptional()
  @IsNumber()
  quantity?: number;

  @IsOptional()
  @IsEnum(AssetType)
  assetType?: AssetType;

  @IsOptional()
  @IsString()
  reasonFa?: string;
}

class AdjustDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WeightItemDto)
  items!: WeightItemDto[];
}

class AddItemDto {
  @IsString()
  symbol!: string;

  @IsEnum(AssetType)
  assetType!: AssetType;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  quantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amountRial?: number;

  @IsOptional()
  @IsString()
  reasonFa?: string;
}

class EditItemDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  quantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amountRial?: number;
}

class ItemLimitsDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(90)
  stopLossPct?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(90)
  takeProfitPct?: number | null;
}

class CashDto {
  @IsIn(['DEPOSIT_CASH', 'WITHDRAW_CASH', 'SELL'])
  type!: 'DEPOSIT_CASH' | 'WITHDRAW_CASH' | 'SELL';

  @IsNumber()
  @Min(0)
  amountRial!: number;

  @IsOptional()
  @IsString()
  symbol?: string;
}

class ChatDto {
  @IsString()
  message!: string;
}

class StrategyItemDto {
  @IsString()
  symbol!: string;

  @IsEnum(AssetType)
  assetType!: AssetType;

  @IsNumber()
  weightPct!: number;

  @IsString()
  reasonFa!: string;
}

class ApplyStrategyDto {
  @IsOptional()
  @IsString()
  labelFa?: string;

  @IsString()
  strategySummaryFa!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StrategyItemDto)
  items!: StrategyItemDto[];
}

class ApplySuggestionsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ApplySuggestionDto)
  suggestions!: ApplySuggestionDto[];
}

class ApplySuggestionDto {
  @IsString()
  titleFa!: string;

  @IsString()
  bodyFa!: string;

  @IsOptional()
  @IsString()
  priority?: string;

  @IsOptional()
  @IsIn(['ADD', 'INCREASE', 'DECREASE', 'REMOVE', 'SET', 'SKIP'])
  action?: 'ADD' | 'INCREASE' | 'DECREASE' | 'REMOVE' | 'SET' | 'SKIP';

  @IsOptional()
  @IsString()
  symbol?: string;

  @IsOptional()
  @IsEnum(AssetType)
  assetType?: AssetType;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  quantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amountRial?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weightPct?: number;
}

@Controller('portfolios')
@UseGuards(JwtAuthGuard)
export class PortfoliosController {
  constructor(
    private readonly portfolios: PortfoliosService,
    private readonly insights: PortfolioInsightsService,
  ) {}

  @Get()
  list(
    @Req() req: { user: { userId: string; role?: UserRole } },
    @Query('userId') userId?: string,
  ) {
    const targetUserId =
      req.user.role === UserRole.ADMIN && userId ? userId : req.user.userId;
    return this.portfolios.list(targetUserId);
  }

  @Post()
  create(@Req() req: { user: { userId: string } }, @Body() dto: CreatePortfolioDto) {
    return this.portfolios.create(req.user.userId, dto);
  }

  /** نرخ کارمزد برای پیش‌نمایش اعمال پیشنهادها؛ خواندن برای همهٔ کاربران، تغییر فقط ادمین */
  @Get('trade-fees/rates')
  tradeFeeRates() {
    return this.portfolios.tradeFeeRates();
  }

  @Get(':id/track-record')
  trackRecord(@Req() req: { user: { userId: string; role?: UserRole } }, @Param('id') id: string) {
    return this.insights.trackRecord(req.user.userId, id, req.user.role === UserRole.ADMIN);
  }

  @Get(':id/codal-events')
  codalEvents(@Req() req: { user: { userId: string; role?: UserRole } }, @Param('id') id: string) {
    return this.insights.codalEvents(req.user.userId, id, req.user.role === UserRole.ADMIN);
  }

  @Get(':id/export')
  async exportXlsx(
    @Req() req: { user: { userId: string; role?: UserRole } },
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const file = await this.insights.exportXlsx(req.user.userId, id, req.user.role === UserRole.ADMIN);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get(':id')
  get(@Req() req: { user: { userId: string; role?: UserRole } }, @Param('id') id: string) {
    const isAdmin = req.user.role === UserRole.ADMIN;
    return this.portfolios.get(req.user.userId, id, isAdmin);
  }

  @Delete(':id')
  remove(@Req() req: { user: { userId: string; role?: UserRole } }, @Param('id') id: string) {
    const isAdmin = req.user.role === UserRole.ADMIN;
    return this.portfolios.remove(req.user.userId, id, isAdmin);
  }

  @Get(':id/chat')
  getChat(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.getChat(req.user.userId, id);
  }

  @Post(':id/chat')
  postChat(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: ChatDto,
  ) {
    return this.portfolios.postChat(req.user.userId, id, dto.message);
  }

  @Delete(':id/chat')
  hideChat(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.hideChat(req.user.userId, id);
  }

  @Delete(':id/events')
  hideEvents(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.hideEvents(req.user.userId, id);
  }

  @Post(':id/suggest-strategies')
  suggestStrategies(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.suggestStrategies(req.user.userId, id);
  }

  @Post(':id/apply-strategy')
  applyStrategy(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: ApplyStrategyDto,
  ) {
    return this.portfolios.applyStrategy(req.user.userId, id, dto);
  }

  @Post(':id/suggest')
  suggest(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.suggest(req.user.userId, id);
  }

  @Post(':id/rebalance')
  rebalance(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.rebalance(req.user.userId, id);
  }

  @Post(':id/monthly-evaluate')
  monthly(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.monthlyEvaluate(req.user.userId, id);
  }

  @Post(':id/analyze')
  analyze(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.analyzeCurrent(req.user.userId, id, { bill: true });
  }

  @Post(':id/hedge')
  hedge(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.portfolios.suggestHedge(req.user.userId, id);
  }

  @Post(':id/apply-suggestion')
  applySuggestion(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: ApplySuggestionDto,
  ) {
    return this.portfolios.applySuggestion(req.user.userId, id, dto);
  }

  @Post(':id/apply-suggestions')
  applySuggestions(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: ApplySuggestionsDto,
  ) {
    return this.portfolios.applySuggestions(req.user.userId, id, dto.suggestions);
  }

  @Post(':id/adjust')
  adjust(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: AdjustDto,
  ) {
    return this.portfolios.adjustWeights(req.user.userId, id, dto.items);
  }

  @Post(':id/items')
  addItem(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: AddItemDto,
  ) {
    return this.portfolios.addItem(req.user.userId, id, dto);
  }

  @Patch(':id/items/:symbol/limits')
  setItemLimits(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Param('symbol') symbol: string,
    @Body() dto: ItemLimitsDto,
  ) {
    return this.portfolios.setItemLimits(req.user.userId, id, decodeURIComponent(symbol), dto);
  }

  @Patch(':id/items/:symbol')
  editItem(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Param('symbol') symbol: string,
    @Body() dto: EditItemDto,
  ) {
    return this.portfolios.editItem(req.user.userId, id, decodeURIComponent(symbol), dto);
  }

  @Delete(':id/items/:symbol')
  removeItem(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Param('symbol') symbol: string,
  ) {
    return this.portfolios.removeItem(req.user.userId, id, decodeURIComponent(symbol));
  }

  @Post(':id/cash')
  cash(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: CashDto,
  ) {
    return this.portfolios.cashEvent(req.user.userId, id, dto.type, dto.amountRial, dto.symbol);
  }
}
