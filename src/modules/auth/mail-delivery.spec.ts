import assert from 'node:assert/strict';
import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AuthMailService } from './auth-mail.service';
import {
  MailDelivery,
  OutboxMailDelivery,
  SmtpMailDelivery,
  UnconfiguredMailDelivery,
  createMailDelivery,
} from './mail-delivery';

function config(values: Record<string, string | undefined>) {
  return { get: (key: string) => values[key] };
}

function exceptionCode(error: unknown) {
  assert.ok(error instanceof Error);
  const response = (
    error as { getResponse?: () => unknown }
  ).getResponse?.();
  assert.ok(response && typeof response === 'object' && 'code' in response);
  return (response as { code: string }).code;
}

test('createMailDelivery uses a private development outbox when SMTP is not configured', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'openmole-mail-outbox-'));
  try {
    const delivery = createMailDelivery(
      config({
        NODE_ENV: 'development',
        MAIL_OUTBOX_DIR: directory,
      }),
    );
    assert.ok(delivery instanceof OutboxMailDelivery);
    delivery.assertReady();

    const result = await delivery.send({
      to: 'user@example.com',
      subject: 'Reset password',
      text: 'Plain text body',
      html: '<p>HTML body</p>',
    });
    assert.equal(result.transport, 'outbox');
    assert.ok(result.storedPath);
    assert.match(result.storedPath, /\.json$/);

    const stored = JSON.parse(await readFile(result.storedPath, 'utf8')) as {
      to: string;
      subject: string;
      text: string;
      html: string;
      id: string;
    };
    assert.equal(stored.id, result.id);
    assert.equal(stored.to, 'user@example.com');
    assert.equal(stored.subject, 'Reset password');
    assert.equal(stored.text, 'Plain text body');
    assert.equal(stored.html, '<p>HTML body</p>');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('production email delivery fails closed when SMTP is not configured', async () => {
  const delivery = createMailDelivery(config({ NODE_ENV: 'production' }));
  assert.ok(delivery instanceof UnconfiguredMailDelivery);
  assert.throws(
    () => delivery.assertReady(),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      exceptionCode(error) === 'EMAIL_DELIVERY_NOT_CONFIGURED',
  );
  await assert.rejects(
    () =>
      delivery.send({
        to: 'user@example.com',
        subject: 'Subject',
        text: 'Text',
        html: '<p>HTML</p>',
      }),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      exceptionCode(error) === 'EMAIL_DELIVERY_NOT_CONFIGURED',
  );

  const outbox = new OutboxMailDelivery(
    config({ NODE_ENV: 'production', MAIL_OUTBOX_DIR: tmpdir() }),
  );
  assert.throws(
    () => outbox.assertReady(),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      exceptionCode(error) === 'EMAIL_DELIVERY_NOT_CONFIGURED',
  );
});

test('SMTP delivery sends configured messages and hides transport errors', async () => {
  const sent: Array<Record<string, unknown>> = [];
  const transporter = {
    sendMail: async (message: Record<string, unknown>) => {
      sent.push(message);
      return { messageId: '<message-1@example.com>' };
    },
  };
  const delivery = new SmtpMailDelivery(
    config({
      NODE_ENV: 'production',
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '2525',
      SMTP_SECURE: 'false',
      SMTP_USER: 'mailer',
      SMTP_PASSWORD: 'mailer-secret',
      MAIL_FROM: 'OpenMole <no-reply@example.com>',
    }),
    transporter,
  );
  delivery.assertReady();
  const result = await delivery.send({
    to: 'user@example.com',
    subject: 'Verify email',
    text: 'Text',
    html: '<p>HTML</p>',
  });
  assert.deepEqual(result, {
    id: '<message-1@example.com>',
    transport: 'smtp',
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, 'OpenMole <no-reply@example.com>');
  assert.equal(sent[0].to, 'user@example.com');
  assert.equal(sent[0].subject, 'Verify email');

  const failing = new SmtpMailDelivery(
    config({
      NODE_ENV: 'production',
      SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'mailer',
      SMTP_PASSWORD: 'mailer-secret',
    }),
    {
      sendMail: async () => {
        throw new Error(
          '535 authentication failed for mailer with mailer-secret',
        );
      },
    },
  );
  await assert.rejects(
    () =>
      failing.send({
        to: 'user@example.com',
        subject: 'Subject',
        text: 'Text',
        html: '<p>HTML</p>',
      }),
    (error: unknown) => {
      assert.ok(error instanceof BadGatewayException);
      assert.equal(exceptionCode(error), 'EMAIL_DELIVERY_FAILED');
      assert.equal(JSON.stringify(error.getResponse()).includes('mailer-secret'), false);
      return true;
    },
  );

  const incompleteAuth = new SmtpMailDelivery(
    config({
      SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'mailer',
      SMTP_PASSWORD: '',
    }),
  );
  assert.throws(
    () => incompleteAuth.assertReady(),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      exceptionCode(error) === 'EMAIL_DELIVERY_NOT_CONFIGURED',
  );
});

test('AuthMailService builds escaped action links and fails closed without a public URL', async () => {
  const messages: Array<Record<string, unknown>> = [];
  const delivery: MailDelivery = {
    transport: 'outbox',
    assertReady() {},
    async send(message) {
      messages.push(message as unknown as Record<string, unknown>);
      return { id: `mail-${messages.length}`, transport: 'outbox' };
    },
  };
  const service = new AuthMailService(
    config({
      ADMIN_WEB_URL: 'https://admin.example.com/console/',
      MAIL_BRAND_NAME: '<OpenMole & Co>',
    }) as never,
    delivery,
  );

  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const reset = await service.sendPasswordReset({
    to: 'user+<tag>@example.com',
    token: 'reset-token-value',
    expiresAt,
  });
  assert.equal(reset.transport, 'outbox');
  const resetMessage = messages[0];
  assert.equal(resetMessage.to, 'user+<tag>@example.com');
  assert.match(
    String(resetMessage.text),
    /https:\/\/admin\.example\.com\/console\/#\/auth\/reset-password\?token=reset-token-value/,
  );
  assert.equal(String(resetMessage.html).includes('<OpenMole & Co>'), false);
  assert.equal(
    String(resetMessage.html).includes('&lt;OpenMole &amp; Co&gt;'),
    true,
  );
  assert.equal(
    String(resetMessage.html).includes('user+&lt;tag&gt;@example.com'),
    true,
  );

  await service.sendEmailVerification({
    to: 'user@example.com',
    token: 'verify-token-value',
    expiresAt,
  });
  assert.match(
    String(messages[1].text),
    /https:\/\/admin\.example\.com\/console\/#\/auth\/verify-email\?token=verify-token-value/,
  );

  const missingBase = new AuthMailService(
    config({ NODE_ENV: 'production' }) as never,
    delivery,
  );
  assert.throws(
    () => missingBase.assertReady(),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      exceptionCode(error) === 'EMAIL_LINK_BASE_NOT_CONFIGURED',
  );

  const credentialUrl = new AuthMailService(
    config({ ADMIN_WEB_URL: 'https://user:pass@admin.example.com' }) as never,
    delivery,
  );
  assert.throws(
    () => credentialUrl.assertReady(),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      exceptionCode(error) === 'EMAIL_LINK_BASE_NOT_CONFIGURED',
  );
});
