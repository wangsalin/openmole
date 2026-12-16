import { BadRequestException } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  isPublicRemoteAddress,
  type ResolvedRemoteAddress,
} from '../knowledge/remote-file-fetch';

const alwaysBlockedIpv4 = new BlockList();
alwaysBlockedIpv4.addSubnet('169.254.0.0', 16, 'ipv4');

const alwaysBlockedIpv6 = new BlockList();
alwaysBlockedIpv6.addSubnet('fe80::', 10, 'ipv6');

export interface ObjectStorageConnectionConfig {
  endpoint: string;
  region: string;
  bucket: string;
  useSsl: boolean;
  pathStyle: boolean;
  accessKey: string;
  secretKey: string;
  allowPrivateNetwork: boolean;
  allowedPrivateHosts: string[];
}

export interface ObjectStorageCheckResult {
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  message: string;
}

export interface ObjectStorageTransferResult {
  statusCode: number;
  headers: Record<string, string>;
  body: Buffer;
}

export interface ObjectStorageTransferDependencies {
  resolve?: (hostname: string) => Promise<ResolvedRemoteAddress[]>;
  request?: (
    url: URL,
    address: ResolvedRemoteAddress,
    request: {
      method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
      headers: Record<string, string>;
      body?: Buffer | Readable;
      maxResponseBytes: number;
    },
    timeoutMs: number,
  ) => Promise<ObjectStorageTransferResult>;
  now?: () => Date;
}

export interface ObjectStorageClientDependencies {
  resolve?: (hostname: string) => Promise<ResolvedRemoteAddress[]>;
  request?: (
    url: URL,
    address: ResolvedRemoteAddress,
    headers: Record<string, string>,
    timeoutMs: number,
  ) => Promise<number>;
  now?: () => Date;
}

export async function checkObjectStorageConnection(
  config: ObjectStorageConnectionConfig,
  timeoutMs = 5_000,
  dependencies: ObjectStorageClientDependencies = {},
): Promise<ObjectStorageCheckResult> {
  const startedAt = Date.now();
  const endpoint = parseEndpoint(config.endpoint, config.useSsl);
  const hostname = endpoint.hostname.replace(/^\[|\]$/g, '');
  const resolve = dependencies.resolve ?? lookupAll;
  const addresses = await resolveEndpointAddresses(hostname, config, resolve);
  const request = dependencies.request ?? requestPinnedAddress;
  const requestUrl = buildBucketUrl(endpoint, config);
  const now = dependencies.now?.() ?? new Date();
  const headers = signS3HeadRequest({
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    now,
  });

  try {
    const statusCode = await request(
      requestUrl,
      addresses[0],
      headers,
      timeoutMs,
    );
    const latencyMs = Date.now() - startedAt;
    if (statusCode >= 200 && statusCode < 300) {
      return {
        ok: true,
        statusCode,
        latencyMs,
        message: 'Bucket is reachable and the signed request was accepted.',
      };
    }
    return {
      ok: false,
      statusCode,
      latencyMs,
      message: connectivityMessage(statusCode),
    };
  } catch {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      message: 'Object storage connection failed or timed out.',
    };
  }
}

export async function ensureObjectStorageBucket(
  config: ObjectStorageConnectionConfig,
  timeoutMs = 5_000,
  dependencies: ObjectStorageTransferDependencies = {},
) {
  const endpoint = parseEndpoint(config.endpoint, config.useSsl);
  const address = await resolveObjectAddress(endpoint, config, dependencies);
  const request = dependencies.request ?? requestPinnedObject;
  const requestUrl = buildBucketUrl(endpoint, config);
  const now = dependencies.now?.() ?? new Date();
  const headHeaders = signS3ObjectRequest({
    method: 'HEAD',
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    payload: Buffer.alloc(0),
    now,
  });
  const head = await request(
    requestUrl,
    address,
    {
      method: 'HEAD',
      headers: headHeaders,
      maxResponseBytes: 64 * 1024,
    },
    timeoutMs,
  );
  if (head.statusCode >= 200 && head.statusCode < 300) {
    return { created: false, statusCode: head.statusCode };
  }
  if (head.statusCode !== 404) {
    throw new BadRequestException(
      `Object storage bucket check failed with HTTP ${head.statusCode}`,
    );
  }

  const createHeaders = signS3ObjectRequest({
    method: 'PUT',
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    payload: Buffer.alloc(0),
    now,
  });
  const created = await request(
    requestUrl,
    address,
    {
      method: 'PUT',
      headers: {
        ...createHeaders,
        'content-length': '0',
      },
      body: Buffer.alloc(0),
      maxResponseBytes: 64 * 1024,
    },
    timeoutMs,
  );
  if (created.statusCode < 200 || created.statusCode >= 300) {
    throw new BadRequestException(
      `Object storage bucket creation failed with HTTP ${created.statusCode}`,
    );
  }
  return { created: true, statusCode: created.statusCode };
}

