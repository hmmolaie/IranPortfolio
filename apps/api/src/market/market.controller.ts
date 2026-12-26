import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AssetType } from '@prisma/client';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { MarketService } from './market.service';
import { CodalService } from './codal.service';
import { CompanyProfileService } from './company-profile.service';
import { ShareholdersService } from './shareholders.service';
import { StockBoardService } from './stock-board.service';
import { UsersService } from '../users/users.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard } from '../auth/admin.guard';

class AskDto {
  @IsString()
  @MinLength(2)
  question!: string;
}

class MarketChatDto {
  @IsString()
  @MinLength(2)
  @MaxLength(800)
  message!: string;
}

class SaveBrsApiDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  baseUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  apiToken?: string;
}

@Controller('market')
@UseGuards(JwtAuthGuard)
export class MarketController {
  constructor(
    private readonly market: MarketService,
    private readonly users: UsersService,
    private readonly codal: CodalService,
    private readonly profiles: CompanyProfileService,
    private readonly shareholders: ShareholdersService,
    private readonly stockBoard: StockBoardService,
  ) {}

  @Get('quotes')
  list(
    @Query('q') q?: string,
    @Query('assetType') assetType?: AssetType,
    @Query('take') take?: string,
    @Query('page') page?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('filters') filters?: string,
  ) {
    return this.market.listLatest({
      q,
      assetType,
      take: take ? Number(take) : undefined,
      page: page ? Number(page) : undefined,
      sort,
      dir,
      filters,
    });
  }

  @Get('option-value')
  async optionValue(@Req() req: { user: { userId: string } }) {
    if (!(await this.users.canUseOptionsMarket(req.user.userId))) {
      throw new ForbiddenException('دسترسی بازار اختیار معامله برای شما فعال نیست.');
    }
    return this.market.getValuableOptions();
  }

  @Post('options/refresh')
  @UseGuards(AdminGuard)
  refreshOptions() {
    return this.market.refreshOptionsNow();
  }

  @Get('options/refresh-status')
  @UseGuards(AdminGuard)
  optionsRefreshStatus() {
    return this.market.optionsRefreshStatus();
  }

  @Get('freshness')
  freshness() {
    return this.market.dataFreshness();
  }

  @Get('smart-money')
  async smartMoney(@Req() req: { user: { userId: string } }) {
    if (!(await this.users.canUsePage(req.user.userId, 'smartMoney'))) {
      throw new ForbiddenException('دسترسی به پول هوشمند برای حساب شما باز نشده است');
    }
    return this.market.smartMoney();
  }

  @Get('option-board')
  optionBoard() {
    return this.market.getOptionBoard();
  }

  @Get('indices')
  indices(@Query('days') days?: string) {
    return this.market.getMarketIndices(days ? Number(days) : 60);
  }

  /** درصد تغییر بازارها از ابتدای بازه؛ برای همهٔ کاربران واردشده */
  @Get('compare')
  compare(@Query('range') range?: string) {
    return this.market.compareMarkets(range);
  }

  @Get('chat')
  getChat(@Req() req: { user: { userId: string } }) {
    return this.market.getChat(req.user.userId);
  }

  @Post('chat')
  postChat(
    @Req() req: { user: { userId: string; role?: string } },
    @Body() dto: MarketChatDto,
  ) {
    return this.market.postChat(req.user.userId, req.user.role ?? 'USER', dto.message);
  }

  @Delete('chat')
  hideChat(@Req() req: { user: { userId: string } }) {
    return this.market.hideChat(req.user.userId);
  }

  @Get('instruments/:id/options')
  async underlyingOptions(@Param('id') id: string) {
    const data = await this.market.getUnderlyingOptions(id);
    if (!data) throw new NotFoundException('نماد یافت نشد');
    return data;
  }

  @Get('instruments/:id/live-options')
  async liveOptions(@Param('id') id: string) {
    const data = await this.market.getLiveEquivalents(id);
    if (!data) throw new NotFoundException('نماد یافت نشد');
    return data;
  }

  @Get('instruments/:id/funds')
  async fundHolders(@Param('id') id: string) {
    const data = await this.market.getFundHolders(id);
    if (!data) throw new NotFoundException('نماد یافت نشد');
    return data;
  }

  @Get('shareholders')
  shareholdersList(@Query('range') range?: string) {
    return this.shareholders.list(range);
  }

  @Get('shareholders/:id')
  shareholder(@Param('id') id: string) {
    return this.shareholders.holder(id);
  }

  @Get('instruments/:id/shareholders')
  instrumentShareholders(@Param('id') id: string) {
    return this.shareholders.forInstrument(id);
  }

  @Get('instruments/:id/profile')
  profile(@Param('id') id: string) {
    return this.profiles.get(id);
  }

  @Post('instruments/:id/profile/refresh')
  @UseGuards(AdminGuard)
  refreshProfile(@Param('id') id: string) {
    return this.profiles.refresh(id);
  }

  @Get('instruments/:id/codal')
  async codalNotices(@Param('id') id: string) {
    const data = await this.codal.getNotices(id);
    if (!data) throw new NotFoundException('نماد یافت نشد');
    return data;
  }

  @Get('instruments/:id/board')
  board(@Param('id') id: string) {
    return this.stockBoard.forInstrument(id);
  }

  @Get('instruments/:id/history')
  history(@Param('id') id: string, @Query('limit') limit?: string) {
    return this.market.getPriceHistory(id, limit ? Number(limit) : 90);
  }

  @Get('instruments/:id')
  async detail(@Param('id') id: string) {
    const inst = await this.market.getInstrument(id);
    if (!inst) throw new NotFoundException('نماد یافت نشد');
    return inst;
  }

  @Post('instruments/:id/ask')
  ask(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: AskDto,
  ) {
    return this.market.askAboutInstrument(req.user.userId, id, dto.question);
  }

  @Post('ingest')
  @UseGuards(AdminGuard)
  ingest() {
    return this.market.ingestCatchUp();
  }

  @Get('brs-api')
  @UseGuards(AdminGuard)
  brsApi() {
    return this.market.getBrsApiConfig();
  }

  @Put('brs-api')
  @UseGuards(AdminGuard)
  saveBrsApi(@Body() dto: SaveBrsApiDto) {
    return this.market.saveBrsApiConfig(dto);
  }

  @Post('brs-api/test')
  @UseGuards(AdminGuard)
  testBrsApi() {
    return this.market.testBrsApi();
  }
}
