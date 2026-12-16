import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import {
  NOTIFICATION_EMAIL_JOB,
  NOTIFICATION_QUEUE,
} from './notification.constants';
import { NotificationOutboxService } from './notification-outbox.service';

@Processor(NOTIFICATION_QUEUE)
export class NotificationOutboxProcessor extends WorkerHost {
  constructor(private readonly outbox: NotificationOutboxService) {
    super();
  }

  async process(job: Job) {
    if (job.name === NOTIFICATION_EMAIL_JOB) {
      const outboxId = String(job.data?.outboxId ?? '').trim();
      if (!outboxId) {
        throw new Error('Notification delivery job is missing outboxId');
      }
      return this.outbox.processOutbox(outboxId);
    }
    return { ignored: true, jobName: job.name };
  }
}
