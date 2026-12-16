import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeObjectStorageService } from './knowledge-object-storage.service';
import { KnowledgeProcessor } from './knowledge.processor';
import { KnowledgeService } from './knowledge.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'knowledge' })],
  controllers: [KnowledgeController],
  providers: [
    KnowledgeService,
    KnowledgeObjectStorageService,
    KnowledgeProcessor,
  ],
  exports: [KnowledgeService],
})
export class KnowledgeModule {}