export async function putObjectStorageObject(
  config: ObjectStorageConnectionConfig,
  objectKey: string,
  body: Buffer,
  contentType: string,
  timeoutMs = 10_000,
  dependencies: ObjectStorageTransferDependencies = {},
) {
  const endpoint = parseEndpoint(config.endpoint, config.useSsl);
  const address = await resolveObjectAddress(endpoint, config, dependencies);
  const requestUrl = buildObjectUrl(endpoint, config, objectKey);
  const now = dependencies.now?.() ?? new Date();
  const headers = signS3ObjectRequest({
    method: 'PUT',
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    payload: body,
    contentType,
    now,
  });
  const request = dependencies.request ?? requestPinnedObject;
  return request(
    requestUrl,
    address,
    {
      method: 'PUT',
      headers: {
        ...headers,
        'content-length': String(body.byteLength),
      },
      body,
      maxResponseBytes: 256 * 1024,
    },
    timeoutMs,
  );
}

export async function putObjectStorageFile(
  config: ObjectStorageConnectionConfig,
  objectKey: string,
  filePath: string,
  sizeBytes: number,
  sha256: string,
  contentType: string,
  timeoutMs = 10_000,
  dependencies: ObjectStorageTransferDependencies = {},
) {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    throw new BadRequestException('Object storage file size is invalid');
  }
  if (!/^[a-f0-9]{64}$/i.test(sha256)) {
    throw new BadRequestException('Object storage file checksum is invalid');
  }
  const endpoint = parseEndpoint(config.endpoint, config.useSsl);
  const address = await resolveObjectAddress(endpoint, config, dependencies);
  const requestUrl = buildObjectUrl(endpoint, config, objectKey);
  const now = dependencies.now?.() ?? new Date();
  const headers = signS3ObjectRequest({
    method: 'PUT',
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    payload: Buffer.alloc(0),
    payloadSha256: sha256.toLowerCase(),
    contentType,
    now,
  });
  const request = dependencies.request ?? requestPinnedObject;
  const stream = createReadStream(filePath);
  try {
    return await request(
      requestUrl,
      address,
      {
        method: 'PUT',
        headers: {
          ...headers,
          'content-length': String(sizeBytes),
        },
        body: stream,
        maxResponseBytes: 256 * 1024,
      },
      timeoutMs,
    );
  } finally {
    stream.destroy();
  }
}

export async function getObjectStorageObject(
  config: ObjectStorageConnectionConfig,
  objectKey: string,
  timeoutMs = 10_000,
  maxResponseBytes = 10 * 1024 * 1024,
  dependencies: ObjectStorageTransferDependencies = {},
) {
  const endpoint = parseEndpoint(config.endpoint, config.useSsl);
  const address = await resolveObjectAddress(endpoint, config, dependencies);
  const requestUrl = buildObjectUrl(endpoint, config, objectKey);
  const now = dependencies.now?.() ?? new Date();
  const headers = signS3ObjectRequest({
    method: 'GET',
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    payload: Buffer.alloc(0),
    now,
  });
  const request = dependencies.request ?? requestPinnedObject;
  return request(
    requestUrl,
    address,
    {
      method: 'GET',
      headers,
      maxResponseBytes,
    },
    timeoutMs,
  );
}

export async function headObjectStorageObject(
  config: ObjectStorageConnectionConfig,
  objectKey: string,
  timeoutMs = 10_000,
  dependencies: ObjectStorageTransferDependencies = {},
) {
  const endpoint = parseEndpoint(config.endpoint, config.useSsl);
  const address = await resolveObjectAddress(endpoint, config, dependencies);
  const requestUrl = buildObjectUrl(endpoint, config, objectKey);
  const now = dependencies.now?.() ?? new Date();
  const headers = signS3ObjectRequest({
    method: 'HEAD',
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    payload: Buffer.alloc(0),
    now,
  });
  const request = dependencies.request ?? requestPinnedObject;
  return request(
    requestUrl,
    address,
    {
      method: 'HEAD',
      headers,
      maxResponseBytes: 64 * 1024,
    },
    timeoutMs,
  );
}

