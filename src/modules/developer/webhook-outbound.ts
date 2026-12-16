import { BadRequestException } from '@nestjs/common';
import * as http from 'node:http';
import * as https from 'node:https';
import {
  createPinnedLookup,
  resolvePublicRemoteAddresses,
  ResolvedRemoteAddress,
} from '../knowledge/remote-file-fetch';

const MAX_REDIRECTS = 3;
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface WebhookOutboundRequest {
  method: 'POST';
  headers: Record<string, string>;
  body: string;
}

export interface WebhookOutboundDependencies {
  resolve?: (hostname: string) => Promise<ResolvedRemoteAddress[]>;
  request?: (
    url: URL,
    address: ResolvedRemoteAddress,
    timeoutMs: number,
    maxBytes: number,
    request: WebhookOutboundRequest,
  ) => Promise<Response>;
}

export interface WebhookOutboundResult {
  ok: boolean;
  status: number;
  body: string;
  finalUrl: string;
}

export async function assertPublicWebhookUrl(
  input: string,
  resolver?: (hostname: string) => Promise<ResolvedRemoteAddress[]>,
) {
  const url = parseWebhookUrl(input);
  await resolveWebhookAddresses(
    url.hostname.replace(/^\[|\]$/g, ''),
    resolver,
    DEFAULT_TIMEOUT_MS,
  );
  return url.toString();
}

export async function postPublicWebhook(
  input: string,
  request: WebhookOutboundRequest,
  options: {
    timeoutMs?: number;
    maxResponseBytes?: number;
  } = {},
  dependencies: WebhookOutboundDependencies = {},
): Promise<WebhookOutboundResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxResponseBytes =
    options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const deadline = Date.now() + timeoutMs;
  const resolve = dependencies.resolve;
  const send = dependencies.request ?? requestPinnedAddress;
  let currentUrl = parseWebhookUrl(input);
  const requireHttps = currentUrl.protocol === 'https:';

  for (
    let redirectCount = 0;
    redirectCount <= MAX_REDIRECTS;
    redirectCount += 1
  ) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new BadRequestException('Webhook request timed out');
    }
    const hostname = currentUrl.hostname.replace(/^\[|\]$/g, '');
    const addresses = await resolveWebhookAddresses(
      hostname,
      resolve,
      remainingMs,
    );
    const requestTimeoutMs = deadline - Date.now();
    if (requestTimeoutMs <= 0) {
      throw new BadRequestException('Webhook request timed out');
    }
    const response = await send(
      currentUrl,
      addresses[0],
      requestTimeoutMs,
      maxResponseBytes,
      request,
    );
    if (!REDIRECT_STATUSES.has(response.status)) {
      return {
        ok: response.ok,
        status: response.status,
        body: await readLimitedResponseText(response, maxResponseBytes),
        finalUrl: currentUrl.toString(),
      };
    }

    const location = response.headers.get('location');
    if (!location) {
      throw new BadRequestException(
        'Webhook redirect did not include a destination',
      );
    }
    if (redirectCount === MAX_REDIRECTS) {
      throw new BadRequestException('Webhook has too many redirects');
    }
    try {
      currentUrl = parseWebhookUrl(new URL(location, currentUrl).toString());
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('Webhook redirect destination is invalid');
    }
    if (requireHttps && currentUrl.protocol !== 'https:') {
      throw new BadRequestException(
        'Webhook redirect cannot downgrade HTTPS',
      );
    }
  }

  throw new BadRequestException('Webhook has too many redirects');
}

export function sanitizeWebhookResponseBody(value: string) {
  return value
    .replace(
      /(authorization\s*:\s*(?:bearer|basic)\s+)[^\s,;]+/gi,
      '$1[REDACTED]',
    )
    .replace(
      /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password)\s*[=:]\s*["']?[^"'\s,;]+/gi,
      '$1=[REDACTED]',
    )
    .replace(/\p{Cc}/gu, ' ')
    .slice(0, 4_000);
}

export function safeWebhookErrorMessage(error: unknown) {
  if (error instanceof BadRequestException) {
    return error.message.slice(0, 500);
  }
  return 'Webhook delivery failed';
}

function parseWebhookUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BadRequestException('Webhook URL is invalid');
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password
  ) {
    throw new BadRequestException(
      'Webhook URL must use HTTP or HTTPS without credentials',
    );
  }
  return url;
}

async function resolveWebhookAddresses(
  hostname: string,
  resolver:
    | ((hostname: string) => Promise<ResolvedRemoteAddress[]>)
    | undefined,
  timeoutMs: number,
) {
  let timeout: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(
      () => reject(new BadRequestException('Webhook request timed out')),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([
      resolvePublicRemoteAddresses(hostname, resolver),
      timeoutPromise,
    ]);
  } catch (error) {
    if (error instanceof BadRequestException) {
      if (error.message.includes('Remote file host resolves')) {
        throw new BadRequestException(
          'Webhook host resolves to a restricted address',
        );
      }
      throw error;
    }
    throw new BadRequestException('Webhook host could not be resolved');
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function readLimitedResponseText(response: Response, maxBytes: number) {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new BadRequestException('Webhook response exceeds the size limit');
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw new BadRequestException('Webhook response exceeds the size limit');
  }
  return sanitizeWebhookResponseBody(bytes.toString('utf8'));
}

function requestPinnedAddress(
  url: URL,
  address: ResolvedRemoteAddress,
  timeoutMs: number,
  maxBytes: number,
  requestInput: WebhookOutboundRequest,
): Promise<Response> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const path = `${url.pathname}${url.search}`;
  const body = Buffer.from(requestInput.body);

  return new Promise((resolve, reject) => {
    let settled = false;
    const requestHeaders: http.OutgoingHttpHeaders = {
      ...requestInput.headers,
      host: url.host,
      'content-length': String(body.byteLength),
      'accept-encoding': 'identity',
      connection: 'close',
    };
    const handleResponse = (incoming: http.IncomingMessage) => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue;
        for (const item of Array.isArray(value) ? value : [value]) {
          headers.append(name, item);
        }
      }
      const status = incoming.statusCode ?? 502;
      if (REDIRECT_STATUSES.has(status)) {
        incoming.resume();
        finishResolve(
          new Response(null, {
            status,
            statusText: incoming.statusMessage,
            headers,
          }),
        );
        return;
      }

      const chunks: Buffer[] = [];
      let byteCount = 0;
      const contentLength = Number(incoming.headers['content-length']);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        incoming.destroy();
        finishReject(
          new BadRequestException('Webhook response exceeds the size limit'),
        );
        return;
      }
      incoming.on('data', (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        byteCount += buffer.byteLength;
        if (byteCount > maxBytes) {
          incoming.destroy();
          finishReject(
            new BadRequestException('Webhook response exceeds the size limit'),
          );
          return;
        }
        chunks.push(buffer);
      });
      incoming.on('end', () => {
        finishResolve(
          new Response(
            [204, 205, 304].includes(status) ? null : Buffer.concat(chunks),
            {
              status,
              statusText: incoming.statusMessage,
              headers,
            },
          ),
        );
      });
      incoming.on('error', () => finishReject(webhookRequestError()));
    };

    const requestOptions: http.RequestOptions = {
      hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      method: requestInput.method,
      path,
      headers: requestHeaders,
      lookup: createPinnedLookup(address),
      agent: false,
    };
    const outgoing =
      url.protocol === 'https:'
        ? https.request(requestOptions, handleResponse)
        : http.request(requestOptions, handleResponse);
    const timeout = setTimeout(() => {
      outgoing.destroy(new Error('Webhook request timed out'));
    }, timeoutMs);

    outgoing.on('error', (error) =>
      finishReject(
        error.message.includes('timed out')
          ? new BadRequestException('Webhook request timed out')
          : webhookRequestError(),
      ),
    );
    outgoing.end(body);

    function finishResolve(response: Response) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(response);
    }

    function finishReject(error: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    }
  });
}

function webhookRequestError() {
  return new BadRequestException('Webhook request failed');
}
