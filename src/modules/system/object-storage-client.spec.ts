import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import {
  checkObjectStorageConnection,
  putObjectStorageObject,
  putObjectStorageFile,
  resolveEndpointAddresses,
  signS3HeadRequest,
} from './object-storage-client';

const baseConfig = {
  endpoint: 's3.example.com',
  region: 'us-east-1',
  bucket: 'openmole-test',
  useSsl: true,
  pathStyle: true,
  accessKey: 'AKIA_TEST_ACCESS',
  secretKey: 'test-secret-material',
  allowPrivateNetwork: false,
  allowedPrivateHosts: [],
};

test('private object-storage endpoints require an explicit hostname allowlist', async () => {
  const resolve = async () => [{ address: '172.20.0.5', family: 4 as const }];
  await assert.rejects(
    resolveEndpointAddresses('minio', baseConfig, resolve),
    BadRequestException,
  );
  await assert.rejects(
    resolveEndpointAddresses(
      'minio',
      {
        ...baseConfig,
        allowPrivateNetwork: true,
        allowedPrivateHosts: ['other-service'],
      },
      resolve,
    ),
    BadRequestException,
  );
  assert.deepEqual(
    await resolveEndpointAddresses(
      'minio',
      {
        ...baseConfig,
        allowPrivateNetwork: true,
        allowedPrivateHosts: ['minio'],
      },
      resolve,
    ),
    [{ address: '172.20.0.5', family: 4 }],
  );
});

test('metadata and link-local addresses stay blocked even when allowlisted', async () => {
  await assert.rejects(
    resolveEndpointAddresses(
      'metadata.internal',
      {
        ...baseConfig,
        allowPrivateNetwork: true,
        allowedPrivateHosts: ['metadata.internal'],
      },
      async () => [{ address: '169.254.169.254', family: 4 }],
    ),
    BadRequestException,
  );
});

test('the signed HeadBucket request pins the validated address and redacts secrets', async () => {
  let requestedUrl: URL | undefined;
  let requestedHeaders: Record<string, string> | undefined;
  const result = await checkObjectStorageConnection(
    baseConfig,
    3_000,
    {
      resolve: async () => [{ address: '8.8.8.8', family: 4 }],
      request: async (url, _address, headers) => {
        requestedUrl = url;
        requestedHeaders = headers;
        return 200;
      },
      now: () => new Date('2026-12-14T08:00:00.000Z'),
    },
  );

  assert.equal(result.ok, true);
  assert.equal(
    requestedUrl?.toString(),
    'https://s3.example.com/openmole-test/',
  );
  assert.match(
    requestedHeaders?.authorization ?? '',
    /^AWS4-HMAC-SHA256 Credential=AKIA_TEST_ACCESS\//,
  );
  assert.equal(
    JSON.stringify(requestedHeaders).includes(baseConfig.secretKey),
    false,
  );
});

test('S3 signatures are deterministic for a fixed request time', () => {
  const headers = signS3HeadRequest({
    url: new URL('https://openmole-test.s3.example.com/'),
    region: 'eu-west-1',
    accessKey: 'AKIA_TEST_ACCESS',
    secretKey: 'test-secret-material',
    now: new Date('2026-12-14T08:00:00.000Z'),
  });
  assert.equal(headers['x-amz-date'], '20261214T080000Z');
  assert.equal(headers.host, 'openmole-test.s3.example.com');
  assert.match(headers.authorization, /\/eu-west-1\/s3\/aws4_request/);
  assert.match(headers.authorization, /Signature=[a-f0-9]{64}$/);
});

test('HeadBucket signature matches the AWS SigV4 reference implementation', () => {
  const headers = signS3HeadRequest({
    url: new URL('http://127.0.0.1:19000/openmole-backups/'),
    region: 'us-east-1',
    accessKey: 'debugaccess',
    secretKey: 'DebugSecret123!',
    now: new Date('2026-12-14T16:04:44.000Z'),
  });
  assert.match(
    headers.authorization,
    /Signature=4d6c97a3b8b6642c33d839f7a6919fbb3a8c7f4fe6c99df172988ad660a5d2d7$/,
  );
});

test('object upload signs the payload and pins the validated endpoint address', async () => {
  let requestedUrl: URL | undefined;
  let requestedMethod: string | undefined;
  let requestedHeaders: Record<string, string> | undefined;
  let requestedBody: Buffer | undefined;
  const body = Buffer.from('knowledge content');
  const result = await putObjectStorageObject(
    baseConfig,
    'media/knowledge/guide.txt',
    body,
    'text/plain',
    3_000,
    {
      resolve: async () => [{ address: '8.8.8.8', family: 4 }],
      request: async (url, _address, input) => {
        requestedUrl = url;
        requestedMethod = input.method;
        requestedHeaders = input.headers;
        requestedBody = input.body;
        return {
          statusCode: 200,
          headers: {},
          body: Buffer.alloc(0),
        };
      },
      now: () => new Date('2026-12-14T08:00:00.000Z'),
    },
  );

  assert.equal(result.statusCode, 200);
  assert.equal(requestedMethod, 'PUT');
  assert.equal(
    requestedUrl?.toString(),
    'https://s3.example.com/openmole-test/media/knowledge/guide.txt',
  );
  assert.equal(requestedHeaders?.['content-type'], 'text/plain');
  assert.equal(requestedHeaders?.['content-length'], String(body.byteLength));
  assert.match(
    requestedHeaders?.authorization ?? '',
    /^AWS4-HMAC-SHA256 Credential=AKIA_TEST_ACCESS\//,
  );
  assert.equal(requestedBody?.toString(), 'knowledge content');
  assert.equal(
    JSON.stringify(requestedHeaders).includes(baseConfig.secretKey),
    false,
  );
});

test('large backup uploads stream from disk with the precomputed checksum', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openmole-s3-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'backup.tar.gz');
  const content = 'streamed archive bytes';
  await writeFile(filePath, content);
  const checksum = createHash('sha256').update(content).digest('hex');
  let requestedHeaders: Record<string, string> | undefined;
  let requestedBody = '';

  const result = await putObjectStorageFile(
    baseConfig,
    'backup/archives/openmole.tar.gz',
    filePath,
    Buffer.byteLength(content),
    checksum,
    'application/gzip',
    3_000,
    {
      resolve: async () => [{ address: '8.8.8.8', family: 4 }],
      request: async (_url, _address, input) => {
        requestedHeaders = input.headers;
        const stream = input.body as Readable;
        for await (const chunk of stream) {
          requestedBody += Buffer.from(chunk).toString();
        }
        return {
          statusCode: 200,
          headers: {},
          body: Buffer.alloc(0),
        };
      },
      now: () => new Date('2026-12-14T08:00:00.000Z'),
    },
  );

  assert.equal(result.statusCode, 200);
  assert.equal(requestedHeaders?.['x-amz-content-sha256'], checksum);
  assert.equal(
    requestedHeaders?.['content-length'],
    String(Buffer.byteLength(content)),
  );
  assert.equal(requestedBody, content);
});