export async function downloadObjectStorageObjectToFile(
  config: ObjectStorageConnectionConfig,
  objectKey: string,
  destination: string,
  timeoutMs = 10_000,
) {
  const endpoint = parseEndpoint(config.endpoint, config.useSsl);
  const address = await resolveObjectAddress(endpoint, config, {});
  const requestUrl = buildObjectUrl(endpoint, config, objectKey);
  const headers = signS3ObjectRequest({
    method: 'GET',
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    payload: Buffer.alloc(0),
    now: new Date(),
  });
  return requestPinnedObjectToFile(
    requestUrl,
    address,
    {
      method: 'GET',
      headers,
    },
    destination,
    timeoutMs,
  );
}

export async function deleteObjectStorageObject(
  config: ObjectStorageConnectionConfig,
  objectKey: string,
  timeoutMs = 10_000,
  dependencies: ObjectStorageTransferDependencies = {},
) {
  const endpoint = parseEndpoint(config.endpoint, config.useSsl);
  const address = await resolveObjectAddress(endpoint, config, dependencies);
  const requestUrl = buildObjectUrl(endpoint, config, objectKey);
  const now = dependencies.now?.() ?? new Date();
  const headers = signS3ObjectRequest({
    method: 'DELETE',
    url: requestUrl,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    payload: Buffer.alloc(0),
    now,
  });
  const request = dependencies.request ?? requestPinnedObject;
  return request(
    requestUrl,
    address,
    {
      method: 'DELETE',
      headers,
      maxResponseBytes: 64 * 1024,
    },
    timeoutMs,
  );
}

