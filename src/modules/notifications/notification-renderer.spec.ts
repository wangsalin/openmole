import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  renderNotificationTemplate,
  safeNotificationError,
} from './notification-renderer';

test('notification renderer interpolates variables and escapes generated HTML', () => {
  const rendered = renderNotificationTemplate({
    subject: '[{{level}}] {{title}}',
    body: 'Hello {{userName}}\n{{content}}',
    variables: {
      level: 'warning',
      title: '<Maintenance>',
      userName: 'Alice',
      content: '<script>alert(1)</script>',
    },
    brand: 'OpenMole',
  });

  assert.equal(rendered.subject, '[warning] <Maintenance>');
  assert.match(rendered.text, /<script>alert\(1\)<\/script>/);
  assert.match(rendered.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(rendered.html.includes('<script>alert(1)</script>'), false);
});

test('notification renderer removes header newlines and redacts delivery errors', () => {
  const rendered = renderNotificationTemplate({
    subject: '{{title}}',
    body: 'body',
    variables: { title: 'Hello\r\nBcc: attacker@example.com' },
  });
  assert.equal(rendered.subject, 'Hello Bcc: attacker@example.com');

  const message = safeNotificationError(
    new Error('SMTP failed password=super-secret token=abc123'),
  );
  assert.equal(message.includes('super-secret'), false);
  assert.equal(message.includes('abc123'), false);
});
