import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import {
  MetricsMiddleware,
  resolveRequestRouteTemplate,
} from './metrics.middleware';
import { MetricsService } from './metrics.service';

class FakeResponse extends EventEmitter {
  statusCode = 200;
  writableEnded = false;
}

test('metrics middleware records the Express route template after routing', () => {
  const metrics = new MetricsService();
  const middleware = new MetricsMiddleware(metrics);
  const request = {
    method: 'GET',
    originalUrl: '/admin/v1/tenants/tenant-secret?token=secret',
    url: '/admin/v1/tenants/tenant-secret?token=secret',
    baseUrl: '',
    route: undefined as { path?: string } | undefined,
  };
  const response = new FakeResponse();

  middleware.use(request as never, response as never, () => {
    request.route = { path: '/admin/v1/tenants/:id' };
  });
  response.statusCode = 200;
  response.writableEnded = true;
  response.emit('finish');

  const output = metrics.renderPrometheus();
  assert.match(
    output,
    /openmole_http_requests_total\{method="GET",route="\/admin\/v1\/tenants\/:id",status_class="2xx"\} 1/,
  );
  assert.equal(output.includes('tenant-secret'), false);
  assert.equal(output.includes('token=secret'), false);
});

test('metrics middleware collapses unmatched paths and ignores the metrics scrape route', () => {
  const metrics = new MetricsService();
  const middleware = new MetricsMiddleware(metrics);
  const unmatchedRequest = {
    method: 'GET',
    originalUrl: '/not-a-route/secret-tenant?api_key=secret',
    url: '/not-a-route/secret-tenant?api_key=secret',
    baseUrl: '',
    route: undefined,
  };
  const unmatchedResponse = new FakeResponse();
  middleware.use(
    unmatchedRequest as never,
    unmatchedResponse as never,
    () => undefined,
  );
  unmatchedResponse.statusCode = 404;
  unmatchedResponse.writableEnded = true;
  unmatchedResponse.emit('finish');

  const scrapeRequest = {
    method: 'GET',
    originalUrl: '/metrics',
    url: '/metrics',
    baseUrl: '',
    route: { path: '/metrics' },
  };
  const scrapeResponse = new FakeResponse();
  let scrapeNextCalled = false;
  middleware.use(scrapeRequest as never, scrapeResponse as never, () => {
    scrapeNextCalled = true;
  });
  scrapeResponse.writableEnded = true;
  scrapeResponse.emit('finish');

  const output = metrics.renderPrometheus();
  assert.equal(scrapeNextCalled, true);
  assert.match(
    output,
    /openmole_http_requests_total\{method="GET",route="unmatched",status_class="4xx"\} 1/,
  );
  assert.equal(output.includes('secret-tenant'), false);
  assert.equal(output.includes('api_key=secret'), false);
  assert.equal(output.includes('route="/metrics"'), false);
});

test('metrics middleware records aborted responses with the other status class', () => {
  const metrics = new MetricsService();
  const middleware = new MetricsMiddleware(metrics);
  const request = {
    method: 'POST',
    originalUrl: '/admin/v1/users',
    url: '/admin/v1/users',
    baseUrl: '',
    route: undefined,
  };
  const response = new FakeResponse();
  middleware.use(request as never, response as never, () => {
    request.route = { path: '/admin/v1/users' } as never;
  });
  response.emit('close');

  assert.match(
    metrics.renderPrometheus(),
    /openmole_http_requests_total\{method="POST",route="\/admin\/v1\/users",status_class="other"\} 1/,
  );
});

test('route template resolution combines a mounted base URL without exposing raw paths', () => {
  assert.equal(
    resolveRequestRouteTemplate({
      baseUrl: '/admin/v1',
      route: { path: '/users/:id' },
    }),
    '/admin/v1/users/:id',
  );
  assert.equal(
    resolveRequestRouteTemplate({
      baseUrl: '',
      route: undefined,
    }),
    'unmatched',
  );
});
