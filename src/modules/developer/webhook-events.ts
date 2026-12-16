export interface WebhookEventDefinition {
  eventType: string;
  label: string;
  description: string;
  category: 'billing' | 'ai' | 'usage' | 'developer';
}

export const WEBHOOK_EVENT_CATALOG: WebhookEventDefinition[] = [
  {
    eventType: 'subscription.opened',
    label: 'Subscription opened',
    description: 'A tenant subscription was created and activated.',
    category: 'billing',
  },
  {
    eventType: 'subscription.renewed',
    label: 'Subscription renewed',
    description: 'A tenant subscription was renewed.',
    category: 'billing',
  },
  {
    eventType: 'subscription.refunded',
    label: 'Subscription refunded',
    description: 'An order was refunded and related entitlements were revoked.',
    category: 'billing',
  },
  {
    eventType: 'ai.call.succeeded',
    label: 'AI call succeeded',
    description: 'An AI provider call completed successfully.',
    category: 'ai',
  },
  {
    eventType: 'ai.call.failed',
    label: 'AI call failed',
    description: 'An AI provider call failed after the configured routing policy.',
    category: 'ai',
  },
  {
    eventType: 'usage.quota.exceeded',
    label: 'Quota exceeded',
    description: 'A tenant attempted to consume an exhausted entitlement.',
    category: 'usage',
  },
  {
    eventType: 'api_key.disabled',
    label: 'API key disabled',
    description: 'A developer API key was disabled by an administrator.',
    category: 'developer',
  },
];

export const ALLOWED_WEBHOOK_EVENTS = WEBHOOK_EVENT_CATALOG.map(
  (event) => event.eventType,
);
