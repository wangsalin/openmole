const VARIABLE_PATTERN = /\{\{\s*([a-zA-Z][a-zA-Z0-9_.]*)\s*\}\}/g;

export interface RenderedNotification {
  subject: string;
  text: string;
  html: string;
}

export function escapeNotificationHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function normalizedVariables(variables: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(variables).map(([key, value]) => [
      key,
      value === null || value === undefined ? '' : String(value),
    ]),
  );
}

export function renderNotificationTemplate(input: {
  subject: string;
  body: string;
  variables: Record<string, unknown>;
  brand?: string;
}): RenderedNotification {
  const variables = normalizedVariables(input.variables);
  const replace = (template: string) =>
    template.replace(VARIABLE_PATTERN, (_, key: string) => variables[key] ?? '');
  const subject = replace(input.subject)
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 300);
  const text = replace(input.body).trim();
  const brand = input.brand?.trim() || 'OpenMole';
  const safeBrand = escapeNotificationHtml(brand);
  const safeText = escapeNotificationHtml(text).replace(/\r?\n/g, '<br />');

  return {
    subject: subject || brand,
    text,
    html: `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:24px;background:#f3f6fa;color:#18212f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #d7dee8;border-radius:10px;padding:28px;">
    <p style="margin:0 0 18px;color:#4f647a;font-size:13px;font-weight:700;">${safeBrand}</p>
    <div style="font-size:14px;line-height:1.75;">${safeText}</div>
  </div>
</body>
</html>`,
  };
}

export function safeNotificationError(error: unknown) {
  if (error instanceof Error) {
    const message = error.message
      .replace(/(password|secret|token|authorization|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[redacted]')
      .replace(/\s+/g, ' ')
      .trim();
    return (message || 'Notification delivery failed').slice(0, 1000);
  }
  return 'Notification delivery failed';
}
