import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import {
  fetchRemoteFile,
  createPinnedLookup,
  isPublicRemoteAddress,
  resolvePublicRemoteAddresses,
  ResolvedRemoteAddress,
} from './remote-file-fetch';

const publicAddress: ResolvedRemoteAddress = {
  address: '93.184.216.34',
  family: 4,
};

describe('remote knowledge file URL policy', () => {
  it('rejects non-global IPv4 and IPv6 ranges', () => {
    for (const address of [
      '0.1.2.3',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '168.63.129.16',
      '172.16.10.1',
      '192.168.1.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      '::ffff:127.0.0.1',
      '64:ff9b::a00:1',
      'fc00::1',
      'fe80::1',
      '2001:db8::1',
      'ff02::1',
    ]) {
      assert.equal(isPublicRemoteAddress(address), false, address);
    }

    assert.equal(isPublicRemoteAddress('93.184.216.34'), true);
    assert.equal(isPublicRemoteAddress('2001:4860:4860::8888'), true);
  });

  it('rejects the whole DNS answer set if any answer is restricted', async () => {
    await assert.rejects(
      resolvePublicRemoteAddresses('mixed.example', async () => [
        publicAddress,
        { address: '10.1.2.3', family: 4 },
      ]),
      isBadRequest,
    );

    await assert.rejects(
      resolvePublicRemoteAddresses('mismatched.example', async () => [
        { ...publicAddress, family: 6 },
      ]),
      isBadRequest,
    );
  });

  it('pins each outgoing request to a validated DNS result', async () => {
    let requestedAddress: ResolvedRemoteAddress | undefined;
    const response = await fetchRemoteFile(
      'https://files.example/document.txt',
      { timeoutMs: 100, maxBytes: 2048 },
      {
        resolve: async () => [publicAddress],
        request: async (_url, address) => {
          requestedAddress = address;
          return new Response('ok');
        },
      },
    );

    assert.equal(await response.text(), 'ok');
    assert.equal(requestedAddress, publicAddress);

    const lookup = createPinnedLookup(publicAddress);
    await new Promise<void>((resolve, reject) => {
      lookup('files.example', { all: true }, (error, addresses) => {
        if (error) {
          reject(error);
          return;
        }
        assert.deepEqual(addresses, [publicAddress]);
        resolve();
      });
    });
  });

  it('checks the target of every redirect before sending another request', async () => {
    const requestedHosts: string[] = [];
    let requestCount = 0;

    await assert.rejects(
      fetchRemoteFile(
        'https://files.example/document.txt',
        { timeoutMs: 100, maxBytes: 2048 },
        {
          resolve: async (hostname) => {
            if (hostname === 'private.example') {
              return [{ address: '169.254.169.254', family: 4 }];
            }
            return [publicAddress];
          },
          request: async (url) => {
            requestCount += 1;
            requestedHosts.push(url.hostname);
            return Response.redirect('https://private.example/latest', 302);
          },
        },
      ),
      isBadRequest,
    );

    assert.deepEqual(requestedHosts, ['files.example']);
    assert.equal(requestCount, 1);

    await assert.rejects(
      fetchRemoteFile(
        'https://files.example/document.txt',
        { timeoutMs: 100, maxBytes: 2048 },
        {
          resolve: async () => [publicAddress],
          request: async () => Response.redirect('https://[::1]/latest', 302),
        },
      ),
      isBadRequest,
    );

    await assert.rejects(
      fetchRemoteFile(
        'https://unresolvable.example/file',
        { timeoutMs: 100, maxBytes: 2048 },
        {
          resolve: async () => {
            throw new Error('DNS failure');
          },
        },
      ),
      isBadRequest,
    );
  });

  it('can reject redirects for requests that carry credentials', async () => {
    await assert.rejects(
      fetchRemoteFile(
        'https://files.example/embeddings',
        {
          timeoutMs: 100,
          maxBytes: 2048,
          init: {
            method: 'POST',
            redirect: 'error',
            body: '{}',
          },
        },
        {
          resolve: async () => [publicAddress],
          request: async () =>
            Response.redirect('https://other.example/embeddings', 307),
        },
      ),
      isBadRequest,
    );
  });

  it('rejects credentials and HTTPS downgrades while allowing public source ports', async () => {
    const dependencies = {
      resolve: async () => [publicAddress],
      request: async () => new Response('ok'),
    };

    for (const url of [
      'https://user:pass@files.example/document.txt',
      'ftp://files.example/document.txt',
    ]) {
      await assert.rejects(
        fetchRemoteFile(url, { timeoutMs: 100, maxBytes: 2048 }, dependencies),
        isBadRequest,
      );
    }

    const response = await fetchRemoteFile(
      'http://files.example:8080/document.txt',
      { timeoutMs: 100, maxBytes: 2048 },
      dependencies,
    );
    assert.equal(await response.text(), 'ok');

    await assert.rejects(
      fetchRemoteFile(
        'https://files.example/document.txt',
        { timeoutMs: 100, maxBytes: 2048 },
        {
          ...dependencies,
          request: async () =>
            Response.redirect('http://files.example/plain', 302),
        },
      ),
      isBadRequest,
    );
  });

  it('caps redirects and uses one time budget across DNS and HTTP requests', async () => {
    let requestCount = 0;
    await assert.rejects(
      fetchRemoteFile(
        'https://files.example/document.txt',
        { timeoutMs: 100, maxBytes: 2048 },
        {
          resolve: async () => [publicAddress],
          request: async (url) => {
            requestCount += 1;
            return Response.redirect(
              `https://${url.hostname}/redirect-${requestCount}`,
              302,
            );
          },
        },
      ),
      isBadRequest,
    );
    assert.equal(requestCount, 6);

    await assert.rejects(
      fetchRemoteFile(
        'https://files.example/document.txt',
        { timeoutMs: 1, maxBytes: 2048 },
        { resolve: async () => new Promise(() => undefined) },
      ),
      isBadRequest,
    );

    await assert.rejects(
      fetchRemoteFile(
        'https://unresolvable.example/file',
        { timeoutMs: 100, maxBytes: 2048 },
        {
          resolve: async () => {
            throw new Error('DNS failure');
          },
        },
      ),
      isBadRequest,
    );
  });
});

function isBadRequest(error: unknown) {
  return error instanceof BadRequestException;
}
