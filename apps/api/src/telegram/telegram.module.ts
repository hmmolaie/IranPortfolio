import { Module } from '@nestjs/common';
import { TelegramController } from './telegram.controller';
import { TelegramService } from './telegram.service';
import { HoldingAlertsService } from './holding-alerts.service';
import { LimitAlertsService } from './limit-alerts.service';
import { PortfoliosModule } from '../portfolios/portfolios.module';
import { NewsModule } from '../news/news.module';
import { UsersModule } from '../users/users.module';
import { LlmModule } from '../llm/llm.module';
import { WalletModule } from '../wallet/wallet.module';
import { IntelligenceModule } from '../intelligence/intelligence.module';
import { MarketModule } from '../market/market.module';
import { FundamentalsModule } from '../fundamentals/fundamentals.module';

@Module({
  imports: [
    PortfoliosModule,
    NewsModule,
    UsersModule,
    LlmModule,
    WalletModule,
    IntelligenceModule,
    MarketModule,
    FundamentalsModule,
  ],
  controllers: [TelegramController],
  providers: [TelegramService, HoldingAlertsService, LimitAlertsService],
  exports: [TelegramService],
})
export class TelegramModule {}
