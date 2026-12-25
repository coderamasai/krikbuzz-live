import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { MatchesModule } from '../matches/matches.module.js';
import { PushSubscriptionsService } from './push-subscriptions.service.js';
import { PushSender, UnconfiguredPushSender } from './push-sender.js';
import { PushController } from './push.controller.js';
import { WebPushSender } from './web-push-sender.js';
import { WicketAlertWorker } from './wicket-alert.worker.js';

/**
 * The one place that chooses how push notifications are sent. Without all three VAPID
 * settings nothing is sent, and the rest of the application works as usual. Tests put a fake
 * sender in its place.
 */
export function createPushSender(config: ConfigService<Env, true>): PushSender {
  const publicKey = config.get('VAPID_PUBLIC_KEY', { infer: true });
  const privateKey = config.get('VAPID_PRIVATE_KEY', { infer: true });
  const subject = config.get('VAPID_SUBJECT', { infer: true });
  if (!publicKey || !privateKey || !subject) return new UnconfiguredPushSender();
  new Logger('WicketAlerts').log('Wicket alerts are sent with Web Push.');
  return new WebPushSender({ publicKey, privateKey, subject });
}

@Module({
  imports: [MatchesModule],
  controllers: [PushController],
  providers: [
    { provide: PushSender, inject: [ConfigService], useFactory: createPushSender },
    PushSubscriptionsService,
    WicketAlertWorker,
  ],
})
export class PushModule {}
