import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { UsersModule } from '../users/users.module';
import { GoldMarketController } from './gold-market.controller';
import { GoldMarketService } from './gold-market.service';

@Module({
  imports: [LlmModule, UsersModule],
  controllers: [GoldMarketController],
  providers: [GoldMarketService],
})
export class GoldMarketModule {}
