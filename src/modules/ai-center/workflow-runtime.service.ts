import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AiModel,
  AiProvider,
  Prisma,
  Workflow,
  WorkflowTestRun,
  WorkflowVersion,
} from '@prisma/client';
import { createHash } from 'crypto';
import { TenantContext } from '../../common/types/authenticated-request';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsageService } from '../usage/usage.service';
import {
  AiProviderAdapter,
  AiProviderRequestError,
  AiProviderResult,
} from './ai-provider.adapter';
import { buildAiRouteModelCandidates } from './ai-route-models';
import { OpenAiRequestDto } from './dto/open-ai.dto';
import {
  WorkflowGraph,
  WorkflowNode,
  WorkflowValidationResult,
} from './workflow-graph';

const DEFAULT_WORKFLOW_FEATURE_KEY = 'ai_text_generate';
const DEFAULT_NODE_TIMEOUT_MS = 30_000;
const MAX_NODE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 1;
const MAX_MAX_ATTEMPTS = 3;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

interface TargetTenant {
  id: string;
  appId: string;
  status: string;
  deletedAt: Date | null;
}

interface ProviderCallRecord {
  nodeId: string;
  routeKey: string | null;
  promptKey: string | null;
  providerKey: string | null;
  modelKey: string | null;
  attempt: number;
  status: 'succeeded' | 'failed';
  errorCode?: string;
  retryable?: boolean;
  httpStatus?: number | null;
  requestTokens?: number;
  responseTokens?: number;
  totalTokens?: number;
  costAmount?: number;
  latencyMs: number;
}

interface SafeNodeResult {
  nodeId: string;
  type: string;
  title: string;
  status: 'succeeded' | 'skipped' | 'failed';
  output?: unknown;
  latencyMs: number;
  errorCode?: string;
  skippedReason?: string;
}

interface NodeState {
  node: WorkflowNode;
  result: SafeNodeResult;
  internalOutput: unknown;
}

interface ExecutionAccumulator {
  nodeResults: SafeNodeResult[];
  providerCalls: ProviderCallRecord[];
  totalCostAmount: number;
}

interface NodeExecutionOutput {
  safeOutput: unknown;
  internalOutput: unknown;
}

export interface WorkflowRuntimeInput {
  workflow: Workflow;
  version: WorkflowVersion;
  graph: WorkflowGraph;
  validation: WorkflowValidationResult;
  input: Record<string, unknown>;
  tenantContext?: TenantContext;
  idempotencyKey?: string;
  tenantId?: string;
  featureKey?: string;
  maxAttempts?: number;
  timeoutMs?: number;
  runId?: string;
}

export interface WorkflowNodeTestUpstreamItem {
  source: string;
  branch: string | null;
  output: unknown;
}

export interface WorkflowNodeTestRuntimeInput {
  workflow: Workflow;
  version: WorkflowVersion;
  graph: WorkflowGraph;
  node: WorkflowNode;
  input: Record<string, unknown>;
  upstream: WorkflowNodeTestUpstreamItem[];
  tenantContext?: TenantContext;
  idempotencyKey?: string;
  tenantId?: string;
  featureKey?: string;
  maxAttempts?: number;
  timeoutMs?: number;
}

export interface WorkflowNodeTestRuntimeResult {
  ok: boolean;
  mode: 'live';
  status: 'succeeded' | 'failed' | 'rejected';
  nodeKey: string;
  nodeId: string;
  nodeType: string;
  title: string;
  output?: unknown;
  latencyMs: number;
  providerCalls: ProviderCallRecord[];
  totalCostAmount: number;
  operationId?: string;
  usageLedgerId?: string;
  errorCode?: string;
  message?: string;
  retryable?: boolean;
  outputOmitted?: boolean;
}

class WorkflowRuntimeError extends Error {
  constructor(
    readonly classification: string,
    readonly retryable: boolean,
    readonly httpStatus: number | null = null,
  ) {
    super(classification);
  }
}

class WorkflowExecutionError extends Error {
  constructor(
    readonly runtimeError: WorkflowRuntimeError,
    readonly execution: ExecutionAccumulator,
  ) {
    super(runtimeError.classification);
  }
}

@Injectable()
export class WorkflowRuntimeService {
  private readonly logger = new Logger(WorkflowRuntimeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapter: AiProviderAdapter,
    private readonly knowledge: KnowledgeService,
    private readonly usage: UsageService,
  ) {}

