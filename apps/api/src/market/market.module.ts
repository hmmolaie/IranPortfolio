import { Module } from '@nestjs/common';
import { MarketService } from './market.service';
import { MarketController } from './market.controller';
import { CodalService } from './codal.service';
import { CompanyProfileService } from './company-profile.service';
import { ShareholdersService } from './shareholders.service';
import { LlmModule } from '../llm/llm.module';
import { AiUsageModule } from '../ai-usage/ai-usage.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [LlmModule, AiUsageModule, UsersModule],
  providers: [MarketService, CodalService, CompanyProfileService, ShareholdersService],
  controllers: [MarketController],
  exports: [MarketService, CodalService],
})
export class MarketModule {}
