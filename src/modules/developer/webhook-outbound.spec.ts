import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { describe, it } from 'node:test';
import {
  assertPublicWebhookUrl,
  postPublicWebhook,
  sanitizeWebhookResponseBody,
  WebhookOutboundRequest,
} from './webhook-outbound';
import { ResolvedRemoteAddress } from '../knowledge/remote-file-fetch';

const publicAddress: ResolvedRemoteAddress = {
  address: '93.184.216.34',
  family: 4,
};

const request: WebhookOutboundRequest = {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-webhook-event': 'test.event',
  },
  body: '{"ok":true}',
};

describe('Webhook outbound URL policy', () => {
  it('rejects credentials, non-HTTP schemes, and restricted literals', async () => {
    for (const url of [
      'https://user:password@hooks.example/events',
      'ftp://hooks.example/events',
      'http://127.0.0.1/events',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/events',
      'http://[fc00::1]/events',
    ]) {
      await assert.rejects(() => assertPublicWebhookUrl(url), isBadRequest, url);
    }
  });

  it('rejects the whole DNS answer when any address is restricted', async () => {
    await assert.rejects(
      () =>
        assertPublicWebhookUrl('https://hooks.example/events', async () => [
          publicAddress,
          { address: '10.0.0.10', family: 4 },
        ]),
      isBadRequest,
    );
  });

  it('accepts a public host and normalizes the URL', async () => {
    const url = await assertPublicWebhookUrl(
      'https://hooks.example:8443/events?source=test',
      async () => [publicAddress],
    );
    assert.equal(url, 'https://hooks.example:8443/events?source=test');
  });
});

describe('Webhook outbound delivery', () => {
  it('sends POST to the validated and pinned address', async () => {
    let captured:
      | {
          address: ResolvedRemoteAddress;
          request: WebhookOutboundRequest;
        }
      | undefined;
    const result = await postPublicWebhook(
      'https://hooks.example/events',
      request,
      {},
      {
        resolve: async () => [publicAddress],
        request: async (_url, address, _timeout, _maxBytes, outgoing) => {
          captured = { address, request: outgoing };
          return new Response('accepted', { status: 202 });
        },
      },
    );

    assert.deepEqual(captured, { address: publicAddress, request });
    assert.deepEqual(result, {
      ok: true,
      status: 202,
      body: 'accepted',
      finalUrl: 'https://hooks.example/events',
    });
  });

  it('checks every redirect target before sending another request', async () => {
    const requestedHosts: string[] = [];
    await assert.rejects(
      () =>
        postPublicWebhook(
          'https://hooks.example/events',
          request,
          {},
          {
            resolve: async (hostname) =>
              hostname === 'private.example'
                ? [{ address: '169.254.169.254', family: 4 }]
                : [publicAddress],
            request: async (url) => {
              requestedHosts.push(url.hostname);
              return Response.redirect(
                'https://private.example/internal',
                307,
              );
            },
          },
        ),
      isBadRequest,
    );
    assert.deepEqual(requestedHosts, ['hooks.example']);
  });

  it('resolves the hostname again after redirect and blocks DNS rebinding', async () => {
    let resolutionCount = 0;
    await assert.rejects(
      () =>
        postPublicWebhook(
          'https://hooks.example/events',
          request,
          {},
          {
            resolve: async () => {
              resolutionCount += 1;
              return resolutionCount === 1
                ? [publicAddress]
                : [{ address: '192.168.1.10', family: 4 }];
            },
            request: async () =>
              Response.redirect('https://hooks.example/retry', 307),
          },
        ),
      isBadRequest,
    );
    assert.equal(resolutionCount, 2);
  });

  it('allows three redirects and rejects a fourth', async () => {
    let requestCount = 0;
    await assert.rejects(
      () =>
        postPublicWebhook(
          'https://hooks.example/events',
          request,
          {},
          {
            resolve: async () => [publicAddress],
            request: async (url) => {
              requestCount += 1;
              return Response.redirect(
                `https://${url.hostname}/redirect-${requestCount}`,
                307,
              );
            },
          },
        ),
      isBadRequest,
    );
    assert.equal(requestCount, 4);
  });

  it('rejects HTTPS downgrade redirects', async () => {
    await assert.rejects(
      () =>
        postPublicWebhook(
          'https://hooks.example/events',
          request,
          {},
          {
            resolve: async () => [publicAddress],
            request: async () =>
              Response.redirect('http://hooks.example/events', 307),
          },
        ),
      isBadRequest,
    );
  });

  it('caps response bodies and redacts token-like values', async () => {
    await assert.rejects(
      () =>
        postPublicWebhook(
          'https://hooks.example/events',
          request,
          { maxResponseBytes: 8 },
          {
            resolve: async () => [publicAddress],
            request: async () => new Response('response-too-large'),
          },
        ),
      isBadRequest,
    );

    const sanitized = sanitizeWebhookResponseBody(
      'Authorization: Bearer top-secret api_key=other-secret',
    );
    assert.match(sanitized, /Bearer \[REDACTED\]/);
    assert.match(sanitized, /api_key=\[REDACTED\]/);
    assert.doesNotMatch(sanitized, /top-secret|other-secret/);
  });

  it('applies one timeout budget to DNS resolution', async () => {
    await assert.rejects(
      () =>
        postPublicWebhook(
          'https://hooks.example/events',
          request,
          { timeoutMs: 5 },
          {
            resolve: async () => new Promise(() => undefined),
          },
        ),
      isBadRequest,
    );
  });
});

function isBadRequest(error: unknown) {
  return error instanceof BadRequestException;
}
