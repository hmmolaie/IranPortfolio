import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { ObservedErrorModule } from './common/observed-error.module';
import { AuthModule } from './auth/auth.module';
import { SessionsModule } from './sessions/sessions.module';
import { UsersModule } from './users/users.module';
import { MarketModule } from './market/market.module';
import { PortfoliosModule } from './portfolios/portfolios.module';
import { LlmModule } from './llm/llm.module';
import { FundsModule } from './funds/funds.module';
import { MacroModule } from './macro/macro.module';
import { LessonsModule } from './lessons/lessons.module';
import { NewsModule } from './news/news.module';
import { NewsIngestModule } from './news-ingest/news-ingest.module';
import { PricesModule } from './prices/prices.module';
import { TelegramModule } from './telegram/telegram.module';
import { WorldMarketsModule } from './world-markets/world-markets.module';
import { ForexModule } from './forex/forex.module';
import { TelegramAssistantModule } from './telegram-assistant/telegram-assistant.module';
import { WalletModule } from './wallet/wallet.module';
import { IntelligenceModule } from './intelligence/intelligence.module';
import { BackupModule } from './backup/backup.module';
import { MobileLoginModule } from './mobile-login/mobile-login.module';
import { TradeFeesModule } from './trade-fees/trade-fees.module';
import { AiUsageModule } from './ai-usage/ai-usage.module';
import { PersonalDigestModule } from './personal-digest/personal-digest.module';
import { FundamentalsModule } from './fundamentals/fundamentals.module';
import { GoldMarketModule } from './gold-market/gold-market.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    ScheduleModule.forRoot(),
    PrismaModule,
    ObservedErrorModule,
    AuthModule,
    SessionsModule,
    UsersModule,
    MarketModule,
    PortfoliosModule,
    LlmModule,
    FundsModule,
    MacroModule,
    LessonsModule,
    NewsModule,
    NewsIngestModule,
    PricesModule,
    TelegramModule,
    TelegramAssistantModule,
    WorldMarketsModule,
    ForexModule,
    WalletModule,
    IntelligenceModule,
    BackupModule,
    MobileLoginModule,
    TradeFeesModule,
    AiUsageModule,
    PersonalDigestModule,
    FundamentalsModule,
    GoldMarketModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