export function signS3ObjectRequest(input: {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  url: URL;
  region: string;
  accessKey: string;
  secretKey: string;
  payload: Buffer;
  payloadSha256?: string;
  contentType?: string;
  now: Date;
}) {
  const amzDate = input.now
    .toISOString()
    .replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash =
    input.payloadSha256 ??
    createHash('sha256').update(input.payload).digest('hex');
  const values: Record<string, string> = {
    host: input.url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (input.contentType) {
    values['content-type'] = input.contentType;
  }
  const entries = Object.entries(values).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const signedHeaders = entries.map(([name]) => name).join(';');
  const canonicalHeaders = entries
    .map(([name, value]) => `${name}:${value.trim()}\n`)
    .join('');
  const canonicalRequest = [
    input.method,
    canonicalS3Path(input.url),
    canonicalS3Query(input.url),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${dateStamp}/${input.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');
  const signingKey = hmac(
    hmac(
      hmac(hmac(`AWS4${input.secretKey}`, dateStamp), input.region),
      's3',
    ),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey)
    .update(stringToSign)
    .digest('hex');

  return {
    ...values,
    authorization:
      `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export async function resolveEndpointAddresses(
  hostname: string,
  config: Pick<
    ObjectStorageConnectionConfig,
    'allowPrivateNetwork' | 'allowedPrivateHosts'
  >,
  resolver: (hostname: string) => Promise<ResolvedRemoteAddress[]> = lookupAll,
) {
  const normalizedHostname = hostname.toLowerCase();
  const literalFamily = isIP(normalizedHostname);
  const addresses = literalFamily
    ? [{ address: normalizedHostname, family: literalFamily as 4 | 6 }]
    : await resolver(normalizedHostname).catch(() => []);

  if (addresses.length === 0) {
    throw new BadRequestException(
      'Object storage endpoint could not be resolved',
    );
  }
  if (
    addresses.some(
      ({ address, family }) =>
        isIP(address) !== family || isAlwaysBlockedAddress(address),
    )
  ) {
    throw new BadRequestException(
      'Object storage endpoint resolves to a prohibited network address',
    );
  }

  const containsPrivateAddress = addresses.some(
    ({ address }) => !isPublicRemoteAddress(address),
  );
  if (!containsPrivateAddress) return addresses;

  const allowedPrivateHosts = new Set(
    config.allowedPrivateHosts.map((host) => host.trim().toLowerCase()),
  );
  if (
    !config.allowPrivateNetwork ||
    !allowedPrivateHosts.has(normalizedHostname)
  ) {
    throw new BadRequestException(
      'Private object storage endpoints require an explicit trusted-host allowlist entry',
    );
  }
  return addresses;
}

export function signS3HeadRequest(input: {
  url: URL;
  region: string;
  accessKey: string;
  secretKey: string;
  now: Date;
}) {
  const amzDate = input.now
    .toISOString()
    .replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = createHash('sha256').update('').digest('hex');
  const canonicalHeaders = [
    `host:${input.url.host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
    '',
  ].join('\n');
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    'HEAD',
    canonicalS3Path(input.url),
    canonicalS3Query(input.url),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${dateStamp}/${input.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');
  const signingKey = hmac(
    hmac(
      hmac(hmac(`AWS4${input.secretKey}`, dateStamp), input.region),
      's3',
    ),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey)
    .update(stringToSign)
    .digest('hex');

  return {
    host: input.url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    authorization:
      `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function parseEndpoint(endpoint: string, useSsl: boolean) {
  let url: URL;
  try {
    url = new URL(`${useSsl ? 'https' : 'http'}://${endpoint}`);
  } catch {
    throw new BadRequestException('Object storage endpoint is invalid');
  }
  if (
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new BadRequestException(
      'Object storage endpoint must contain only a hostname and optional port',
    );
  }
  return url;
}

function buildBucketUrl(
  endpoint: URL,
  config: Pick<ObjectStorageConnectionConfig, 'bucket' | 'pathStyle'>,
) {
  const url = new URL(endpoint);
  if (config.pathStyle) {
    url.pathname = `/${encodeURIComponent(config.bucket)}/`;
    return url;
  }
  url.hostname = `${config.bucket}.${url.hostname}`;
  url.pathname = '/';
  return url;
}

function buildObjectUrl(
  endpoint: URL,
  config: Pick<ObjectStorageConnectionConfig, 'bucket' | 'pathStyle'>,
  objectKey: string,
) {
  const segments = objectKey.split('/');
  if (
    !objectKey ||
    objectKey.startsWith('/') ||
    objectKey.includes('\\') ||
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        [...segment].some((character) => character.charCodeAt(0) < 32),
    )
  ) {
    throw new BadRequestException('Object storage key is invalid');
  }
  const encodedKey = segments.map((segment) => encodeURIComponent(segment)).join('/');
  const url = new URL(endpoint);
  if (config.pathStyle) {
    url.pathname = `/${encodeURIComponent(config.bucket)}/${encodedKey}`;
    return url;
  }
  url.hostname = `${config.bucket}.${url.hostname}`;
  url.pathname = `/${encodedKey}`;
  return url;
}

async function resolveObjectAddress(
  endpoint: URL,
  config: ObjectStorageConnectionConfig,
  dependencies: ObjectStorageTransferDependencies,
) {
  const hostname = endpoint.hostname.replace(/^\[|\]$/g, '');
  const addresses = await resolveEndpointAddresses(
    hostname,
    config,
    dependencies.resolve ?? lookupAll,
  );
  return addresses[0];
}

function connectivityMessage(statusCode: number) {
  if (statusCode === 401 || statusCode === 403) {
    return 'Credentials were rejected or do not allow HeadBucket.';
  }
  if (statusCode === 404) {
    return 'Bucket was not found.';
  }
  if (statusCode === 301 || statusCode === 307 || statusCode === 308) {
    return 'Endpoint redirected the request. Verify the region and endpoint.';
  }
  return `Object storage returned HTTP ${statusCode}.`;
}

function isAlwaysBlockedAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return alwaysBlockedIpv4.check(address, 'ipv4');
  if (family === 6) return alwaysBlockedIpv6.check(address, 'ipv6');
  return true;
}

function hmac(key: string | Buffer, value: string) {
  return createHmac('sha256', key).update(value).digest();
}

function canonicalS3Path(url: URL) {
  return url.pathname
    .split('/')
    .map((segment) => awsRfc3986Encode(decodeURIComponent(segment)))
    .join('/');
}

function canonicalS3Query(url: URL) {
  return [...url.searchParams.entries()]
    .map(([name, value]) => [
      awsRfc3986Encode(name),
      awsRfc3986Encode(value),
    ])
    .sort(([leftName, leftValue], [rightName, rightValue]) => {
      if (leftName !== rightName) return leftName < rightName ? -1 : 1;
      if (leftValue === rightValue) return 0;
      return leftValue < rightValue ? -1 : 1;
    })
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
}

function awsRfc3986Encode(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

async function lookupAll(hostname: string): Promise<ResolvedRemoteAddress[]> {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((result) => ({
    address: result.address,
    family: result.family as 4 | 6,
  }));
}

function createPinnedLookup(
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

function requestPinnedAddress(
  url: URL,
  address: ResolvedRemoteAddress,
  headers: Record<string, string>,
  timeoutMs: number,
) {
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const requestOptions: https.RequestOptions = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      method: 'HEAD',
      path: `${url.pathname}${url.search}`,
      headers,
      lookup: createPinnedLookup(address),
      agent: false,
    };
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(requestOptions, (response) => {
      response.resume();
      finish(response.statusCode ?? 502);
    });
    const timeout = setTimeout(() => {
      request.destroy(new Error('timeout'));
    }, timeoutMs);

    request.on('error', (error) => finishReject(error));
    request.end();

    function finish(statusCode: number) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(statusCode);
    }

    function finishReject(error: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    }
  });
}

function requestPinnedObject(
  url: URL,
  address: ResolvedRemoteAddress,
  input: {
    method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
    headers: Record<string, string>;
    body?: Buffer | Readable;
    maxResponseBytes: number;
  },
  timeoutMs: number,
) {
  return new Promise<ObjectStorageTransferResult>((resolve, reject) => {
    let settled = false;
    const requestOptions: https.RequestOptions = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      method: input.method,
      path: `${url.pathname}${url.search}`,
      headers: input.headers,
      lookup: createPinnedLookup(address),
      agent: false,
    };
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(requestOptions, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > input.maxResponseBytes) {
          request.destroy(new Error('response too large'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        const headers = Object.fromEntries(
          Object.entries(response.headers).map(([name, value]) => [
            name.toLowerCase(),
            Array.isArray(value) ? value.join(',') : String(value ?? ''),
          ]),
        );
        finish({
          statusCode: response.statusCode ?? 502,
          headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    const timeout = setTimeout(() => {
      request.destroy(new Error('timeout'));
    }, timeoutMs);

    request.on('error', (error) => finishReject(error));
    if (Buffer.isBuffer(input.body)) {
      if (input.body.byteLength) request.write(input.body);
    } else if (input.body) {
      input.body.on('error', finishReject);
      input.body.pipe(request);
      return;
    }
    request.end();

    function finish(result: ObjectStorageTransferResult) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    }

    function finishReject(error: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    }
  });
}

function requestPinnedObjectToFile(
  url: URL,
  address: ResolvedRemoteAddress,
  input: {
    method: 'GET' | 'HEAD' | 'DELETE';
    headers: Record<string, string>;
  },
  destination: string,
  timeoutMs: number,
) {
  return new Promise<ObjectStorageTransferResult>((resolve, reject) => {
    let settled = false;
    const requestOptions: https.RequestOptions = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      method: input.method,
      path: `${url.pathname}${url.search}`,
      headers: input.headers,
      lookup: createPinnedLookup(address),
      agent: false,
    };
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(requestOptions, async (response) => {
      const headers = Object.fromEntries(
        Object.entries(response.headers).map(([name, value]) => [
          name.toLowerCase(),
          Array.isArray(value) ? value.join(',') : String(value ?? ''),
        ]),
      );
      const statusCode = response.statusCode ?? 502;
      if (statusCode < 200 || statusCode >= 300) {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          if (size >= 64 * 1024) return;
          const remaining = 64 * 1024 - size;
          chunks.push(chunk.subarray(0, remaining));
          size += Math.min(chunk.byteLength, remaining);
        });
        response.on('end', () =>
          finish({
            statusCode,
            headers,
            body: Buffer.concat(chunks),
          }),
        );
        return;
      }
      try {
        await pipeline(response, createWriteStream(destination));
        finish({
          statusCode,
          headers,
          body: Buffer.alloc(0),
        });
      } catch (error) {
        finishReject(
          error instanceof Error ? error : new Error('download failed'),
        );
      }
    });
    const timeout = setTimeout(() => {
      request.destroy(new Error('timeout'));
    }, timeoutMs);

    request.on('error', (error) => finishReject(error));
    request.end();

    function finish(result: ObjectStorageTransferResult) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    }

    function finishReject(error: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    }
  });
}
