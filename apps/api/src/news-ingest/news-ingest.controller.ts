import { Body, Controller, Get, Headers, Post, Put, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NewsIngestService, type IranIngestBody, type WorldIngestBody } from './news-ingest.service';

class IranItemDto {
  @IsString()
  @MinLength(4)
  @MaxLength(220)
  titleFa!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  summaryFa!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1200)
  marketImpactFa?: string;

  @IsOptional()
  @IsIn(['bullish', 'bearish', 'neutral', 'mixed'])
  impactDirection?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10)
  relevanceScore?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  sectorsFa?: string;

  @IsOptional()
  @IsIn(['macro', 'opportunity'])
  category?: string;

  @IsOptional()
  @IsIn([
    'ipo',
    'auto_sale',
    'coin_auction',
    'fx_auction',
    'arbitrage',
    'growth',
    'sukuk',
    'housing',
    'fund',
    'deposit',
    'other',
  ])
  opportunityKind?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1200)
  participateHowFa?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  deadlineFa?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  officialSourceFa?: string;
}

class IranBodyDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summaryFa?: string;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  sourceNoteFa?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => IranItemDto)
  items!: IranItemDto[];
}

class WorldItemDto {
  @IsString()
  @MinLength(4)
  @MaxLength(220)
  titleFa!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  summaryFa!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1200)
  assetImpactFa?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1200)
  iranImpactFa?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  assetsFa?: string;

  @IsOptional()
  @IsIn(['bullish', 'bearish', 'neutral', 'mixed'])
  impactDirection?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10)
  relevanceScore?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  sourceHintFa?: string;
}

class WorldBodyDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summaryFa?: string;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  sourceNoteFa?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => WorldItemDto)
  items!: WorldItemDto[];
}

class SaveKeyDto {
  @IsString()
  @MinLength(16)
  @MaxLength(200)
  apiKey!: string;
}

function presentedKey(primary?: string, authorization?: string): string {
  const header = primary?.trim();
  if (header) return header;
  const bearer = authorization?.trim() ?? '';
  return bearer.toLowerCase().startsWith('bearer ') ? bearer.slice(7).trim() : '';
}

@Controller()
export class NewsIngestController {
  constructor(private readonly ingest: NewsIngestService) {}

  @Post('get_x_news_for_Iran')
  async iran(
    @Headers('x-api-key') apiKey: string | undefined,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: IranBodyDto,
  ) {
    await this.ingest.assertKey(presentedKey(apiKey, authorization));
    return this.ingest.ingestIran(body as IranIngestBody);
  }

  @Post('get_x_news_for_world_economy')
  async world(
    @Headers('x-api-key') apiKey: string | undefined,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: WorldBodyDto,
  ) {
    await this.ingest.assertKey(presentedKey(apiKey, authorization));
    return this.ingest.ingestWorld(body as WorldIngestBody);
  }

  @Get('news-ingest')
  @UseGuards(JwtAuthGuard, AdminGuard)
  status() {
    return this.ingest.adminView();
  }

  @Put('news-ingest')
  @UseGuards(JwtAuthGuard, AdminGuard)
  save(@Body() body: SaveKeyDto) {
    return this.ingest.saveKey(body.apiKey);
  }

  @Post('news-ingest/generate')
  @UseGuards(JwtAuthGuard, AdminGuard)
  generate() {
    return this.ingest.generateKey();
  }
}
