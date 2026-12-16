import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { BadRequestException } from '@nestjs/common';
import * as http from 'node:http';
import * as https from 'node:https';
import type { LookupFunction } from 'node:net';

const MAX_REDIRECTS = 5;

const blockedIpv4 = new BlockList();
for (const subnet of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '168.63.129.16/32',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
]) {
  const [address, prefix] = subnet.split('/');
  blockedIpv4.addSubnet(address, Number(prefix), 'ipv4');
}

const blockedIpv6 = new BlockList();
for (const subnet of [
  '::/128',
  '::1/128',
  '::ffff:0:0/96',
  '64:ff9b::/96',
  '64:ff9b:1::/48',
  '100::/64',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  'fc00::/7',
  'fe80::/10',
  'ff00::/8',
]) {
  const [address, prefix] = subnet.split('/');
  blockedIpv6.addSubnet(address, Number(prefix), 'ipv6');
}

const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

export interface RemoteFileFetchOptions {
  timeoutMs: number;
  maxBytes: number;
  init?: RequestInit;
}

export interface ResolvedRemoteAddress {
  address: string;
  family: 4 | 6;
}

export interface RemoteFileFetchDependencies {
  resolve?: (hostname: string) => Promise<ResolvedRemoteAddress[]>;
  request?: (
    url: URL,
    address: ResolvedRemoteAddress,
    timeoutMs: number,
    maxBytes: number,
    init?: RequestInit,
  ) => Promise<Response>;
}

export function isPublicRemoteAddress(address: string) {
  const family = isIP(address);
  if (family === 4) {
    return !blockedIpv4.check(address, 'ipv4');
  }
  if (family === 6) {
    return (
      globalIpv6.check(address, 'ipv6') && !blockedIpv6.check(address, 'ipv6')
    );
  }
  return false;
}

export async function resolvePublicRemoteAddresses(
  hostname: string,
  resolver: (hostname: string) => Promise<ResolvedRemoteAddress[]> = lookupAll,
) {
  const literalFamily = isIP(hostname);
  const addresses = literalFamily
    ? [{ address: hostname, family: literalFamily as 4 | 6 }]
    : await resolver(hostname);

  if (
    addresses.length === 0 ||
    addresses.some(
      ({ address, family }) =>
        !isPublicRemoteAddress(address) || isIP(address) !== family,
    )
  ) {
    throw new BadRequestException(
      'Remote file host resolves to a restricted address',
    );
  }

  return addresses;
}

export function createPinnedLookup(
  address: ResolvedRemoteAddress,
): LookupFunction {
  return ((_hostname, options, callback) => {
    if (typeof options === 'object' && options !== null && options.all) {
      callback(null, [address]);
      return;
    }
    callback(null, address.address, address.family);
  }) as LookupFunction;
}

export async function fetchRemoteFile(
  input: string,
  options: RemoteFileFetchOptions,
  dependencies: RemoteFileFetchDependencies = {},
) {
  const resolve = dependencies.resolve ?? lookupAll;
  const request = dependencies.request ?? requestPinnedAddress;
  const deadline = Date.now() + options.timeoutMs;
  let currentUrl = parsePublicHttpUrl(input);
  const requireHttps = currentUrl.protocol === 'https:';

  for (
    let redirectCount = 0;
    redirectCount <= MAX_REDIRECTS;
    redirectCount += 1
  ) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new BadRequestException('Remote file fetch timed out');
    }
    const hostname = currentUrl.hostname.replace(/^\[|\]$/g, '');
    const addresses = await resolveWithTimeout(hostname, resolve, remainingMs);
    const requestTimeoutMs = deadline - Date.now();
    if (requestTimeoutMs <= 0) {
      throw new BadRequestException('Remote file fetch timed out');
    }
    const response = await request(
      currentUrl,
      addresses[0],
      requestTimeoutMs,
      options.maxBytes,
      options.init,
    );
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    if (options.init?.redirect === 'error') {
      throw new BadRequestException(
        'Remote file redirects are not allowed for this request',
      );
    }

    const location = response.headers.get('location');
    if (!location) {
      throw new BadRequestException(
        'Remote file redirect did not include a destination',
      );
    }
    if (redirectCount === MAX_REDIRECTS) {
      throw new BadRequestException('Remote file has too many redirects');
    }

    try {
      currentUrl = parsePublicHttpUrl(new URL(location, currentUrl).toString());
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        'Remote file redirect destination is invalid',
      );
    }
    if (requireHttps && currentUrl.protocol !== 'https:') {
      throw new BadRequestException(
        'Remote file redirect cannot downgrade HTTPS',
      );
    }
  }

  throw new BadRequestException('Remote file has too many redirects');
}

