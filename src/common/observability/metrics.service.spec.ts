import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractMetricsTokens,
  isMetricsRequestAuthorized,
  MetricsService,
  normalizeHttpMethod,
  normalizeRouteTemplate,
  normalizeStatusClass,
} from './metrics.service';

test('metrics service renders Prometheus counters and duration histograms', () => {
  const metrics = new MetricsService();
  metrics.recordHttpRequest({
    method: 'GET',
    route: '/health',
    statusCode: 204,
    durationSeconds: 0.012,
  });
  metrics.recordHttpRequest({
    method: 'GET',
    route: '/health',
    statusCode: 500,
    durationSeconds: 0.2,
  });

  const output = metrics.renderPrometheus();
  assert.match(
    output,
    /openmole_http_requests_total\{method="GET",route="\/health",status_class="2xx"\} 1/,
  );
  assert.match(
    output,
    /openmole_http_requests_total\{method="GET",route="\/health",status_class="5xx"\} 1/,
  );
  assert.match(
    output,
    /openmole_http_request_duration_seconds_bucket\{method="GET",route="\/health",status_class="2xx",le="0\.025"\} 1/,
  );
  assert.match(
    output,
    /openmole_http_request_duration_seconds_bucket\{method="GET",route="\/health",status_class="2xx",le="\+Inf"\} 1/,
  );
  assert.match(
    output,
    /openmole_http_request_duration_seconds_count\{method="GET",route="\/health",status_class="2xx"\} 1/,
  );
  assert.match(
    output,
    /# TYPE openmole_http_request_duration_seconds histogram/,
  );
  assert.match(output, /openmole_process_resident_memory_bytes \d+/);
  assert.match(output, /openmole_process_uptime_seconds /);
  assert.ok(output.endsWith('\n'));
});

test('metrics labels normalize methods and reject raw paths or query strings', () => {
  assert.equal(normalizeHttpMethod('trace'), 'OTHER');
  assert.equal(normalizeHttpMethod('post'), 'POST');
  assert.equal(
    normalizeRouteTemplate('/admin/v1/tenants/secret-tenant?token=secret'),
    'unmatched',
  );
  assert.equal(
    normalizeRouteTemplate('/admin/v1/tenants/:id'),
    '/admin/v1/tenants/:id',
  );
  assert.equal(normalizeStatusClass(0), 'other');
  assert.equal(normalizeStatusClass(429), '4xx');

  const metrics = new MetricsService();
  metrics.recordHttpRequest({
    method: 'TRACE',
    route: '/admin/v1/tenants/secret-tenant?token=secret',
    statusCode: 404,
    durationSeconds: 0.01,
  });
  const output = metrics.renderPrometheus();
  assert.match(
    output,
    /openmole_http_requests_total\{method="OTHER",route="unmatched",status_class="4xx"\} 1/,
  );
  assert.equal(output.includes('secret-tenant'), false);
  assert.equal(output.includes('token=secret'), false);
});

test('metrics series cardinality is bounded with a safe fallback series', () => {
  const metrics = new MetricsService();
  for (let index = 0; index < 600; index += 1) {
    metrics.recordHttpRequest({
      method: 'GET',
      route: `/route-${index}`,
      statusCode: 200,
      durationSeconds: 0.001,
    });
  }

  const output = metrics.renderPrometheus();
  const requestSeries = output
    .split('\n')
    .filter((line) => line.startsWith('openmole_http_requests_total{'));
  assert.ok(requestSeries.length <= 512);
  assert.ok(
    requestSeries.some((line) =>
      line.includes('method="OTHER",route="unmatched",status_class="2xx"'),
    ),
  );
});

test('metrics token extraction and authorization are constant-time and scoped to headers', () => {
  assert.deepEqual(
    extractMetricsTokens({
      authorization: 'Bearer token-a',
      'x-metrics-token': 'token-b',
    }),
    ['token-a', 'token-b'],
  );
  assert.equal(
    isMetricsRequestAuthorized(
      { authorization: 'bearer expected-token' },
      'expected-token',
    ),
    true,
  );
  assert.equal(
    isMetricsRequestAuthorized(
      { 'x-metrics-token': 'expected-token' },
      'expected-token',
    ),
    true,
  );
  assert.equal(
    isMetricsRequestAuthorized(
      { authorization: 'Bearer wrong-token' },
      'expected-token',
    ),
    false,
  );
  assert.equal(isMetricsRequestAuthorized({}, ''), false);
});
