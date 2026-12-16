export const NOTIFICATION_QUEUE = 'notifications';
export const NOTIFICATION_EMAIL_JOB = 'deliver-email';
export const NOTIFICATION_DISPATCH_INTERVAL_MS = 30_000;
export const NOTIFICATION_LOCK_TIMEOUT_MS = 5 * 60_000;
export const NOTIFICATION_DEFAULT_MAX_ATTEMPTS = 5;

export const NOTIFICATION_TEMPLATE_VARIABLES = [
  'title',
  'content',
  'level',
  'userName',
  'userEmail',
  'appName',
  'tenantName',
] as const;