async function resolveWithTimeout(
  hostname: string,
  resolver: (hostname: string) => Promise<ResolvedRemoteAddress[]>,
  timeoutMs: number,
) {
  let timeout: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(
      () => reject(new BadRequestException('Remote file fetch timed out')),
      timeoutMs,
    );
  });

  try {
    return await Promise.race([
      resolvePublicRemoteAddresses(hostname, resolver),
      timeoutPromise,
    ]);
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('Remote file host could not be resolved');
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function parsePublicHttpUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BadRequestException('Remote file URL is invalid');
  }

  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password
  ) {
    throw new BadRequestException(
      'Remote file URL must use HTTP or HTTPS without credentials',
    );
  }

  return url;
}

async function lookupAll(hostname: string): Promise<ResolvedRemoteAddress[]> {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((result) => ({
    address: result.address,
    family: result.family as 4 | 6,
  }));
}

function requestPinnedAddress(
  url: URL,
  address: ResolvedRemoteAddress,
  timeoutMs: number,
  maxBytes: number,
  init?: RequestInit,
): Promise<Response> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const path = `${url.pathname}${url.search}`;

  return new Promise((resolve, reject) => {
    let settled = false;
    const requestHeaders = Object.fromEntries(
      new Headers(init?.headers).entries(),
    ) as http.OutgoingHttpHeaders;
    const body = serializeRequestBody(init?.body);
    if (
      body !== undefined &&
      requestHeaders['content-length'] === undefined &&
      requestHeaders['transfer-encoding'] === undefined
    ) {
      requestHeaders['content-length'] = Buffer.byteLength(body);
    }
    const handleResponse = (incoming: http.IncomingMessage) => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue;
        for (const item of Array.isArray(value) ? value : [value]) {
          headers.append(name, item);
        }
      }

      const status = incoming.statusCode ?? 502;
      if ([301, 302, 303, 307, 308].includes(status)) {
        incoming.destroy();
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
          new BadRequestException(
            'Remote file exceeds the configured size limit',
          ),
        );
        return;
      }

      incoming.on('data', (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        byteCount += buffer.byteLength;
        if (byteCount > maxBytes) {
          incoming.destroy();
          finishReject(
            new BadRequestException(
              'Remote file exceeds the configured size limit',
            ),
          );
          return;
        }
        chunks.push(buffer);
      });
      incoming.on('end', () => {
        const body = [204, 205, 304].includes(status)
          ? null
          : Buffer.concat(chunks);
        finishResolve(
          new Response(body, {
            status,
            statusText: incoming.statusMessage,
            headers,
          }),
        );
      });
      incoming.on('error', (error) => finishReject(mapRequestError(error)));
    };
    const requestOptions: http.RequestOptions = {
      hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      method: init?.method ?? 'GET',
      path,
      headers: {
        ...requestHeaders,
        host: url.host,
        'accept-encoding': 'identity',
        connection: 'close',
      },
      lookup: createPinnedLookup(address),
      agent: false,
    };
    const request =
      url.protocol === 'https:'
        ? https.request(requestOptions, handleResponse)
        : http.request(requestOptions, handleResponse);
    const timeout = setTimeout(() => {
      request.destroy(new Error('Remote file fetch timed out'));
    }, timeoutMs);

    request.on('error', (error) => finishReject(mapRequestError(error)));
    request.end(body);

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

function serializeRequestBody(body: BodyInit | null | undefined) {
  if (body === null || body === undefined) return undefined;
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  throw new BadRequestException(
    'Remote file request body type is not supported',
  );
}

function mapRequestError(error: Error) {
  const message = error.message.includes('size limit')
    ? 'Remote file exceeds the configured size limit'
    : error.message.includes('timed out')
      ? 'Remote file fetch timed out'
      : 'Remote file fetch failed';
  return new BadRequestException(message);
}