  async execute(input: WorkflowRuntimeInput) {
    const target = await this.resolveTargetTenant(input);
    const idempotencyKey = this.requireIdempotencyKey(input.idempotencyKey);
    const featureKey = this.resolveFeatureKey(input.featureKey);
    const timeoutMs = this.resolveTimeoutMs(input.timeoutMs);
    const enabledNodeCount = input.graph.nodes.filter(
      (node) => node.enabled !== false,
    ).length;
    const maximumRunMs = Math.max(1, enabledNodeCount) * timeoutMs;
    if (maximumRunMs > 55 * 60 * 1000) {
      throw new BadRequestException({
        code: 'WORKFLOW_TIMEOUT_BUDGET_EXCEEDED',
        message:
          'The graph and per-node timeout exceed the maximum live execution budget',
      });
    }
    const operationTtlSeconds = Math.min(
      60 * 60,
      Math.max(15 * 60, Math.ceil(maximumRunMs / 1000) + 120),
    );
    const existingRun = input.runId
      ? await this.loadExistingRun(input, target)
      : null;
    if (
      existingRun &&
      this.isTerminalRunStatus(existingRun.status)
    ) {
      return this.existingRunResponse(existingRun, input);
    }
    if (existingRun?.cancelRequestedAt) {
      return this.persistCancelledBeforeStart(
        existingRun,
        input,
        target,
      );
    }
    const requestHash = this.hashRequest(input, target, featureKey);
    const operation = await this.usage.beginOperation({
      appId: input.workflow.appId,
      tenantId: target.id,
      idempotencyKey,
      requestHash,
      featureKey,
      metric: 'count',
      quantity: 1,
      createdBy: input.tenantContext?.userId,
      ttlSeconds: operationTtlSeconds,
    });

    if (operation.replay) {
      if (
        input.runId &&
        operation.response &&
        this.isRecord(operation.response)
      ) {
        await this.syncReplayedRun(
          input.runId,
          operation.response,
        ).catch(() => undefined);
      }
      return operation.response;
    }

    const operationId = operation.operation.operationId;
    const entitlement = operation.operation.entitlement;
    if (!entitlement.allowed) {
      const response = await this.persistRejectedRun(
        input,
        target,
        operationId,
        entitlement.reason,
        existingRun?.id,
      );
      await this.writeAudit(input, target, response, 'rejected');
      return response;
    }

    const startedAt = Date.now();
    let run: { id: string };
    if (existingRun) {
      const startedAtDate = new Date(startedAt);
      const claimed = await this.prisma.workflowTestRun.updateMany({
        where: {
          id: existingRun.id,
          status: { in: ['queued', 'running'] },
          cancelRequestedAt: null,
        },
        data: {
          status: 'running',
          operationId,
          startedAt: existingRun.startedAt ?? startedAtDate,
          heartbeatAt: startedAtDate,
          errorCode: null,
          errorMessage: null,
        },
      });
      if (claimed.count !== 1) {
        const current = await this.prisma.workflowTestRun.findUnique({
          where: { id: existingRun.id },
        });
        const code =
          current?.status === 'timed_out'
            ? 'WORKFLOW_RUN_TIMED_OUT'
            : 'WORKFLOW_CANCELLED';
        const response = this.buildStoppedResponse(
          input,
          target,
          existingRun.id,
          operationId,
          code,
          current,
        );
        await this.usage
          .failOperation(operationId, code, response)
          .catch(() => undefined);
        if (
          current &&
          current.status === 'running' &&
          current.cancelRequestedAt
        ) {
          await this.prisma.workflowTestRun
            .updateMany({
              where: { id: existingRun.id, status: 'running' },
              data: {
                status: 'cancelled',
                completedAt: new Date(),
                heartbeatAt: new Date(),
                errorCode: 'WORKFLOW_CANCELLED',
                errorMessage: 'Cancelled before workflow execution',
                output: response as never,
              },
            })
            .catch(() => undefined);
        }
        if (current && this.isRecord(current.output)) {
          return current.output;
        }
        return response;
      }
      run = { id: existingRun.id };
    } else {
      try {
        run = await this.prisma.workflowTestRun.create({
          data: {
            workflowId: input.workflow.id,
            workflowVersionId: input.version.id,
            appId: input.workflow.appId,
            tenantId: target.id,
            mode: 'live',
            input: input.input as never,
            output: {
              mode: 'live',
              operationId,
              status: 'running',
              version: input.version.version,
              nodeResults: [],
              providerCalls: [],
              totalCostAmount: 0,
            } as never,
            status: 'running',
            progress: 0,
            operationId,
            queuedAt: new Date(startedAt),
            startedAt: new Date(startedAt),
            heartbeatAt: new Date(startedAt),
            createdBy: input.tenantContext?.userId ?? null,
          },
        });
      } catch {
        await this.usage
          .failOperation(operationId, 'WORKFLOW_RUN_CREATE_FAILED', {
            status: 'failed',
            errorCode: 'WORKFLOW_RUN_CREATE_FAILED',
          })
          .catch(() => undefined);
        throw new ServiceUnavailableException(
          'Workflow run could not be created',
        );
      }
    }

    const targetContext = this.targetContext(input.tenantContext, target);
    let execution: ExecutionAccumulator;
    try {
      execution = await this.executeGraph({
        workflow: input.workflow,
        version: input.version,
        graph: input.graph,
        order: input.validation.topologicalOrder,
        input: input.input,
        target,
        targetContext,
        runId: run.id,
        totalNodes: enabledNodeCount,
        maxAttempts: this.resolveMaxAttempts(input.maxAttempts),
        timeoutMs,
      });
    } catch (error) {
      const failure = this.toExecutionError(error);
      return this.persistFailedRun({
        input,
        target,
        operationId,
        runId: run.id,
        startedAt,
        failure,
      });
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    try {
      return await this.persistSucceededRun({
        input,
        target,
        operationId,
        runId: run.id,
        featureKey,
        execution,
        latencyMs,
        entitlement,
      });
    } catch (error) {
      const failure = new WorkflowExecutionError(
        this.normalizeRuntimeError(error, 'WORKFLOW_ACCOUNTING_FAILED'),
        execution,
      );
      return this.persistFailedRun({
        input,
        target,
        operationId,
        runId: run.id,
        startedAt,
        failure,
      });
    }
  }

  async testNode(
    input: WorkflowNodeTestRuntimeInput,
  ): Promise<WorkflowNodeTestRuntimeResult> {
    const target = await this.resolveTargetTenant(input);
    const idempotencyKey = this.requireIdempotencyKey(
      input.idempotencyKey,
    );
    const featureKey = this.resolveFeatureKey(input.featureKey);
    const timeoutMs = this.resolveNodeTimeoutMs(
      input.node,
      this.resolveTimeoutMs(input.timeoutMs),
    );
    const maxAttempts = this.resolveMaxAttempts(input.maxAttempts);
    const operationTtlSeconds = Math.min(
      60 * 60,
      Math.max(
        15 * 60,
        Math.ceil((timeoutMs * maxAttempts) / 1000) + 120,
      ),
    );
    const requestHash = this.hashNodeTestRequest(
      input,
      target,
      featureKey,
      timeoutMs,
      maxAttempts,
    );
    const operation = await this.usage.beginOperation({
      appId: input.workflow.appId,
      tenantId: target.id,
      idempotencyKey,
      requestHash,
      featureKey,
      metric: 'count',
      quantity: 1,
      createdBy: input.tenantContext?.userId,
      ttlSeconds: operationTtlSeconds,
    });

    if (operation.replay) {
      const previous = this.isRecord(operation.response)
        ? operation.response
        : {};
      return {
        ok: previous.ok === true,
        mode: 'live',
        status:
          previous.status === 'succeeded' ||
          previous.status === 'rejected'
            ? previous.status
            : 'failed',
        nodeKey: input.node.id,
        nodeId: input.node.id,
        nodeType: input.node.type,
        title: input.node.title,
        latencyMs:
          typeof previous.latencyMs === 'number'
            ? previous.latencyMs
            : 0,
        providerCalls: Array.isArray(previous.providerCalls)
          ? (previous.providerCalls as ProviderCallRecord[])
          : [],
        totalCostAmount:
          typeof previous.totalCostAmount === 'number'
            ? previous.totalCostAmount
            : 0,
        operationId: operation.operationId,
        outputOmitted: true,
        ...(typeof previous.usageLedgerId === 'string'
          ? { usageLedgerId: previous.usageLedgerId }
          : {}),
        ...(typeof previous.errorCode === 'string'
          ? { errorCode: previous.errorCode }
          : typeof operation.errorCode === 'string'
            ? { errorCode: operation.errorCode }
            : {}),
        ...(typeof previous.message === 'string'
          ? { message: previous.message }
          : {}),
        ...(typeof previous.retryable === 'boolean'
          ? { retryable: previous.retryable }
          : {}),
      };
    }

    const operationId = operation.operation.operationId;
    const entitlement = operation.operation.entitlement;
    const base = {
      mode: 'live' as const,
      nodeKey: input.node.id,
      nodeId: input.node.id,
      nodeType: input.node.type,
      title: input.node.title,
      operationId,
    };

    if (!entitlement.allowed) {
      const response: WorkflowNodeTestRuntimeResult = {
        ...base,
        ok: false,
        status: 'rejected',
        latencyMs: 0,
        providerCalls: [],
        totalCostAmount: 0,
        errorCode: entitlement.reason,
        message: `Live 配额或点数不足：${entitlement.reason}`,
      };
      return this.persistNodeTestRejected(
        input,
        target,
        operationId,
        response,
      );
    }

    const targetContext = this.targetContext(
      input.tenantContext,
      target,
    );
    const accumulator: ExecutionAccumulator = {
      nodeResults: [],
      providerCalls: [],
      totalCostAmount: 0,
    };
    const startedAt = Date.now();
    try {
      const execution = await this.withTimeout(
        this.executeNode({
          node: input.node,
          upstream: input.upstream,
          runtimeInput: input.input,
          workflow: input.workflow,
          target,
          targetContext,
          maxAttempts,
          timeoutMs,
          accumulator,
        }),
        timeoutMs,
      );
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const response: WorkflowNodeTestRuntimeResult = {
        ...base,
        ok: true,
        status: 'succeeded',
        output: execution.safeOutput,
        latencyMs,
        providerCalls: accumulator.providerCalls,
        totalCostAmount: accumulator.totalCostAmount,
      };
      return this.persistNodeTestSucceeded({
        input,
        target,
        operationId,
        featureKey,
        entitlement,
        response,
      });
    } catch (error) {
      const runtimeError = this.normalizeNodeTestError(error);
      const response: WorkflowNodeTestRuntimeResult = {
        ...base,
        ok: false,
        status: 'failed',
        latencyMs: Math.max(1, Date.now() - startedAt),
        providerCalls: accumulator.providerCalls,
        totalCostAmount: accumulator.totalCostAmount,
        errorCode: runtimeError.classification,
        message: this.nodeTestErrorMessage(
          runtimeError.classification,
        ),
        retryable: runtimeError.retryable,
      };
      return this.persistNodeTestFailed({
        input,
        target,
        operationId,
        response,
        runtimeError,
      });
    }
  }

  private async executeGraph(input: {
    workflow: Workflow;
    version: WorkflowVersion;
    graph: WorkflowGraph;
    order: string[];
    input: Record<string, unknown>;
    target: TargetTenant;
    targetContext: TenantContext;
    runId: string;
    totalNodes: number;
    maxAttempts: number;
    timeoutMs: number;
  }): Promise<ExecutionAccumulator> {
    const nodes = new Map(input.graph.nodes.map((node) => [node.id, node]));
    const incoming = new Map<string, WorkflowGraph['edges']>();
    for (const edge of input.graph.edges) {
      const edges = incoming.get(edge.target) ?? [];
      edges.push(edge);
      incoming.set(edge.target, edges);
    }
    const states = new Map<string, NodeState>();
    const accumulator: ExecutionAccumulator = {
      nodeResults: [],
      providerCalls: [],
      totalCostAmount: 0,
    };

    for (const nodeId of input.order) {
      const stopError = await this.runStopError(input.runId);
      if (stopError) {
        throw new WorkflowExecutionError(stopError, accumulator);
      }
      const node = nodes.get(nodeId);
      if (!node || node.enabled === false) continue;
      const startedAt = Date.now();
      const activeUpstream = (incoming.get(node.id) ?? [])
        .map((edge) => {
          const source = states.get(edge.source);
          return {
            edge,
            source,
            active:
              source?.result.status === 'succeeded' &&
              this.edgeMatchesBranch(edge, source),
          };
        })
        .filter(
          (
            item,
          ): item is {
            edge: WorkflowGraph['edges'][number];
            source: NodeState;
            active: true;
          } => item.active && Boolean(item.source),
        );
      const hasIncoming = (incoming.get(node.id)?.length ?? 0) > 0;
      if (hasIncoming && activeUpstream.length === 0) {
        const skipped: SafeNodeResult = {
          nodeId: node.id,
          type: node.type,
          title: node.title,
          status: 'skipped',
          skippedReason: 'UPSTREAM_BRANCH_INACTIVE',
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
        states.set(node.id, {
          node,
          result: skipped,
          internalOutput: null,
        });
        accumulator.nodeResults.push(skipped);
        await this.persistRunningOutput(
          {
            runId: input.runId,
            version: input.version,
            totalNodes: input.totalNodes,
          },
          accumulator,
        );
        continue;
      }

      const upstream = activeUpstream.map(({ edge, source }) => ({
        source: edge.source,
        branch: edge.condition ?? edge.label ?? null,
        output: source.internalOutput,
      }));
      try {
        const nodeTimeoutMs = this.resolveNodeTimeoutMs(
          node,
          input.timeoutMs,
        );
        const output = await this.withTimeout(
          this.executeNode({
            node,
            upstream,
            runtimeInput: input.input,
            workflow: input.workflow,
            target: input.target,
            targetContext: input.targetContext,
            maxAttempts: input.maxAttempts,
            timeoutMs: nodeTimeoutMs,
            accumulator,
          }),
          nodeTimeoutMs,
        );
        const result: SafeNodeResult = {
          nodeId: node.id,
          type: node.type,
          title: node.title,
          status: 'succeeded',
          output: output.safeOutput,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
        states.set(node.id, {
          node,
          result,
          internalOutput: output.internalOutput,
        });
        accumulator.nodeResults.push(result);
        await this.persistRunningOutput(
          {
            runId: input.runId,
            version: input.version,
            totalNodes: input.totalNodes,
          },
          accumulator,
        );
      } catch (error) {
        const runtimeError = this.normalizeRuntimeError(error);
        const result: SafeNodeResult = {
          nodeId: node.id,
          type: node.type,
          title: node.title,
          status: 'failed',
          errorCode: runtimeError.classification,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
        states.set(node.id, {
          node,
          result,
          internalOutput: null,
        });
        accumulator.nodeResults.push(result);
        await this.persistRunningOutput(
          {
            runId: input.runId,
            version: input.version,
            totalNodes: input.totalNodes,
          },
          accumulator,
        ).catch(() => undefined);
        throw new WorkflowExecutionError(runtimeError, accumulator);
      }
    }

    const stopError = await this.runStopError(input.runId);
    if (stopError) {
      throw new WorkflowExecutionError(stopError, accumulator);
    }

    const outputNodeIds = input.graph.nodes
      .filter((node) => node.type === 'output' && node.enabled !== false)
      .map((node) => node.id);
    const output = [...outputNodeIds]
      .reverse()
      .map((nodeId) => states.get(nodeId))
      .find((state) => state?.result.status === 'succeeded');
    if (!output) {
      throw new WorkflowExecutionError(
        new WorkflowRuntimeError('WORKFLOW_NO_ACTIVE_OUTPUT', false),
        accumulator,
      );
    }
    return accumulator;
  }

  private async executeNode(input: {
    node: WorkflowNode;
    upstream: Array<{
      source: string;
      branch: string | null;
      output: unknown;
    }>;
    runtimeInput: Record<string, unknown>;
    workflow: Workflow;
    target: TargetTenant;
    targetContext: TenantContext;
    maxAttempts: number;
    timeoutMs: number;
    accumulator: ExecutionAccumulator;
  }): Promise<NodeExecutionOutput> {
    switch (input.node.type) {
      case 'input':
        return {
          safeOutput: input.runtimeInput,
          internalOutput: input.runtimeInput,
        };
      case 'rag':
        return this.executeRagNode(input);
      case 'prompt':
        return this.executePromptNode(input);
      case 'llm':
        return this.executeLlmNode(input);
      case 'condition': {
        const expression = String(
          input.node.config.expression ?? '',
        ).trim();
        const context = this.nodeContext(input);
        const matched = this.evaluateCondition(expression, context);
        return {
          safeOutput: {
            expression: expression || 'always',
            matched,
            branch: matched ? 'true' : 'false',
          },
          internalOutput: { matched },
        };
      }
      case 'aggregate':
        return {
          safeOutput: {
            outputKey: input.node.config.outputKey ?? 'aggregate',
            value: input.upstream,
          },
          internalOutput: input.upstream,
        };
      case 'output':
        return {
          safeOutput: {
            outputKey: input.node.config.outputKey ?? 'result',
            value: input.upstream,
          },
          internalOutput: input.upstream,
        };
      default:
        throw new WorkflowRuntimeError('WORKFLOW_NODE_TYPE_UNSUPPORTED', false);
    }
  }

  private async executeRagNode(input: {
    node: WorkflowNode;
    upstream: Array<{
      source: string;
      branch: string | null;
      output: unknown;
    }>;
    runtimeInput: Record<string, unknown>;
    target: TargetTenant;
    targetContext: TenantContext;
  }): Promise<NodeExecutionOutput> {
    const query = this.resolveNodeQuery(
      input.node,
      input.runtimeInput,
      input.upstream,
    );
    if (!query) {
      throw new WorkflowRuntimeError('RAG_QUERY_MISSING', false);
    }
    const knowledgeBaseId =
      typeof input.node.config.knowledgeBaseId === 'string'
        ? input.node.config.knowledgeBaseId.trim() || undefined
        : undefined;
    const result = await this.knowledge.debugRagQuery(
      {
        appId: input.target.appId,
        tenantId: input.target.id,
        knowledgeBaseId,
        query,
        topK: this.optionalNumber(input.node.config.topK),
        minScore: this.optionalNumber(input.node.config.minScore),
        rerank:
          typeof input.node.config.rerank === 'boolean'
            ? input.node.config.rerank
            : undefined,
        searchDepth: this.optionalNumber(input.node.config.searchDepth),
      },
      input.targetContext,
    );
    const sources = Array.isArray(result.sources)
      ? result.sources.map((source) => this.safeRagSource(source))
      : [];
    const text =
      typeof result.answer === 'string' && result.answer.trim()
        ? result.answer
        : sources
            .map((source) =>
              typeof source.content === 'string' ? source.content : '',
            )
            .filter(Boolean)
            .join('\n\n');
    return {
      safeOutput: {
        ragQueryLogId: result.id,
        knowledgeBaseId: result.scope?.knowledgeBaseId ?? knowledgeBaseId ?? null,
        hitCount: result.hitCount,
        latencyMs: result.latencyMs,
        answer: result.answer,
        sources,
      },
      internalOutput: { text },
    };
  }

  private async executePromptNode(input: {
    node: WorkflowNode;
    upstream: Array<{
      source: string;
      branch: string | null;
      output: unknown;
    }>;
    runtimeInput: Record<string, unknown>;
    workflow: Workflow;
    target: TargetTenant;
  }): Promise<NodeExecutionOutput> {
    const promptKey = String(
      input.node.config.promptKey ?? '',
    ).trim();
    const prompts = await this.prisma.prompt.findMany({
      where: {
        promptKey,
        status: 'active',
        OR: [
          {
            appId: input.workflow.appId,
            tenantId: input.target.id,
          },
          {
            appId: input.workflow.appId,
            tenantId: null,
          },
          {
            appId: null,
            tenantId: null,
          },
        ],
      },
    });
    const prompt =
      prompts.find(
        (item) =>
          item.appId === input.workflow.appId &&
          item.tenantId === input.target.id,
      ) ??
      prompts.find(
        (item) =>
          item.appId === input.workflow.appId && item.tenantId === null,
      ) ??
      prompts.find(
        (item) => item.appId === null && item.tenantId === null,
      );
    if (!prompt) {
      throw new WorkflowRuntimeError('PROMPT_NOT_FOUND', false);
    }
    const promptVersion = prompt.currentVersion
      ? await this.prisma.promptVersion.findFirst({
          where: {
            promptId: prompt.id,
            version: prompt.currentVersion,
            status: 'published',
          },
        })
      : await this.prisma.promptVersion.findFirst({
          where: { promptId: prompt.id, status: 'published' },
          orderBy: { version: 'desc' },
        });
    if (!promptVersion) {
      throw new WorkflowRuntimeError(
        'PROMPT_PUBLISHED_VERSION_NOT_FOUND',
        false,
      );
    }

    const configuredVariables = this.isRecord(input.node.config.variables)
      ? input.node.config.variables
      : {};
    const variables = {
      ...configuredVariables,
      ...input.runtimeInput,
      runtime: input.runtimeInput,
      upstream: input.upstream,
    };
    const rendered = this.renderPrompt(
      promptVersion.content,
      variables,
    );
    const contentHash = createHash('sha256')
      .update(rendered)
      .digest('hex');
    return {
      safeOutput: {
        promptKey,
        promptId: prompt.id,
        promptVersionId: promptVersion.id,
        version: promptVersion.version,
        renderedCharacters: rendered.length,
        contentHash,
      },
      internalOutput: {
        text: rendered,
        promptKey,
        promptId: prompt.id,
        promptVersionId: promptVersion.id,
      },
    };
  }

  private async executeLlmNode(input: {
    node: WorkflowNode;
    upstream: Array<{
      source: string;
      branch: string | null;
      output: unknown;
    }>;
    runtimeInput: Record<string, unknown>;
    workflow: Workflow;
    target: TargetTenant;
    targetContext: TenantContext;
    maxAttempts: number;
    timeoutMs: number;
    accumulator: ExecutionAccumulator;
  }): Promise<NodeExecutionOutput> {
    const routeKey = String(
      input.node.config.routeKey ?? '',
    ).trim();
    const candidates = await this.resolveModelCandidates(
      input.node,
      routeKey,
      input.workflow,
      input.target,
    );
    const promptKey =
      input.upstream
        .map((item) =>
          this.isRecord(item.output) &&
          typeof item.output.promptKey === 'string'
            ? item.output.promptKey
            : null,
        )
        .find(Boolean) ?? null;
    const body: OpenAiRequestDto = {
      routeKey: routeKey || undefined,
      promptKey: promptKey ?? undefined,
      input: this.buildLlmInput(input.node, input.runtimeInput, input.upstream),
    };
    let lastError = new WorkflowRuntimeError(
      'AI_PROVIDER_FAILED',
      false,
    );

    for (const modelId of candidates) {
      let modelInfo: { model: AiModel; provider: AiProvider };
      try {
        modelInfo = await this.resolveModel(modelId);
      } catch (error) {
        lastError = this.normalizeRuntimeError(
          error,
          'AI_PROVIDER_CONFIG_INVALID',
        );
        this.recordProviderFailure(
          input,
          routeKey,
          promptKey,
          null,
          null,
          1,
          lastError,
          0,
        );
        continue;
      }

      for (
        let attempt = 1;
        attempt <= input.maxAttempts;
        attempt += 1
      ) {
        const callStartedAt = Date.now();
        try {
          const result = await this.adapter.callOpenAiCompatible(
            {
              kind: 'chat',
              provider: modelInfo.provider,
              model: modelInfo.model,
              body,
            },
            { timeoutMs: input.timeoutMs },
          );
          const usage = this.providerUsage(body, modelInfo.model, result);
          const call: ProviderCallRecord = {
            nodeId: input.node.id,
            routeKey: routeKey || null,
            promptKey,
            providerKey: modelInfo.provider.providerKey,
            modelKey: modelInfo.model.modelKey,
            attempt,
            status: 'succeeded',
            requestTokens: usage.requestTokens,
            responseTokens: usage.responseTokens,
            totalTokens: usage.totalTokens,
            costAmount: usage.costAmount,
            latencyMs: Math.max(1, Date.now() - callStartedAt),
          };
          input.accumulator.providerCalls.push(call);
          input.accumulator.totalCostAmount =
            Math.round(
              (input.accumulator.totalCostAmount +
                usage.costAmount) *
                1_000_000,
            ) / 1_000_000;
          const text = this.providerOutputText(result.output);
          return {
            safeOutput: {
              routeKey: routeKey || null,
              modelKey: modelInfo.model.modelKey,
              attempt,
              requestTokens: usage.requestTokens,
              responseTokens: usage.responseTokens,
              totalTokens: usage.totalTokens,
              costAmount: usage.costAmount,
              text,
            },
            internalOutput: { text },
          };
        } catch (error) {
          lastError = this.normalizeRuntimeError(
            error,
            'AI_PROVIDER_FAILED',
          );
          this.recordProviderFailure(
            input,
            routeKey,
            promptKey,
            modelInfo.provider,
            modelInfo.model,
            attempt,
            lastError,
            Date.now() - callStartedAt,
          );
          if (!lastError.retryable || attempt === input.maxAttempts) break;
          await this.delay(attempt * 50);
        }
      }
    }
    throw lastError;
  }

  private recordProviderFailure(
    input: {
      node: WorkflowNode;
      accumulator: ExecutionAccumulator;
    },
    routeKey: string,
    promptKey: string | null,
    provider: AiProvider | null,
    model: AiModel | null,
    attempt: number,
    error: WorkflowRuntimeError,
    latencyMs: number,
  ) {
    input.accumulator.providerCalls.push({
      nodeId: input.node.id,
      routeKey: routeKey || null,
      promptKey,
      providerKey: provider?.providerKey ?? null,
      modelKey: model?.modelKey ?? null,
      attempt,
      status: 'failed',
      errorCode: error.classification,
      retryable: error.retryable,
      httpStatus: error.httpStatus,
      latencyMs: Math.max(1, latencyMs),
    });
  }

  private async resolveModelCandidates(
    node: WorkflowNode,
    routeKey: string,
    workflow: Workflow,
    target: TargetTenant,
  ) {
    let route:
      | {
          primaryModelId: string;
          fallbackModelId: string | null;
          config: unknown;
        }
      | undefined;
    if (routeKey) {
      const routes = await this.prisma.aiModelRoute.findMany({
        where: {
          routeKey,
          status: 'active',
          OR: [
            { appId: workflow.appId, tenantId: target.id },
            { appId: workflow.appId, tenantId: null },
            { appId: null, tenantId: null },
          ],
        },
      });
      route =
        routes.find(
          (item) =>
            item.appId === workflow.appId && item.tenantId === target.id,
        ) ??
        routes.find(
          (item) =>
            item.appId === workflow.appId && item.tenantId === null,
        ) ??
        routes.find(
          (item) => item.appId === null && item.tenantId === null,
        );
    }
    const candidates = buildAiRouteModelCandidates(route ?? {}, {
      preferredModelIds: [node.config.modelId],
      additionalFallbackModelIds: [node.config.fallbackModelId],
    });
    if (!candidates.length) {
      if (routeKey && !route) {
        throw new WorkflowRuntimeError(
          'AI_ROUTE_NOT_CONFIGURED',
          false,
        );
      }
      throw new WorkflowRuntimeError('MODEL_NOT_CONFIGURED', false);
    }
    return candidates;
  }

  private async resolveModel(modelId: string) {
    const model = await this.prisma.aiModel.findUnique({
      where: { id: modelId },
    });
    if (!model || model.status !== 'active') {
      throw new WorkflowRuntimeError('AI_MODEL_UNAVAILABLE', false);
    }
    const provider = await this.prisma.aiProvider.findUnique({
      where: { id: model.providerId },
    });
    if (!provider || provider.status !== 'active') {
      throw new WorkflowRuntimeError(
        'AI_PROVIDER_UNAVAILABLE',
        false,
      );
    }
    return { model, provider };
  }

  private providerUsage(
    body: OpenAiRequestDto,
    model: Pick<AiModel, 'inputTokenPrice' | 'outputTokenPrice'>,
    result: AiProviderResult,
  ) {
    const estimatedRequestTokens = Math.max(
      1,
      Math.ceil(JSON.stringify(body).length / 4),
    );
    const requestTokens =
      result.requestTokens ?? estimatedRequestTokens;
    const responseTokens = result.responseTokens ?? 0;
    const totalTokens =
      result.totalTokens ?? requestTokens + responseTokens;
    const costAmount =
      Math.round(
        ((requestTokens * Number(model.inputTokenPrice ?? 0) +
          responseTokens * Number(model.outputTokenPrice ?? 0)) /
          1_000_000) *
          1_000_000,
      ) / 1_000_000;
    return {
      requestTokens,
      responseTokens,
      totalTokens,
      costAmount,
    };
  }

  private async persistSucceededRun(input: {
    input: WorkflowRuntimeInput;
    target: TargetTenant;
    operationId: string;
    runId: string;
    featureKey: string;
    execution: ExecutionAccumulator;
    latencyMs: number;
    entitlement: {
      unitPricePoints?: number;
    };
  }) {
    const baseResponse = {
      runId: input.runId,
      operationId: input.operationId,
      ok: true,
      mode: 'live',
      status: 'succeeded',
      version: input.input.version.version,
      validation: input.input.validation,
      nodeResults: input.execution.nodeResults,
      finalOutput:
        [...input.execution.nodeResults]
          .reverse()
          .find(
            (result) =>
              result.type === 'output' &&
              result.status === 'succeeded',
          )?.output ?? null,
      providerCalls: input.execution.providerCalls,
      totalCostAmount: input.execution.totalCostAmount,
      latencyMs: input.latencyMs,
    };
    const result = await this.prisma.$transaction(async (tx) => {
      if (input.input.runId) {
        const active = await tx.workflowTestRun.updateMany({
          where: {
            id: input.runId,
            status: 'running',
            cancelRequestedAt: null,
          },
          data: { heartbeatAt: new Date() },
        });
        if (active.count !== 1) {
          const current = await tx.workflowTestRun.findUnique({
            where: { id: input.runId },
            select: { status: true },
          });
          throw new WorkflowRuntimeError(
            current?.status === 'timed_out'
              ? 'WORKFLOW_RUN_TIMED_OUT'
              : 'WORKFLOW_CANCELLED',
            false,
          );
        }
      }
      const logs = await this.createAiCallLogs(
        tx,
        input.input.workflow.appId,
        input.target.id,
        input.input.tenantContext?.userId,
        input.execution.providerCalls,
        input.runId,
      );
      const usage = await this.usage.completeOperationInTransaction(
        tx,
        input.operationId,
        {
          appId: input.input.workflow.appId,
          tenantId: input.target.id,
          featureKey: input.featureKey,
          metric: 'count',
          quantity: 1,
          sourceType: 'workflow_test_run',
          sourceId: input.runId,
          costAmount: input.execution.totalCostAmount,
          chargeAmount:
            Number(input.entitlement.unitPricePoints ?? 0) * 1,
        },
        {
          aiCallLogId: logs.at(-1)?.id,
          httpStatus: 201,
          response: (ledger) => ({
            ...baseResponse,
            usageLedgerId: ledger.id,
            usage: {
              ledgerId: ledger.id,
              providerCostAmount: input.execution.totalCostAmount,
            },
          }),
        },
      );
      const response = usage.operation.response;
      if (!response || typeof response !== 'object') {
        throw new ServiceUnavailableException(
          'Workflow usage response was not persisted',
        );
      }
      await tx.workflowTestRun.update({
        where: { id: input.runId },
        data: {
          status: 'succeeded',
          progress: 100,
          output: response as never,
          latencyMs: input.latencyMs,
          errorCode: null,
          errorMessage: null,
          completedAt: new Date(),
          heartbeatAt: new Date(),
        },
      });
      await this.writeAuditInTransaction(
        tx,
        input.input,
        input.target,
        {
          ...baseResponse,
          usageLedgerId: usage.ledger?.id,
        },
        'succeeded',
      );
      return response;
    });
    return result;
  }

  private async persistFailedRun(input: {
    input: WorkflowRuntimeInput;
    target: TargetTenant;
    operationId: string;
    runId: string;
    startedAt: number;
    failure: WorkflowExecutionError;
  }) {
    const errorCode = input.failure.runtimeError.classification;
    const terminalStatus =
      errorCode === 'WORKFLOW_CANCELLED'
        ? 'cancelled'
        : errorCode === 'WORKFLOW_RUN_TIMED_OUT'
          ? 'timed_out'
          : 'failed';
    const latencyMs = Math.max(1, Date.now() - input.startedAt);
    const response = {
      runId: input.runId,
      operationId: input.operationId,
      ok: false,
      mode: 'live',
      status: terminalStatus,
      version: input.input.version.version,
      validation: input.input.validation,
      errorCode,
      retryable: input.failure.runtimeError.retryable,
      nodeResults: input.failure.execution.nodeResults,
      finalOutput: null,
      providerCalls: input.failure.execution.providerCalls,
      totalCostAmount: input.failure.execution.totalCostAmount,
      latencyMs,
    };
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.createAiCallLogs(
          tx,
          input.input.workflow.appId,
          input.target.id,
          input.input.tenantContext?.userId,
          input.failure.execution.providerCalls,
          input.runId,
        );
        await this.usage.failOperationInTransaction(
          tx,
          input.operationId,
          errorCode,
          {
            httpStatus: input.failure.runtimeError.httpStatus ?? 502,
            response,
          },
        );
        await tx.workflowTestRun.updateMany({
          where: {
            id: input.runId,
            status: { in: ['queued', 'running'] },
          },
          data: {
            status: terminalStatus,
            output: response as never,
            latencyMs,
            errorCode,
            errorMessage: errorCode,
            completedAt: new Date(),
            heartbeatAt: new Date(),
          },
        });
        await this.writeAuditInTransaction(
          tx,
          input.input,
          input.target,
          response,
          'failed',
        );
      });
    } catch (error) {
      this.logger.warn(
        `Workflow ${input.input.workflow.id} failure accounting did not commit`,
      );
      await this.usage
        .failOperation(input.operationId, errorCode, response)
        .catch(() => undefined);
      await this.prisma.workflowTestRun
        .updateMany({
          where: {
            id: input.runId,
            status: { in: ['queued', 'running'] },
          },
          data: {
            status: terminalStatus,
            output: response as never,
            latencyMs,
            errorCode,
            errorMessage: errorCode,
            completedAt: new Date(),
            heartbeatAt: new Date(),
          },
        })
        .catch(() => undefined);
      throw error;
    }
    return response;
  }

  private async persistRejectedRun(
    input: WorkflowRuntimeInput,
    target: TargetTenant,
    operationId: string,
    reason: string,
    existingRunId?: string,
  ) {
    const response = {
      runId: existingRunId ?? '',
      operationId,
      ok: false,
      mode: 'live',
      status: 'rejected',
      version: input.version.version,
      validation: input.validation,
      errorCode: reason,
      nodeResults: [],
      finalOutput: null,
      providerCalls: [],
      totalCostAmount: 0,
      latencyMs: 0,
    };
    return this.prisma.$transaction(async (tx) => {
      let runId = existingRunId ?? '';
      if (existingRunId) {
        await tx.workflowTestRun.updateMany({
          where: {
            id: existingRunId,
            status: { in: ['queued', 'running'] },
          },
          data: {
            status: 'rejected',
            output: response as never,
            operationId,
            progress: 0,
            latencyMs: 0,
            errorCode: reason,
            errorMessage: reason,
            completedAt: new Date(),
            heartbeatAt: new Date(),
          },
        });
      } else {
        const run = await tx.workflowTestRun.create({
          data: {
            workflowId: input.workflow.id,
            workflowVersionId: input.version.id,
            appId: input.workflow.appId,
            tenantId: target.id,
            mode: 'live',
            input: input.input as never,
            output: response as never,
            status: 'rejected',
            progress: 0,
            operationId,
            latencyMs: 0,
            errorCode: reason,
            errorMessage: reason,
            queuedAt: new Date(),
            completedAt: new Date(),
            createdBy: input.tenantContext?.userId ?? null,
          },
        });
        runId = run.id;
      }
      const persisted = { ...response, runId };
      await tx.usageOperation.update({
        where: { id: operationId },
        data: { response: persisted as never },
      });
      if (existingRunId) {
        await tx.workflowTestRun.updateMany({
          where: { id: runId, status: 'rejected' },
          data: { output: persisted as never },
        });
      } else {
        await tx.workflowTestRun.update({
          where: { id: runId },
          data: { output: persisted as never },
        });
      }
      return persisted;
    });
  }

  private nodeTestPersistableSummary(
    response: WorkflowNodeTestRuntimeResult,
  ): Record<string, unknown> {
    const summary: Record<string, unknown> = {
      ...response,
      outputOmitted: true,
    };
    delete summary.output;
    return summary;
  }

  private async persistNodeTestRejected(
    input: WorkflowNodeTestRuntimeInput,
    target: TargetTenant,
    operationId: string,
    response: WorkflowNodeTestRuntimeResult,
  ) {
    const summary = this.nodeTestPersistableSummary(response);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.usageOperation.update({
          where: { id: operationId },
          data: { response: summary as never },
        });
        await this.writeNodeTestAuditInTransaction(
          tx,
          input,
          target,
          summary,
          'rejected',
        );
      });
    } catch {
      this.logger.warn(
        `Workflow ${input.workflow.id} rejected node test could not be audited`,
      );
    }
    return response;
  }

  private async persistNodeTestSucceeded(input: {
    input: WorkflowNodeTestRuntimeInput;
    target: TargetTenant;
    operationId: string;
    featureKey: string;
    entitlement: { unitPricePoints?: number };
    response: WorkflowNodeTestRuntimeResult;
  }) {
    const persisted = this.nodeTestPersistableSummary(
      input.response,
    );
    try {
      const committed = await this.prisma.$transaction(
        async (tx) => {
          const logs = await this.createAiCallLogs(
            tx,
            input.input.workflow.appId,
            input.target.id,
            input.input.tenantContext?.userId,
            input.response.providerCalls,
            input.operationId,
            'workflow_node_test',
          );
          const usage =
            await this.usage.completeOperationInTransaction(
              tx,
              input.operationId,
              {
                appId: input.input.workflow.appId,
                tenantId: input.target.id,
                featureKey: input.featureKey,
                metric: 'count',
                quantity: 1,
                sourceType: 'workflow_node_test',
                sourceId: input.operationId,
                costAmount: input.response.totalCostAmount,
                chargeAmount: Number(
                  input.entitlement.unitPricePoints ?? 0,
                ),
              },
              {
                aiCallLogId: logs.at(-1)?.id,
                httpStatus: 201,
                response: (ledger) => ({
                  ...persisted,
                  usageLedgerId: ledger.id,
                }),
              },
            );
          const usageLedgerId = usage.ledger?.id;
          if (!usageLedgerId) {
            throw new ServiceUnavailableException(
              'Usage operation ledger is missing',
            );
          }
          await this.writeNodeTestAuditInTransaction(
            tx,
            input.input,
            input.target,
            {
              ...persisted,
              usageLedgerId,
            },
            'succeeded',
          );
          return { usageLedgerId };
        },
      );
      return {
        ...input.response,
        usageLedgerId: committed.usageLedgerId,
      };
    } catch (error) {
      const failure = this.normalizeNodeTestError(
        error,
        'WORKFLOW_NODE_TEST_ACCOUNTING_FAILED',
      );
      const failedResponse: WorkflowNodeTestRuntimeResult = {
        ok: false,
        mode: 'live',
        status: 'failed',
        nodeKey: input.response.nodeKey,
        nodeId: input.response.nodeId,
        nodeType: input.response.nodeType,
        title: input.response.title,
        latencyMs: input.response.latencyMs,
        providerCalls: input.response.providerCalls,
        totalCostAmount: input.response.totalCostAmount,
        operationId: input.operationId,
        errorCode: failure.classification,
        message: this.nodeTestErrorMessage(failure.classification),
        retryable: failure.retryable,
      };
      await this.usage
        .failOperation(
          input.operationId,
          failure.classification,
          this.nodeTestPersistableSummary(failedResponse),
        )
        .catch(() => undefined);
      return failedResponse;
    }
  }

  private async persistNodeTestFailed(input: {
    input: WorkflowNodeTestRuntimeInput;
    target: TargetTenant;
    operationId: string;
    response: WorkflowNodeTestRuntimeResult;
    runtimeError: WorkflowRuntimeError;
  }) {
    const persisted = this.nodeTestPersistableSummary(
      input.response,
    );
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.createAiCallLogs(
          tx,
          input.input.workflow.appId,
          input.target.id,
          input.input.tenantContext?.userId,
          input.response.providerCalls,
          input.operationId,
          'workflow_node_test',
        );
        await this.usage.failOperationInTransaction(
          tx,
          input.operationId,
          input.runtimeError.classification,
          {
            httpStatus: input.runtimeError.httpStatus ?? 502,
            response: persisted,
          },
        );
        await this.writeNodeTestAuditInTransaction(
          tx,
          input.input,
          input.target,
          persisted,
          'failed',
        );
      });
    } catch {
      this.logger.warn(
        `Workflow ${input.input.workflow.id} node test failure accounting did not commit`,
      );
      await this.usage
        .failOperation(
          input.operationId,
          input.runtimeError.classification,
          persisted,
        )
        .catch(() => undefined);
    }
    return input.response;
  }

  private async writeNodeTestAuditInTransaction(
    client: Pick<PrismaService, 'auditLog'> | Prisma.TransactionClient,
    input: WorkflowNodeTestRuntimeInput,
    target: TargetTenant,
    response: Record<string, unknown>,
    status: string,
  ) {
    const providerCalls = Array.isArray(response.providerCalls)
      ? response.providerCalls
      : [];
    await client.auditLog.create({
      data: {
        appId: input.workflow.appId,
        tenantId: target.id,
        userId: input.tenantContext?.userId ?? null,
        action: 'ai.workflow.test-node.live',
        resource: 'workflow',
        resourceId: input.workflow.id,
        after: {
          nodeKey: input.node.id,
          nodeType: input.node.type,
          version: input.version.version,
          status,
          latencyMs:
            typeof response.latencyMs === 'number'
              ? response.latencyMs
              : 0,
          providerCallCount: providerCalls.length,
          totalCostAmount:
            typeof response.totalCostAmount === 'number'
              ? response.totalCostAmount
              : 0,
          operationId:
            typeof response.operationId === 'string'
              ? response.operationId
              : null,
          usageLedgerId:
            typeof response.usageLedgerId === 'string'
              ? response.usageLedgerId
              : null,
          errorCode:
            typeof response.errorCode === 'string'
              ? response.errorCode
              : null,
        } as never,
      },
    });
  }

  private hashNodeTestRequest(
    input: WorkflowNodeTestRuntimeInput,
    target: TargetTenant,
    featureKey: string,
    timeoutMs: number,
    maxAttempts: number,
  ) {
    return createHash('sha256')
      .update(
        this.stableStringify({
          mode: 'node-test',
          appId: input.workflow.appId,
          tenantId: target.id,
          workflowId: input.workflow.id,
          version: input.version.version,
          graph: this.nodeTestGraphSnapshot(input.graph),
          node: {
            id: input.node.id,
            type: input.node.type,
            title: input.node.title,
            config: input.node.config,
            enabled: input.node.enabled !== false,
          },
          input: input.input,
          upstream: input.upstream,
          featureKey,
          maxAttempts,
          timeoutMs,
        }),
      )
      .digest('hex');
  }

  private nodeTestGraphSnapshot(graph: WorkflowGraph) {
    return {
      nodes: graph.nodes
        .map((node) => ({
          id: node.id,
          type: node.type,
          title: node.title,
          config: node.config,
          enabled: node.enabled !== false,
        }))
        .sort((left, right) => left.id.localeCompare(right.id)),
      edges: graph.edges
        .map((edge) => ({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label: edge.label ?? null,
          condition: edge.condition ?? null,
        }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    };
  }

  private normalizeNodeTestError(
    error: unknown,
    fallback = 'WORKFLOW_NODE_TEST_FAILED',
  ) {
    if (error instanceof WorkflowRuntimeError) return error;
    if (error instanceof AiProviderRequestError) {
      return new WorkflowRuntimeError(
        error.classification,
        error.retryable,
        error.httpStatus,
      );
    }
    if (error && typeof error === 'object') {
      const candidate = error as {
        getResponse?: () => unknown;
        getStatus?: () => number;
      };
      const response =
        typeof candidate.getResponse === 'function'
          ? candidate.getResponse()
          : null;
      if (
        this.isRecord(response) &&
        typeof response.code === 'string' &&
        response.code.trim()
      ) {
        const status =
          typeof candidate.getStatus === 'function'
            ? candidate.getStatus()
            : null;
        return new WorkflowRuntimeError(
          response.code.trim(),
          false,
          typeof status === 'number' ? status : null,
        );
      }
    }
    return this.normalizeRuntimeError(error, fallback);
  }

  private nodeTestErrorMessage(errorCode: string) {
    switch (errorCode) {
      case 'AI_ROUTE_NOT_CONFIGURED':
        return '未找到可用的 AI Route，请检查当前作用域的 routeKey 配置。';
      case 'MODEL_NOT_CONFIGURED':
        return 'LLM 节点未绑定可用的模型或路由。';
      case 'AI_MODEL_UNAVAILABLE':
        return '绑定的 AI 模型不存在或已停用。';
      case 'AI_PROVIDER_UNAVAILABLE':
        return '绑定的 AI Provider 不存在或已停用。';
      case 'AI_PROVIDER_CONFIG_INVALID':
        return 'AI Provider 配置无效，无法执行 Live 测试。';
      case 'PROMPT_NOT_FOUND':
        return '绑定的 Prompt 在当前作用域不存在或未启用。';
      case 'PROMPT_PUBLISHED_VERSION_NOT_FOUND':
        return '绑定的 Prompt 缺少已发布版本。';
      case 'PROMPT_VARIABLE_MISSING':
        return 'Prompt 渲染缺少变量，请补充测试输入或上游模拟输出。';
      case 'RAG_QUERY_MISSING':
        return 'RAG 节点缺少查询文本，请在测试输入中提供 query、question 或 input。';
      case 'WORKFLOW_NODE_TIMEOUT':
        return '单节点 Live 测试超时，请检查超时设置与 Provider 状态。';
      case 'WORKFLOW_NODE_TEST_ACCOUNTING_FAILED':
        return '节点调用已完成，但计费或审计入账失败，已尝试释放配额。';
      default:
        return `Live 单节点测试失败：${errorCode}`;
    }
  }

  private async persistRunningOutput(
    input: {
      runId: string;
      version: WorkflowVersion;
      totalNodes?: number;
    },
    execution: ExecutionAccumulator,
  ) {
    const totalNodes = Math.max(1, input.totalNodes ?? 0);
    const progress = Math.min(
      95,
      Math.round(
        (execution.nodeResults.length / totalNodes) * 100,
      ),
    );
    await this.prisma.workflowTestRun.updateMany({
      where: { id: input.runId, status: 'running' },
      data: {
        progress,
        heartbeatAt: new Date(),
        output: {
          mode: 'live',
          status: 'running',
          version: input.version.version,
          nodeResults: execution.nodeResults,
          providerCalls: execution.providerCalls,
          totalCostAmount: execution.totalCostAmount,
        } as never,
      },
    });
  }

  private async loadExistingRun(
    input: WorkflowRuntimeInput,
    target: TargetTenant,
  ): Promise<WorkflowTestRun> {
    const run = await this.prisma.workflowTestRun.findUnique({
      where: { id: input.runId! },
    });
    if (
      !run ||
      run.workflowId !== input.workflow.id ||
      run.appId !== input.workflow.appId ||
      run.tenantId !== target.id ||
      (run.workflowVersionId &&
        run.workflowVersionId !== input.version.id)
    ) {
      throw new ForbiddenException(
        'Workflow run is outside the execution scope',
      );
    }
    return run;
  }

  private isTerminalRunStatus(status: string) {
    return [
      'succeeded',
      'failed',
      'cancelled',
      'timed_out',
      'blocked',
      'rejected',
    ].includes(status);
  }

  private existingRunResponse(
    run: WorkflowTestRun,
    input: WorkflowRuntimeInput,
  ) {
    if (this.isRecord(run.output)) return run.output;
    return {
      runId: run.id,
      ok: run.status === 'succeeded',
      mode: 'live',
      status: run.status,
      version: input.version.version,
      validation: input.validation,
      nodeResults: [],
      finalOutput: null,
      errorCode: run.errorCode ?? null,
      latencyMs: run.latencyMs ?? 0,
    };
  }

  private async persistCancelledBeforeStart(
    existingRun: WorkflowTestRun,
    input: WorkflowRuntimeInput,
    target: TargetTenant,
  ) {
    const response = this.buildStoppedResponse(
      input,
      target,
      existingRun.id,
      existingRun.operationId ?? null,
      'WORKFLOW_CANCELLED',
      existingRun,
    );
    const claimed = await this.prisma.workflowTestRun.updateMany({
      where: {
        id: existingRun.id,
        status: { in: ['queued', 'running'] },
      },
      data: {
        status: 'cancelled',
        cancelRequestedAt: existingRun.cancelRequestedAt ?? new Date(),
        completedAt: new Date(),
        heartbeatAt: new Date(),
        errorCode: 'WORKFLOW_CANCELLED',
        errorMessage: 'Cancelled before workflow execution',
        output: response as never,
      },
    });
    if (existingRun.operationId) {
      await this.usage
        .failOperation(
          existingRun.operationId,
          'WORKFLOW_CANCELLED',
          response,
        )
        .catch(() => undefined);
    }
    if (claimed.count === 1) {
      await this.writeAudit(input, target, response, 'cancelled');
      return response;
    }
    const current = await this.prisma.workflowTestRun.findUnique({
      where: { id: existingRun.id },
    });
    return current && this.isRecord(current.output)
      ? current.output
      : response;
  }

  private async syncReplayedRun(
    runId: string,
    response: Record<string, unknown>,
  ) {
    const status =
      typeof response.status === 'string' ? response.status : '';
    if (!this.isTerminalRunStatus(status)) return;
    const errorCode =
      typeof response.errorCode === 'string'
        ? response.errorCode
        : null;
    await this.prisma.workflowTestRun.updateMany({
      where: {
        id: runId,
        status: { in: ['queued', 'running'] },
      },
      data: {
        status,
        progress: status === 'succeeded' ? 100 : undefined,
        output: response as never,
        errorCode,
        errorMessage: errorCode,
        latencyMs:
          typeof response.latencyMs === 'number'
            ? response.latencyMs
            : undefined,
        completedAt: new Date(),
        heartbeatAt: new Date(),
      },
    });
  }

  private buildStoppedResponse(
    input: WorkflowRuntimeInput,
    target: TargetTenant,
    runId: string,
    operationId: string | null,
    errorCode: 'WORKFLOW_CANCELLED' | 'WORKFLOW_RUN_TIMED_OUT',
    current?: WorkflowTestRun | null,
  ) {
    const previous = current && this.isRecord(current.output)
      ? current.output
      : {};
    return {
      ...previous,
      runId,
      operationId: operationId ?? previous.operationId ?? null,
      ok: false,
      mode: 'live',
      status:
        errorCode === 'WORKFLOW_RUN_TIMED_OUT'
          ? 'timed_out'
          : 'cancelled',
      version: input.version.version,
      validation: input.validation,
      nodeResults: Array.isArray(previous.nodeResults)
        ? previous.nodeResults
        : [],
      finalOutput: null,
      providerCalls: Array.isArray(previous.providerCalls)
        ? previous.providerCalls
        : [],
      totalCostAmount: Number(previous.totalCostAmount ?? 0),
      errorCode,
      retryable: false,
      latencyMs: current?.latencyMs ?? Number(previous.latencyMs ?? 0),
    };
  }

  private async runStopError(runId?: string) {
    if (!runId) return null;
    const run = await this.prisma.workflowTestRun.findUnique({
      where: { id: runId },
      select: { status: true, cancelRequestedAt: true },
    });
    if (!run) {
      return new WorkflowRuntimeError('WORKFLOW_RUN_NOT_FOUND', false);
    }
    if (run.status === 'timed_out') {
      return new WorkflowRuntimeError('WORKFLOW_RUN_TIMED_OUT', false);
    }
    if (run.cancelRequestedAt || run.status === 'cancelled') {
      return new WorkflowRuntimeError('WORKFLOW_CANCELLED', false);
    }
    if (run.status !== 'running' && run.status !== 'queued') {
      return new WorkflowRuntimeError('WORKFLOW_CANCELLED', false);
    }
    return null;
  }

  private async createAiCallLogs(
    tx: Prisma.TransactionClient,
    appId: string,
    tenantId: string,
    userId: string | undefined,
    calls: ProviderCallRecord[],
    sourceId?: string,
    sourceType?: string | null,
  ) {
    const logs: Array<{ id: string }> = [];
    for (const call of calls) {
      const log = await tx.aiCallLog.create({
        data: {
          appId,
          tenantId,
          userId,
          sourceType:
            sourceType ??
            (sourceId ? 'workflow_test_run' : null),
          sourceId: sourceId ?? null,
          providerKey: call.providerKey,
          modelKey: call.modelKey,
          routeKey: call.routeKey,
          promptKey: call.promptKey,
          requestTokens: call.requestTokens,
          responseTokens: call.responseTokens,
          totalTokens: call.totalTokens,
          costAmount: call.costAmount,
          latencyMs: call.latencyMs,
          status: call.status,
          errorMessage: call.errorCode ?? null,
        },
      });
      logs.push(log);
    }
    return logs;
  }

  private async writeAudit(
    input: WorkflowRuntimeInput,
    target: TargetTenant,
    response: Record<string, unknown>,
    status: string,
  ) {
    try {
      await this.writeAuditInTransaction(
        this.prisma,
        input,
        target,
        response,
        status,
      );
    } catch {
      this.logger.warn(
        `Workflow ${input.workflow.id} audit record could not be written`,
      );
    }
  }

  private async writeAuditInTransaction(
    client: Pick<PrismaService, 'auditLog'> | Prisma.TransactionClient,
    input: WorkflowRuntimeInput,
    target: TargetTenant,
    response: Record<string, unknown>,
    status: string,
  ) {
    await client.auditLog.create({
      data: {
        appId: input.workflow.appId,
        tenantId: target.id,
        userId: input.tenantContext?.userId ?? null,
        action: 'ai.workflow.test-run.live',
        resource: 'workflow',
        resourceId: input.workflow.id,
        after: {
          runId: response.runId,
          operationId: response.operationId,
          version: input.version.version,
          status,
          nodeCount: Array.isArray(response.nodeResults)
            ? response.nodeResults.length
            : 0,
          providerCallCount: Array.isArray(response.providerCalls)
            ? response.providerCalls.length
            : 0,
          totalCostAmount: response.totalCostAmount ?? 0,
          latencyMs: response.latencyMs ?? 0,
          errorCode: response.errorCode ?? null,
        } as never,
      },
    });
  }

  private async resolveTargetTenant(
    input: Pick<
      WorkflowRuntimeInput,
      'workflow' | 'tenantId' | 'tenantContext'
    >,
  ): Promise<TargetTenant> {
    const tenantId = (input.tenantId ?? input.workflow.tenantId ?? '').trim();
    if (!tenantId) {
      throw new BadRequestException({
        code: 'WORKFLOW_TENANT_REQUIRED',
        message:
          'tenantId is required for live execution of an app-wide workflow',
      });
    }
    if (
      input.workflow.tenantId &&
      input.workflow.tenantId !== tenantId
    ) {
      throw new ForbiddenException(
        'Workflow is outside the requested tenant',
      );
    }
    const [tenant, app] = await Promise.all([
      this.prisma.tenant.findFirst({
        where: {
          id: tenantId,
          appId: input.workflow.appId,
          deletedAt: null,
        },
      }),
      this.prisma.app.findFirst({
        where: {
          id: input.workflow.appId,
          status: 'active',
          deletedAt: null,
        },
        select: { id: true },
      }),
    ]);
    if (!app) {
      throw new BadRequestException('Active app not found for workflow');
    }
    if (!tenant || tenant.status !== 'active') {
      throw new BadRequestException('Active tenant not found in workflow app');
    }
    const context = input.tenantContext;
    if (!context?.isSuperAdmin) {
      if (!context?.appId || context.appId !== input.workflow.appId) {
        throw new ForbiddenException(
          'Workflow is outside current app context',
        );
      }
      if (
        !context.isAppScope &&
        !context.isPlatform &&
        context.tenantId !== tenant.id
      ) {
        throw new ForbiddenException(
          'Workflow target tenant is outside current context',
        );
      }
      if (
        context.isPlatform &&
        context.tenantId &&
        context.tenantId !== tenant.id
      ) {
        throw new ForbiddenException(
          'Workflow target tenant is outside current context',
        );
      }
    }
    return tenant;
  }

  private targetContext(
    source: TenantContext | undefined,
    target: TargetTenant,
  ): TenantContext {
    return {
      appId: target.appId,
      tenantId: target.id,
      userId: source?.userId,
      isPlatform: false,
      isSuperAdmin: source?.isSuperAdmin,
      isAppScope: false,
      roleIds: source?.roleIds ?? [],
    };
  }

  private requireIdempotencyKey(value?: string) {
    const normalized = value?.trim() ?? '';
    if (!normalized) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key is required for live workflow execution',
      });
    }
    if (!IDEMPOTENCY_KEY_PATTERN.test(normalized)) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message:
          'Idempotency-Key must contain 8 to 128 URL-safe characters',
      });
    }
    return normalized;
  }

  private resolveFeatureKey(value?: string) {
    const normalized = value?.trim() || DEFAULT_WORKFLOW_FEATURE_KEY;
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(normalized)) {
      throw new BadRequestException('Workflow featureKey is invalid');
    }
    return normalized;
  }

  private hashRequest(
    input: WorkflowRuntimeInput,
    target: TargetTenant,
    featureKey: string,
  ) {
    return createHash('sha256')
      .update(
        this.stableStringify({
          appId: input.workflow.appId,
          tenantId: target.id,
          workflowId: input.workflow.id,
          version: input.version.version,
          graph: input.graph,
          input: input.input,
          mode: 'live',
          featureKey,
          maxAttempts: this.resolveMaxAttempts(input.maxAttempts),
          timeoutMs: this.resolveTimeoutMs(input.timeoutMs),
        }),
      )
      .digest('hex');
  }

  private stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value) ?? 'undefined';
    }
    if (Array.isArray(value)) {
      return `[${value
        .map((item) => this.stableStringify(item))
        .join(',')}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries
      .map(
        ([key, child]) =>
          `${JSON.stringify(key)}:${this.stableStringify(child)}`,
      )
      .join(',')}}`;
  }

  private resolveMaxAttempts(value?: number) {
    return Math.min(
      Math.max(value ?? DEFAULT_MAX_ATTEMPTS, 1),
      MAX_MAX_ATTEMPTS,
    );
  }

  private resolveTimeoutMs(value?: number) {
    return Math.min(
      Math.max(value ?? DEFAULT_NODE_TIMEOUT_MS, 1_000),
      MAX_NODE_TIMEOUT_MS,
    );
  }

  private resolveNodeTimeoutMs(node: WorkflowNode, fallback: number) {
    const configured = this.optionalNumber(node.config.timeoutMs);
    return this.resolveTimeoutMs(configured ?? fallback);
  }

  private resolveNodeQuery(
    node: WorkflowNode,
    runtimeInput: Record<string, unknown>,
    upstream: Array<{
      source: string;
      branch: string | null;
      output: unknown;
    }>,
  ) {
    const direct = node.config.query;
    if (typeof direct === 'string' && direct.trim()) {
      return direct.trim();
    }
    const queryKey =
      typeof node.config.queryKey === 'string'
        ? node.config.queryKey.trim()
        : '';
    if (queryKey) {
      const value = this.resolvePath(
        {
          ...runtimeInput,
          runtime: runtimeInput,
          upstream,
        },
        queryKey,
      );
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
    const fallback =
      runtimeInput.query ?? runtimeInput.question ?? runtimeInput.input;
    return typeof fallback === 'string' ? fallback.trim() : '';
  }

  private nodeContext(input: {
    upstream: Array<{
      source: string;
      branch: string | null;
      output: unknown;
    }>;
    runtimeInput: Record<string, unknown>;
  }) {
    return {
      ...input.runtimeInput,
      runtime: input.runtimeInput,
      upstream: input.upstream,
    };
  }

  private edgeMatchesBranch(
    edge: WorkflowGraph['edges'][number],
    source: NodeState,
  ) {
    if (source.node.type !== 'condition') return true;
    const marker = String(edge.condition ?? edge.label ?? '')
      .trim()
      .toLowerCase()
      .replace(/^(?:branch|when):/, '');
    if (!marker || marker === 'default') return true;
    const matched = Boolean(
      this.isRecord(source.internalOutput) &&
        source.internalOutput.matched,
    );
    if (
      ['true', 'yes', 'pass', '是', '真'].includes(marker)
    ) {
      return matched;
    }
    if (
      ['false', 'no', 'fail', '否', '假'].includes(marker)
    ) {
      return !matched;
    }
    return this.evaluateCondition(marker, source.internalOutput);
  }

  private evaluateCondition(expression: string, input: unknown) {
    const normalized = expression.trim();
    if (!normalized || normalized === 'always') return true;
    if (normalized.startsWith('contains:')) {
      return this.serialize(input).includes(
        normalized.slice('contains:'.length),
      );
    }
    if (normalized.startsWith('equals:')) {
      return (
        this.serialize(input) ===
        normalized.slice('equals:'.length)
      );
    }
    if (normalized.startsWith('truthy:')) {
      return Boolean(
        this.resolvePath(
          input,
          normalized.slice('truthy:'.length),
        ),
      );
    }
    return false;
  }

  private renderPrompt(
    content: string,
    variables: Record<string, unknown>,
  ) {
    const missing: string[] = [];
    const rendered = content.replace(
      /\{\{\s*([\w.-]+)\s*\}\}/g,
      (_match, key: string) => {
        const value = this.resolvePath(variables, key);
        if (
          value === undefined ||
          value === null ||
          (typeof value === 'string' && value.trim() === '')
        ) {
          missing.push(key);
          return '';
        }
        return typeof value === 'string'
          ? value
          : JSON.stringify(value);
      },
    );
    if (missing.length) {
      throw new WorkflowRuntimeError(
        'PROMPT_VARIABLE_MISSING',
        false,
      );
    }
    return rendered;
  }

  private resolvePath(input: unknown, path: string): unknown {
    if (!path) return input;
    return path.split('.').reduce<unknown>((current, segment) => {
      if (Array.isArray(current)) {
        const index = Number(segment);
        return Number.isInteger(index) ? current[index] : undefined;
      }
      if (
        current &&
        typeof current === 'object' &&
        Object.prototype.hasOwnProperty.call(current, segment)
      ) {
        return (current as Record<string, unknown>)[segment];
      }
      return undefined;
    }, input);
  }

  private buildLlmInput(
    node: WorkflowNode,
    runtimeInput: Record<string, unknown>,
    upstream: Array<{
      source: string;
      branch: string | null;
      output: unknown;
    }>,
  ) {
    const configured =
      typeof node.config.input === 'string'
        ? node.config.input.trim()
        : '';
    if (configured) return configured;
    const inputKey =
      typeof node.config.inputKey === 'string'
        ? node.config.inputKey.trim()
        : '';
    if (inputKey) {
      const value = this.resolvePath(
        {
          ...runtimeInput,
          runtime: runtimeInput,
          upstream,
        },
        inputKey,
      );
      if (typeof value === 'string') return value;
      if (value !== undefined) return JSON.stringify(value);
    }
    const texts = upstream
      .map((item) =>
        this.isRecord(item.output) &&
        typeof item.output.text === 'string'
          ? item.output.text
          : '',
      )
      .filter(Boolean);
    if (texts.length) return texts.join('\n\n');
    const query =
      runtimeInput.query ??
      runtimeInput.question ??
      runtimeInput.input;
    if (typeof query === 'string' && query.trim()) {
      return query.trim();
    }
    return this.serialize(upstream);
  }

  private providerOutputText(output: unknown) {
    if (typeof output === 'string') return output;
    if (this.isRecord(output)) {
      if (typeof output.text === 'string') return output.text;
      if (typeof output.content === 'string') return output.content;
    }
    return this.serialize(output);
  }

  private safeRagSource(value: unknown) {
    if (!this.isRecord(value)) return { value };
    return {
      id: value.id,
      knowledgeBaseId: value.knowledgeBaseId,
      knowledgeFileId: value.knowledgeFileId,
      chunkIndex: value.chunkIndex,
      fileName: value.fileName,
      score: value.score,
      content: value.content,
    };
  }

  private optionalNumber(value: unknown) {
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value)
    );
  }

  private serialize(value: unknown) {
    return JSON.stringify(value) ?? '';
  }

  private normalizeRuntimeError(
    error: unknown,
    fallback = 'WORKFLOW_NODE_FAILED',
  ) {
    if (error instanceof WorkflowRuntimeError) return error;
    if (error instanceof AiProviderRequestError) {
      return new WorkflowRuntimeError(
        error.classification,
        error.retryable,
        error.httpStatus,
      );
    }
    if (
      error instanceof Error &&
      (error.name === 'AbortError' ||
        error.message.toLowerCase().includes('timed out') ||
        error.message.toLowerCase().includes('timeout'))
    ) {
      return new WorkflowRuntimeError(
        'WORKFLOW_NODE_TIMEOUT',
        true,
      );
    }
    return new WorkflowRuntimeError(fallback, false);
  }

  private toExecutionError(error: unknown) {
    if (error instanceof WorkflowExecutionError) return error;
    return new WorkflowExecutionError(
      this.normalizeRuntimeError(error),
      {
        nodeResults: [],
        providerCalls: [],
        totalCostAmount: 0,
      },
    );
  }

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number) {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new WorkflowRuntimeError(
              'WORKFLOW_NODE_TIMEOUT',
              true,
            ),
          ),
        timeoutMs,
      );
    });
    return Promise.race([promise, timeout]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  private delay(ms: number) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
  }
}
