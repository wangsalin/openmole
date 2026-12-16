import { Injectable } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';

export const HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'HEAD',
] as const;

export const HTTP_DURATION_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
] as const;

const MAX_METRIC_SERIES = 512;
const SAFE_ROUTE_TEMPLATE = /^\/[A-Za-z0-9._~:@/*-]*$/;
const SAFE_METHODS = new Set<string>(HTTP_METHODS);

export interface HttpRequestMetricInput {
  method: string;
  route?: string | null;
  statusCode: number;
  durationSeconds: number;
}

interface RequestCounter {
  method: string;
  route: string;
  statusClass: string;
  value: number;
}

interface DurationHistogram {
  method: string;
  route: string;
  statusClass: string;
  buckets: number[];
  count: number;
  sum: number;
}

export type MetricsHeaders = Record<
  string,
  string | string[] | undefined
>;

export function normalizeHttpMethod(method: string | undefined): string {
  const normalized = (method ?? '').trim().toUpperCase();
  return SAFE_METHODS.has(normalized) ? normalized : 'OTHER';
}

export function normalizeRouteTemplate(
  route: string | null | undefined,
): string {
  if (route === null || route === undefined) return 'unmatched';
  const normalized = route.trim();
  if (normalized === 'unmatched') return 'unmatched';
  if (
    !normalized ||
    normalized.length > 240 ||
    normalized.includes('?') ||
    normalized.includes('#') ||
    normalized.includes('//') ||
    !SAFE_ROUTE_TEMPLATE.test(normalized)
  ) {
    return 'unmatched';
  }
  return normalized;
}

export function normalizeStatusClass(statusCode: number): string {
  if (
    Number.isFinite(statusCode) &&
    statusCode >= 100 &&
    statusCode < 600
  ) {
    return `${Math.floor(statusCode / 100)}xx`;
  }
  return 'other';
}

export function extractMetricsTokens(headers: MetricsHeaders): string[] {
  const tokens: string[] = [];
  const authorization = headers.authorization;
  if (typeof authorization === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]) tokens.push(match[1].trim());
  }
  const explicitToken = headers['x-metrics-token'];
  if (typeof explicitToken === 'string') {
    const normalized = explicitToken.trim();
    if (normalized) tokens.push(normalized);
  } else if (Array.isArray(explicitToken)) {
    for (const value of explicitToken) {
      const normalized = value.trim();
      if (normalized) tokens.push(normalized);
    }
  }
  return tokens;
}

function constantTimeTokenEquals(provided: string, expected: string): boolean {
  const providedDigest = createHash('sha256').update(provided).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function isMetricsRequestAuthorized(
  headers: MetricsHeaders,
  expectedToken: string,
): boolean {
  const normalizedExpected = expectedToken.trim();
  if (!normalizedExpected) return false;
  return extractMetricsTokens(headers).some((token) =>
    constantTimeTokenEquals(token, normalizedExpected),
  );
}

function escapeLabelValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"');
}

function formatLabels(labels: Array<[string, string]>): string {
  return `{${labels
    .map(([key, value]) => `${key}="${escapeLabelValue(value)}"`)
    .join(',')}}`;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Number.isInteger(value)) return String(value);
  return value
    .toFixed(9)
    .replace(/0+$/, '')
    .replace(/\.$/, '');
}

function compareSeries(
  left: { method: string; route: string; statusClass: string },
  right: { method: string; route: string; statusClass: string },
): number {
  return (
    left.route.localeCompare(right.route) ||
    left.method.localeCompare(right.method) ||
    left.statusClass.localeCompare(right.statusClass)
  );
}

@Injectable()
export class MetricsService {
  private readonly requestCounters = new Map<string, RequestCounter>();
  private readonly durationHistograms = new Map<string, DurationHistogram>();

  recordHttpRequest(input: HttpRequestMetricInput): void {
    const method = normalizeHttpMethod(input.method);
    const route = normalizeRouteTemplate(input.route);
    const statusClass = normalizeStatusClass(input.statusCode);
    const duration =
      Number.isFinite(input.durationSeconds) && input.durationSeconds >= 0
        ? input.durationSeconds
        : 0;

    const counter = this.resolveCounter(method, route, statusClass);
    counter.value += 1;

    const histogram = this.resolveHistogram(method, route, statusClass);
    histogram.count += 1;
    histogram.sum += duration;
    const bucketIndex = HTTP_DURATION_BUCKETS.findIndex(
      (bound) => duration <= bound,
    );
    if (bucketIndex >= 0) {
      histogram.buckets[bucketIndex] += 1;
    }
  }

  renderPrometheus(): string {
    const lines: string[] = [];
    const counters = [...this.requestCounters.values()].sort(compareSeries);
    const histograms = [...this.durationHistograms.values()].sort(
      compareSeries,
    );

    lines.push(
      '# HELP openmole_http_requests_total Total HTTP requests observed by the API process.',
    );
    lines.push('# TYPE openmole_http_requests_total counter');
    for (const counter of counters) {
      lines.push(
        `openmole_http_requests_total${formatLabels([
          ['method', counter.method],
          ['route', counter.route],
          ['status_class', counter.statusClass],
        ])} ${formatNumber(counter.value)}`,
      );
    }

    lines.push(
      '# HELP openmole_http_request_duration_seconds HTTP request duration in seconds.',
    );
    lines.push('# TYPE openmole_http_request_duration_seconds histogram');
    for (const histogram of histograms) {
      let cumulative = 0;
      for (let index = 0; index < HTTP_DURATION_BUCKETS.length; index += 1) {
        cumulative += histogram.buckets[index] ?? 0;
        lines.push(
          `openmole_http_request_duration_seconds_bucket${formatLabels([
            ['method', histogram.method],
            ['route', histogram.route],
            ['status_class', histogram.statusClass],
            ['le', String(HTTP_DURATION_BUCKETS[index])],
          ])} ${formatNumber(cumulative)}`,
        );
      }
      lines.push(
        `openmole_http_request_duration_seconds_bucket${formatLabels([
          ['method', histogram.method],
          ['route', histogram.route],
          ['status_class', histogram.statusClass],
          ['le', '+Inf'],
        ])} ${formatNumber(histogram.count)}`,
      );
      lines.push(
        `openmole_http_request_duration_seconds_sum${formatLabels([
          ['method', histogram.method],
          ['route', histogram.route],
          ['status_class', histogram.statusClass],
        ])} ${formatNumber(histogram.sum)}`,
      );
      lines.push(
        `openmole_http_request_duration_seconds_count${formatLabels([
          ['method', histogram.method],
          ['route', histogram.route],
          ['status_class', histogram.statusClass],
        ])} ${formatNumber(histogram.count)}`,
      );
    }

    this.appendProcessMetrics(lines);
    return `${lines.join('\n')}\n`;
  }

  private resolveCounter(
    method: string,
    route: string,
    statusClass: string,
  ): RequestCounter {
    const key = this.seriesKey(method, route, statusClass);
    const existing = this.requestCounters.get(key);
    if (existing) return existing;
    if (this.requestCounters.size >= MAX_METRIC_SERIES - 1) {
      const fallbackKey = this.seriesKey('OTHER', 'unmatched', statusClass);
      const fallback = this.requestCounters.get(fallbackKey);
      if (fallback) return fallback;
      const created: RequestCounter = {
        method: 'OTHER',
        route: 'unmatched',
        statusClass,
        value: 0,
      };
      this.requestCounters.set(fallbackKey, created);
      return created;
    }
    const created: RequestCounter = {
      method,
      route,
      statusClass,
      value: 0,
    };
    this.requestCounters.set(key, created);
    return created;
  }

  private resolveHistogram(
    method: string,
    route: string,
    statusClass: string,
  ): DurationHistogram {
    const key = this.seriesKey(method, route, statusClass);
    const existing = this.durationHistograms.get(key);
    if (existing) return existing;
    if (this.durationHistograms.size >= MAX_METRIC_SERIES - 1) {
      const fallbackKey = this.seriesKey('OTHER', 'unmatched', statusClass);
      const fallback = this.durationHistograms.get(fallbackKey);
      if (fallback) return fallback;
      const created = this.emptyHistogram('OTHER', 'unmatched', statusClass);
      this.durationHistograms.set(fallbackKey, created);
      return created;
    }
    const created = this.emptyHistogram(method, route, statusClass);
    this.durationHistograms.set(key, created);
    return created;
  }

  private emptyHistogram(
    method: string,
    route: string,
    statusClass: string,
  ): DurationHistogram {
    return {
      method,
      route,
      statusClass,
      buckets: HTTP_DURATION_BUCKETS.map(() => 0),
      count: 0,
      sum: 0,
    };
  }

  private seriesKey(
    method: string,
    route: string,
    statusClass: string,
  ): string {
    return `${method}\u0000${route}\u0000${statusClass}`;
  }

  private appendProcessMetrics(lines: string[]): void {
    const memory = process.memoryUsage();
    const cpu = process.cpuUsage();
    const uptimeSeconds = Math.max(0, process.uptime());
    const startTimeSeconds = Math.max(
      0,
      Math.floor(Date.now() / 1000 - uptimeSeconds),
    );

    lines.push(
      '# HELP openmole_process_resident_memory_bytes Resident memory size in bytes.',
    );
    lines.push('# TYPE openmole_process_resident_memory_bytes gauge');
    lines.push(
      `openmole_process_resident_memory_bytes ${formatNumber(memory.rss)}`,
    );

    lines.push(
      '# HELP openmole_process_heap_used_bytes Heap memory used in bytes.',
    );
    lines.push('# TYPE openmole_process_heap_used_bytes gauge');
    lines.push(
      `openmole_process_heap_used_bytes ${formatNumber(memory.heapUsed)}`,
    );

    lines.push(
      '# HELP openmole_process_heap_total_bytes Total heap memory in bytes.',
    );
    lines.push('# TYPE openmole_process_heap_total_bytes gauge');
    lines.push(
      `openmole_process_heap_total_bytes ${formatNumber(memory.heapTotal)}`,
    );

    lines.push(
      '# HELP openmole_process_cpu_user_seconds_total Total user CPU time in seconds.',
    );
    lines.push('# TYPE openmole_process_cpu_user_seconds_total counter');
    lines.push(
      `openmole_process_cpu_user_seconds_total ${formatNumber(
        cpu.user / 1_000_000,
      )}`,
    );

    lines.push(
      '# HELP openmole_process_cpu_system_seconds_total Total system CPU time in seconds.',
    );
    lines.push('# TYPE openmole_process_cpu_system_seconds_total counter');
    lines.push(
      `openmole_process_cpu_system_seconds_total ${formatNumber(
        cpu.system / 1_000_000,
      )}`,
    );

    lines.push(
      '# HELP openmole_process_start_time_seconds Process start time in Unix seconds.',
    );
    lines.push('# TYPE openmole_process_start_time_seconds gauge');
    lines.push(
      `openmole_process_start_time_seconds ${formatNumber(startTimeSeconds)}`,
    );

    lines.push(
      '# HELP openmole_process_uptime_seconds Process uptime in seconds.',
    );
    lines.push('# TYPE openmole_process_uptime_seconds gauge');
    lines.push(
      `openmole_process_uptime_seconds ${formatNumber(uptimeSeconds)}`,
    );
  }
}
