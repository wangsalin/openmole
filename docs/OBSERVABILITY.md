# 可观测性：Prometheus 兼容指标

OpenMole 提供可选的 Prometheus text exposition 指标端点：

```text
GET /metrics
```

当前实现覆盖 API 进程的 HTTP 请求计数、请求耗时直方图和进程运行指标。它不等同于完整的 OpenTelemetry tracing，也不替代结构化访问日志、审计日志和依赖健康检查。

## 启用方式

`/metrics` 默认关闭。启用时推荐同时配置高强度随机令牌：

```text
METRICS_ENABLED=true
METRICS_TOKEN=<至少 32 字节的随机值>
METRICS_ALLOW_UNAUTHENTICATED=false
```

抓取请求可以使用以下任一方式携带令牌：

```text
Authorization: Bearer <METRICS_TOKEN>
X-Metrics-Token: <METRICS_TOKEN>
```

仅在指标端点处于受控内网、由明确可信的抓取器访问时，才考虑设置 `METRICS_ALLOW_UNAUTHENTICATED=true`。即使显式允许匿名访问，指标也不包含 Authorization、Cookie、请求体、查询字符串、租户 ID、用户 ID 或原始请求路径。

行为边界：

- `METRICS_ENABLED` 未开启时，`/metrics` 返回 404。
- 已开启但没有配置令牌且未显式允许匿名访问时，返回 503 `METRICS_NOT_CONFIGURED`。
- 令牌错误时返回 401，不记录或回显令牌。
- 维护模式不会拦截 `/metrics`，便于运维在维护窗口继续抓取指标。
- `/metrics` 自身不会计入 HTTP 请求指标，避免抓取动作持续改变输出。

## 指标

| 指标 | 类型 | 说明 |
| --- | --- | --- |
| `openmole_http_requests_total` | counter | 按 `method`、`route`、`status_class` 聚合的请求数 |
| `openmole_http_request_duration_seconds` | histogram | 请求耗时，单位秒 |
| `openmole_process_resident_memory_bytes` | gauge | 进程常驻内存 |
| `openmole_process_heap_used_bytes` | gauge | Node.js 已使用堆内存 |
| `openmole_process_heap_total_bytes` | gauge | Node.js 堆总量 |
| `openmole_process_cpu_user_seconds_total` | counter | 用户态 CPU 时间 |
| `openmole_process_cpu_system_seconds_total` | counter | 内核态 CPU 时间 |
| `openmole_process_start_time_seconds` | gauge | 进程启动时间 |
| `openmole_process_uptime_seconds` | gauge | 进程运行时长 |

标签约束：

- `method` 只允许 `GET`、`POST`、`PUT`、`PATCH`、`DELETE`、`OPTIONS`、`HEAD`，其他值统一为 `OTHER`。
- `route` 使用 Express/Nest 路由模板，例如 `/admin/v1/tenants/:id`。未匹配路由统一为 `unmatched`。
- `status_class` 使用 `1xx` 至 `5xx`，非标准状态或中断请求使用 `other`。
- 路由标签最大 512 个序列，超出后进入受限的 `OTHER / unmatched` 兜底序列，避免任意路径造成高基数内存增长。
- 原始 URL、查询字符串和动态 ID 不进入标签。

## Prometheus 抓取示例

```yaml
scrape_configs:
  - job_name: openmole-api
    metrics_path: /metrics
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/openmole-metrics-token
    static_configs:
      - targets: ['api:3000']
```

## 尚未覆盖

- OpenTelemetry traces、span 上下文传播和 OTLP 导出。
- 队列积压、Provider 延迟、支付回调、备份任务等业务指标的统一采集与告警规则。
- 多实例指标聚合与长期存储；生产环境应由 Prometheus 或其他指标平台完成。
- 基于指标的自动告警、SLO 和仪表盘模板。
