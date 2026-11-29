import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { NewsIngestController } from './news-ingest.controller';
import { NewsIngestService } from './news-ingest.service';

@Module({
  imports: [UsersModule],
  controllers: [NewsIngestController],
  providers: [NewsIngestService],
})
export class NewsIngestModule {}
