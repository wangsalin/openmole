import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';

function controllerWith(values: Record<string, string>) {
  const metrics = new MetricsService();
  metrics.recordHttpRequest({
    method: 'GET',
    route: '/health',
    statusCode: 200,
    durationSeconds: 0.01,
  });
  const controller = new MetricsController(metrics, {
    get: (key: string) => values[key],
  } as never);
  return { controller, metrics };
}

function responseHarness() {
  const state = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: '',
  };
  const response = {
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    send(body: string) {
      state.body = body;
      return this;
    },
  };
  return { response, state };
}

test('metrics endpoint is hidden when disabled by default', () => {
  const { controller } = controllerWith({});
  const { response } = responseHarness();
  assert.throws(
    () => controller.scrape({ headers: {} } as never, response as never),
    NotFoundException,
  );
});

test('metrics endpoint fails closed without a token unless explicitly allowed', () => {
  const { controller } = controllerWith({ METRICS_ENABLED: 'true' });
  const { response } = responseHarness();
  assert.throws(
    () => controller.scrape({ headers: {} } as never, response as never),
    ServiceUnavailableException,
  );
});

test('metrics endpoint rejects an invalid token and accepts bearer or explicit header tokens', () => {
  const { controller } = controllerWith({
    METRICS_ENABLED: 'true',
    METRICS_TOKEN: 'metrics-secret-token',
  });
  const invalidResponse = responseHarness();
  assert.throws(
    () =>
      controller.scrape(
        { headers: { authorization: 'Bearer wrong' } } as never,
        invalidResponse.response as never,
      ),
    UnauthorizedException,
  );

  const bearerResponse = responseHarness();
  controller.scrape(
    {
      headers: { authorization: 'Bearer metrics-secret-token' },
    } as never,
    bearerResponse.response as never,
  );
  assert.equal(bearerResponse.state.statusCode, 200);
  assert.match(
    bearerResponse.state.headers['content-type'],
    /text\/plain; version=0\.0\.4/,
  );
  assert.match(bearerResponse.state.body, /openmole_http_requests_total/);
  assert.equal(bearerResponse.state.body.includes('metrics-secret-token'), false);

  const explicitResponse = responseHarness();
  controller.scrape(
    {
      headers: { 'x-metrics-token': 'metrics-secret-token' },
    } as never,
    explicitResponse.response as never,
  );
  assert.equal(explicitResponse.state.statusCode, 200);
});

test('metrics endpoint can be explicitly enabled without a token for an internal scraper', () => {
  const { controller } = controllerWith({
    METRICS_ENABLED: 'true',
    METRICS_ALLOW_UNAUTHENTICATED: 'true',
  });
  const { response, state } = responseHarness();
  controller.scrape({ headers: {} } as never, response as never);
  assert.equal(state.statusCode, 200);
  assert.match(state.body, /openmole_http_requests_total/);
});
