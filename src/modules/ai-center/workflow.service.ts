import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, Workflow } from '@prisma/client';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import {
  CloneWorkflowDto,
  CreateWorkflowDto,
  ListWorkflowsDto,
  RestoreWorkflowVersionDto,
  SaveWorkflowDraftDto,
  SubmitWorkflowRunDto,
  TestWorkflowNodeDto,
  TestRunWorkflowDto,
  UpdateWorkflowDto,
  ValidateWorkflowDto,
} from './dto/workflow.dto';
import {
  diffWorkflowGraphs,
  normalizeWorkflowGraph,
  validateWorkflowGraph,
  WorkflowGraph,
  WorkflowValidationIssue,
  WorkflowValidationResult,
} from './workflow-graph';
import { presentWorkflowRun } from './workflow-run.presenter';
import { WorkflowRuntimeService } from './workflow-runtime.service';
import {
  findWorkflowTemplate,
  listWorkflowTemplates,
} from './workflow-templates';

const EMPTY_GRAPH: WorkflowGraph = { nodes: [], edges: [] };
const MAX_NODE_TEST_JSON_BYTES = 64 * 1024;
const MAX_NODE_TEST_JSON_DEPTH = 20;
const WORKFLOW_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

interface NodeTestUpstreamItem {
  source: string;
  branch: string | null;
  output: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  );
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'undefined';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries
    .map(
      ([key, child]) =>
        `${JSON.stringify(key)}:${stableJson(child)}`,
    )
    .join(',')}}`;
}

function jsonDepth(value: unknown, current = 0): number {
  if (current > MAX_NODE_TEST_JSON_DEPTH + 1) return current;
  if (Array.isArray(value)) {
    return value.reduce<number>(
      (depth, item) => Math.max(depth, jsonDepth(item, current + 1)),
      current + 1,
    );
  }
  if (isRecord(value)) {
    return Object.values(value).reduce<number>(
      (depth, child) =>
        Math.max(depth, jsonDepth(child, current + 1)),
      current + 1,
    );
  }
  return current;
}

function graphStructureSignature(graph: WorkflowGraph) {
  return stableJson({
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
  });
}

@Injectable()
export class WorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly runtime?: WorkflowRuntimeService,
  ) {}

  async list(query: ListWorkflowsDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where: Prisma.WorkflowWhereInput = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      status: query.status,
      ...(query.search
        ? {
            OR: [
              {
                workflowKey: {
                  contains: query.search,
                  mode: Prisma.QueryMode.insensitive,
                },
              },
              {
                name: {
                  contains: query.search,
                  mode: Prisma.QueryMode.insensitive,
                },
              },
              {
                description: {
                  contains: query.search,
                  mode: Prisma.QueryMode.insensitive,
                },
              },
            ],
          }
        : {}),
    });
    const [items, total] = await Promise.all([
      this.prisma.workflow.findMany({
        where,
        skip,
        take,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.workflow.count({ where }),
    ]);
    return {
      items,
      total,
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 20),
      hasMore: skip + items.length < total,
    };
  }

  listTemplates() {
    return listWorkflowTemplates();
  }

  async detail(id: string, tenantContext?: TenantContext) {
    const workflow = await this.findWorkflow(id, tenantContext);
    const [versions, testRuns, draft] = await Promise.all([
      this.prisma.workflowVersion.findMany({
        where: { workflowId: id },
        orderBy: { version: 'desc' },
      }),
      this.prisma.workflowTestRun.findMany({
        where: { workflowId: id },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.workflowVersion.findUnique({
        where: {
          workflowId_version: {
            workflowId: id,
            version: workflow.draftVersion,
          },
        },
      }),
    ]);
    return {
      workflow,
      draft,
      versions,
      testRuns: testRuns.map(presentWorkflowRun),
    };
  }

  async create(body: CreateWorkflowDto, tenantContext?: TenantContext) {
    const scope = this.resolveWriteScope(body, tenantContext);
    await this.ensureAppTenant(scope.appId, scope.tenantId);
    const template = body.templateKey
      ? findWorkflowTemplate(body.templateKey)
      : undefined;
    if (body.templateKey && !template) {
      throw new BadRequestException({
        code: 'WORKFLOW_TEMPLATE_NOT_FOUND',
        message: `Workflow template ${body.templateKey} was not found`,
      });
    }
    if (template && body.graph) {
      throw new BadRequestException({
        code: 'WORKFLOW_TEMPLATE_GRAPH_CONFLICT',
        message:
          'A custom graph cannot be provided when creating from a template',
      });
    }

    const explicitKey = body.workflowKey?.trim() ?? '';
    let workflowKey = explicitKey;
    const name = body.name?.trim() || template?.defaultName || '';
    const description =
      body.description !== undefined
        ? body.description
        : template?.defaultDescription;

    if (!template) {
      if (!workflowKey) {
        throw new BadRequestException(
          'workflowKey is required when templateKey is not provided',
        );
      }
      if (!name) {
        throw new BadRequestException(
          'name is required when templateKey is not provided',
        );
      }
      await this.ensureUniqueKey(
        scope.appId,
        scope.tenantId,
        workflowKey,
      );
    } else if (explicitKey) {
      await this.ensureUniqueKey(
        scope.appId,
        scope.tenantId,
        workflowKey,
      );
    } else {
      workflowKey = await this.allocateTemplateWorkflowKey(
        scope.appId,
        scope.tenantId,
        template.key,
      );
    }

    const graph = normalizeWorkflowGraph(
      template ? template.graph : (body.graph ?? EMPTY_GRAPH),
    );
    const validation = validateWorkflowGraph(graph);
    const attempts = template && !explicitKey ? 3 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (template && !explicitKey && attempt > 0) {
        workflowKey = await this.allocateTemplateWorkflowKey(
          scope.appId,
          scope.tenantId,
          template.key,
        );
      }
      try {
        return await this.prisma.$transaction(async (tx) => {
          const workflow = await tx.workflow.create({
            data: {
              appId: scope.appId,
              tenantId: scope.tenantId,
              workflowKey,
              name,
              description: description ?? null,
              createdBy: tenantContext?.userId ?? null,
              updatedBy: tenantContext?.userId ?? null,
            },
          });
          const draft = await tx.workflowVersion.create({
            data: {
              workflowId: workflow.id,
              version: 1,
              status: 'draft',
              graph: graph as never,
              validation: validation as never,
              createdBy: tenantContext?.userId ?? null,
            },
          });
          await this.writeAudit(
            tx,
            tenantContext,
            workflow,
            'ai.workflow.create',
            {
              workflowKey: workflow.workflowKey,
              version: draft.version,
              ...(template ? { templateKey: template.key } : {}),
            },
          );
          return { workflow, draft, validation };
        });
      } catch (error) {
        if (!this.isUniqueConstraintError(error)) throw error;
        if (attempt < attempts - 1) continue;
        throw new ConflictException(
          'Workflow key already exists in this scope',
        );
      }
    }
    throw new ConflictException(
      'Unable to allocate a unique workflow key from template',
    );
  }

  async update(
    id: string,
    body: UpdateWorkflowDto,
    tenantContext?: TenantContext,
  ) {
    const current = await this.findWorkflow(id, tenantContext);
    if (current.status === 'archived' && body.status !== 'disabled') {
      throw new BadRequestException('Archived workflow cannot be modified');
    }
    if (
      body.status === 'active' &&
      !current.publishedVersion
    ) {
      throw new BadRequestException('Publish a workflow version before activating it');
    }
    const updated = await this.prisma.workflow.update({
      where: { id },
      data: {
        ...omitUndefined({
          name: body.name,
          description: body.description,
          status: body.status,
        }),
        updatedBy: tenantContext?.userId ?? null,
      },
    });
    await this.writeAudit(
      this.prisma,
      tenantContext,
      updated,
      'ai.workflow.update',
      {
        before: this.workflowAuditSnapshot(current),
        after: this.workflowAuditSnapshot(updated),
      },
    );
    return updated;
  }

  async saveDraft(
    id: string,
    body: SaveWorkflowDraftDto,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.findWorkflow(id, tenantContext);
    if (workflow.status === 'archived') {
      throw new BadRequestException('Archived workflow cannot be edited');
    }
    const graph = normalizeWorkflowGraph(body.graph);
    const validation = validateWorkflowGraph(graph);
    return this.prisma.$transaction(async (tx) => {
      const draft = await tx.workflowVersion.upsert({
        where: {
          workflowId_version: {
            workflowId: workflow.id,
            version: workflow.draftVersion,
          },
        },
        create: {
          workflowId: workflow.id,
          version: workflow.draftVersion,
          status: 'draft',
          graph: graph as never,
          validation: validation as never,
          changeSummary: body.changeSummary ?? null,
          createdBy: tenantContext?.userId ?? null,
        },
        update: {
          graph: graph as never,
          validation: validation as never,
          ...(body.changeSummary !== undefined
            ? { changeSummary: body.changeSummary }
            : {}),
        },
      });
      await tx.workflow.update({
        where: { id: workflow.id },
        data: { updatedBy: tenantContext?.userId ?? null },
      });
      await this.writeAudit(
        tx,
        tenantContext,
        workflow,
        'ai.workflow.draft.save',
        {
          version: draft.version,
          nodeCount: graph.nodes.length,
          edgeCount: graph.edges.length,
          valid: validation.valid,
          changeSummary: body.changeSummary ?? null,
        },
      );
      return { draft, validation };
    });
  }

  async validate(
    id: string,
    body: ValidateWorkflowDto,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.findWorkflow(id, tenantContext);
    const graph = body.graph
      ? normalizeWorkflowGraph(body.graph)
      : await this.loadDraftGraph(workflow);
    return this.validateWithBindings(graph, workflow);
  }

  async publish(
    id: string,
    changeSummary: string | undefined,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.findWorkflow(id, tenantContext);
    if (workflow.status === 'archived') {
      throw new BadRequestException('Archived workflow cannot be published');
    }
    const draft = await this.loadDraft(workflow);
    const graph = normalizeWorkflowGraph(draft.graph);
    const validation = await this.validateWithBindings(graph, workflow);
    if (!validation.valid) {
      throw new BadRequestException({
        message: 'Workflow has blocking validation errors',
        code: 'WORKFLOW_PUBLISH_BLOCKED',
        validation,
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.workflowVersion.updateMany({
        where: { id: draft.id, status: 'draft' },
        data: {
          status: 'published',
          validation: validation as never,
          ...(changeSummary ? { changeSummary } : {}),
          publishedBy: tenantContext?.userId ?? null,
          publishedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException('Workflow draft was published by another request');
      }
      const published = await tx.workflowVersion.findUniqueOrThrow({
        where: { id: draft.id },
      });
      const nextDraft = await tx.workflowVersion.create({
        data: {
          workflowId: workflow.id,
          version: published.version + 1,
          status: 'draft',
          graph: graph as never,
          validation: validation as never,
          changeSummary: 'Created after publishing the previous version',
          createdBy: tenantContext?.userId ?? null,
        },
      });
      const updatedWorkflow = await tx.workflow.update({
        where: { id: workflow.id },
        data: {
          status: 'active',
          publishedVersion: published.version,
          draftVersion: nextDraft.version,
          updatedBy: tenantContext?.userId ?? null,
        },
      });
      await this.writeAudit(
        tx,
        tenantContext,
        updatedWorkflow,
        'ai.workflow.publish',
        {
          version: published.version,
          nextDraftVersion: nextDraft.version,
          nodeCount: graph.nodes.length,
          edgeCount: graph.edges.length,
          warningCount: validation.warnings.length,
        },
      );
      return {
        workflow: updatedWorkflow,
        published,
        nextDraft,
        validation,
      };
    });
  }

  async clone(
    id: string,
    body: CloneWorkflowDto,
    tenantContext?: TenantContext,
  ) {
    const source = await this.findWorkflow(id, tenantContext);
    await this.ensureUniqueKey(
      source.appId,
      source.tenantId,
      body.workflowKey,
    );
    const draft = await this.loadDraft(source);
    const graph = normalizeWorkflowGraph(draft.graph);
    const validation = validateWorkflowGraph(graph);
    return this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.create({
        data: {
          appId: source.appId,
          tenantId: source.tenantId,
          workflowKey: body.workflowKey,
          name: body.name ?? `${source.name} Copy`,
          description: source.description,
          createdBy: tenantContext?.userId ?? null,
          updatedBy: tenantContext?.userId ?? null,
        },
      });
      const clonedDraft = await tx.workflowVersion.create({
        data: {
          workflowId: workflow.id,
          version: 1,
          status: 'draft',
          graph: graph as never,
          validation: validation as never,
          changeSummary: `Cloned from ${source.workflowKey} v${draft.version}`,
          createdBy: tenantContext?.userId ?? null,
        },
      });
      await this.writeAudit(tx, tenantContext, workflow, 'ai.workflow.clone', {
        sourceWorkflowId: source.id,
        sourceVersion: draft.version,
        workflowKey: workflow.workflowKey,
      });
      return { workflow, draft: clonedDraft, validation };
    });
  }

  async restoreVersion(
    id: string,
    body: RestoreWorkflowVersionDto,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.findWorkflow(id, tenantContext);
    if (workflow.status === 'archived') {
      throw new BadRequestException('Archived workflow cannot be edited');
    }
    const source = await this.prisma.workflowVersion.findUnique({
      where: {
        workflowId_version: {
          workflowId: workflow.id,
          version: body.version,
        },
      },
    });
    if (!source) throw new NotFoundException('Workflow version not found');
    const graph = normalizeWorkflowGraph(source.graph);
    const validation = validateWorkflowGraph(graph);
    return this.prisma.$transaction(async (tx) => {
      const draft = await tx.workflowVersion.upsert({
        where: {
          workflowId_version: {
            workflowId: workflow.id,
            version: workflow.draftVersion,
          },
        },
        create: {
          workflowId: workflow.id,
          version: workflow.draftVersion,
          status: 'draft',
          graph: graph as never,
          validation: validation as never,
          changeSummary:
            body.changeSummary ??
            `Restored graph from version ${source.version}`,
          createdBy: tenantContext?.userId ?? null,
        },
        update: {
          graph: graph as never,
          validation: validation as never,
          changeSummary:
            body.changeSummary ??
            `Restored graph from version ${source.version}`,
        },
      });
      await tx.workflow.update({
        where: { id: workflow.id },
        data: { updatedBy: tenantContext?.userId ?? null },
      });
      await this.writeAudit(
        tx,
        tenantContext,
        workflow,
        'ai.workflow.version.restore',
        {
          sourceVersion: source.version,
          draftVersion: draft.version,
        },
      );
      return { draft, validation, sourceVersion: source.version };
    });
  }

  async diff(
    id: string,
    fromVersion: number,
    toVersion: number,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.findWorkflow(id, tenantContext);
    const versions = await this.prisma.workflowVersion.findMany({
      where: {
        workflowId: workflow.id,
        version: { in: [fromVersion, toVersion] },
      },
    });
    const from = versions.find((version) => version.version === fromVersion);
    const to = versions.find((version) => version.version === toVersion);
    if (!from || !to) throw new NotFoundException('Workflow version not found');
    return {
      workflowId: workflow.id,
      from: { version: from.version, status: from.status },
      to: { version: to.version, status: to.status },
      diff: diffWorkflowGraphs(from.graph, to.graph),
    };
  }

  async testRun(
    id: string,
    body: TestRunWorkflowDto,
    tenantContext?: TenantContext,
    idempotencyKey?: string,
  ) {
    const workflow = await this.findWorkflow(id, tenantContext);
    const version = body.version
      ? await this.prisma.workflowVersion.findUnique({
          where: {
            workflowId_version: {
              workflowId: workflow.id,
              version: body.version,
            },
          },
        })
      : await this.loadDraft(workflow);
    if (!version) throw new NotFoundException('Workflow version not found');
    const graph = normalizeWorkflowGraph(body.graph ?? version.graph);
    const validationWorkflow =
      body.mode === 'live' && body.tenantId
        ? { ...workflow, tenantId: body.tenantId }
        : workflow;
    const validation = await this.validateWithBindings(
      graph,
      validationWorkflow,
    );
    const startedAt = Date.now();
    if (!validation.valid) {
      const run = await this.prisma.workflowTestRun.create({
        data: {
          workflowId: workflow.id,
          workflowVersionId: version.id,
          appId: workflow.appId,
          tenantId: body.tenantId ?? workflow.tenantId ?? null,
          mode: 'live',
          input: (body.input ?? {}) as never,
          output: { validation } as never,
          status: 'blocked',
          latencyMs: Date.now() - startedAt,
          errorMessage: 'Workflow has blocking validation errors',
          createdBy: tenantContext?.userId ?? null,
        },
      });
      return {
        runId: run.id,
        ok: false,
        status: 'blocked',
        version: version.version,
        validation,
        nodeResults: [],
        finalOutput: null,
      };
    }

    if (body.mode === 'live') {
      if (!this.runtime) {
        throw new ServiceUnavailableException(
          'Workflow live runtime is unavailable',
        );
      }
      return this.runtime.execute({
        workflow,
        version,
        graph,
        validation,
        input: body.input ?? {},
        tenantContext,
        idempotencyKey: idempotencyKey ?? body.idempotencyKey,
        tenantId: body.tenantId,
        featureKey: body.featureKey,
        maxAttempts: body.maxAttempts,
        timeoutMs: body.timeoutMs,
      });
    }

    const simulation = this.simulateGraph(
      graph,
      validation.topologicalOrder,
      body.input ?? {},
    );
    const latencyMs = Math.max(
      1,
      simulation.nodeResults.reduce(
        (total, result) => total + result.latencyMs,
        0,
      ),
    );
    const run = await this.prisma.workflowTestRun.create({
      data: {
        workflowId: workflow.id,
        workflowVersionId: version.id,
        appId: workflow.appId,
        tenantId: workflow.tenantId ?? null,
        mode: 'dry-run',
        input: (body.input ?? {}) as never,
        output: {
          finalOutput: simulation.finalOutput,
          nodeResults: simulation.nodeResults,
          validation,
        } as never,
        status: 'succeeded',
        latencyMs,
        createdBy: tenantContext?.userId ?? null,
      },
    });
    await this.writeAudit(
      this.prisma,
      tenantContext,
      workflow,
      'ai.workflow.test-run',
      {
        runId: run.id,
        version: version.version,
        nodeCount: graph.nodes.length,
        latencyMs,
      },
    );
    return {
      runId: run.id,
      ok: true,
      mode: 'dry-run',
      status: 'succeeded',
      version: version.version,
      validation,
      ...simulation,
      latencyMs,
    };
  }

  async testNode(
    id: string,
    body: TestWorkflowNodeDto,
    tenantContext?: TenantContext,
    idempotencyKey?: string,
  ) {
    const workflow = await this.findWorkflow(id, tenantContext);
    if (workflow.status === 'archived') {
      throw new BadRequestException({
        code: 'WORKFLOW_ARCHIVED',
        message: 'Archived workflow cannot be tested',
      });
    }
    await this.assertNodeTestTenantScope(
      workflow,
      body.tenantId,
      tenantContext,
    );
    const nodeKey = body.nodeKey?.trim() ?? '';
    if (!nodeKey || !WORKFLOW_KEY_PATTERN.test(nodeKey)) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_KEY_INVALID',
        message: 'nodeKey is invalid',
      });
    }
    const timeoutMs = body.timeoutMs ?? 30_000;
    if (
      !Number.isInteger(timeoutMs) ||
      timeoutMs < 1_000 ||
      timeoutMs > 60_000
    ) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_TEST_TIMEOUT_INVALID',
        message: 'timeoutMs must be an integer between 1000 and 60000',
      });
    }
    const maxAttempts = body.maxAttempts ?? 1;
    if (
      !Number.isInteger(maxAttempts) ||
      maxAttempts < 1 ||
      maxAttempts > 3
    ) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_TEST_ATTEMPTS_INVALID',
        message: 'maxAttempts must be an integer between 1 and 3',
      });
    }
    if (body.input !== undefined && !isRecord(body.input)) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_TEST_INPUT_INVALID',
        message: 'input must be a JSON object',
      });
    }
    if (
      body.mockContext !== undefined &&
      !isRecord(body.mockContext)
    ) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_TEST_CONTEXT_INVALID',
        message: 'mockContext must be a JSON object',
      });
    }
    const input = body.input ?? {};
    this.assertNodeTestJsonLimit(input, 'input');
    if (body.mockContext !== undefined) {
      this.assertNodeTestJsonLimit(body.mockContext, 'mockContext');
    }

    const draft = await this.loadDraft(workflow);
    const draftGraph = normalizeWorkflowGraph(draft.graph);
    const graph = body.graph
      ? normalizeWorkflowGraph(body.graph)
      : draftGraph;
    const validation = validateWorkflowGraph(graph);
    if (!validation.valid) {
      throw new BadRequestException({
        code: 'WORKFLOW_GRAPH_INVALID',
        message: 'Workflow graph is invalid for node testing',
        validation,
      });
    }

    let version = draft;
    if (
      body.graph &&
      graphStructureSignature(graph) !==
        graphStructureSignature(draftGraph)
    ) {
      const candidateSignature = graphStructureSignature(graph);
      const versions = await this.prisma.workflowVersion.findMany({
        where: { workflowId: workflow.id },
      });
      const matched = versions.find(
        (item) =>
          graphStructureSignature(
            normalizeWorkflowGraph(item.graph),
          ) === candidateSignature,
      );
      if (!matched) {
        throw new BadRequestException({
          code: 'WORKFLOW_NODE_TEST_GRAPH_UNSAVED',
          message:
            '单节点测试仅支持当前草稿或已保存版本的结构，请先保存草稿后再测试。',
        });
      }
      version = matched;
    }

    const node = graph.nodes.find((item) => item.id === nodeKey);
    if (!node) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_NOT_FOUND',
        message: `节点 ${nodeKey} 不存在于当前工作流图中`,
      });
    }
    if (node.enabled === false) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_DISABLED',
        message: `节点 ${nodeKey} 已停用，无法执行单节点测试`,
      });
    }
    const upstream = this.resolveNodeTestUpstream(
      node,
      graph,
      body.mockContext,
    );
    const mode = body.mode ?? 'dry-run';
    if (node.type === 'rag' || node.type === 'llm') {
      if (mode !== 'live') {
        throw new BadRequestException({
          code: 'WORKFLOW_NODE_TEST_LIVE_REQUIRED',
          message:
            '该节点需要调用 RAG 或 AI Provider。请开启 Live 测试；Live 测试会预占配额、写入调用日志并记录审计，不能绕过。',
        });
      }
      if (!this.runtime) {
        throw new ServiceUnavailableException({
          code: 'WORKFLOW_NODE_TEST_LIVE_UNAVAILABLE',
          message: 'Workflow live runtime is unavailable',
        });
      }
      return this.runtime.testNode({
        workflow,
        version,
        graph,
        node,
        input,
        upstream,
        tenantContext,
        idempotencyKey: idempotencyKey || body.idempotencyKey,
        tenantId: body.tenantId,
        featureKey: body.featureKey,
        maxAttempts,
        timeoutMs,
      });
    }

    const startedAt = Date.now();
    const output = this.simulateNode(
      node,
      this.nodeTestSimulationInput(node, input, upstream),
    );
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const result = {
      ok: true,
      mode: 'dry-run' as const,
      status: 'succeeded' as const,
      nodeKey: node.id,
      nodeId: node.id,
      nodeType: node.type,
      title: node.title,
      output,
      latencyMs,
      providerCalls: [],
      totalCostAmount: 0,
    };
    await this.writeAudit(
      this.prisma,
      tenantContext,
      workflow,
      'ai.workflow.test-node',
      {
        nodeKey: node.id,
        nodeType: node.type,
        version: version.version,
        mode: 'dry-run',
        status: 'succeeded',
        latencyMs,
        upstreamCount: upstream.length,
      },
    );
    return result;
  }

  async prepareLiveRun(
    id: string,
    body: SubmitWorkflowRunDto,
    tenantContext?: TenantContext,
  ) {
    if (body.mode && body.mode !== 'live') {
      throw new BadRequestException(
        'Async workflow runs only support live mode',
      );
    }
    const workflow = await this.findWorkflow(id, tenantContext);
    if (
      workflow.status === 'archived' ||
      workflow.status === 'disabled'
    ) {
      throw new BadRequestException({
        code: 'WORKFLOW_NOT_RUNNABLE',
        message: 'Archived or disabled workflows cannot start live runs',
      });
    }
    const version = body.version
      ? await this.prisma.workflowVersion.findUnique({
          where: {
            workflowId_version: {
              workflowId: workflow.id,
              version: body.version,
            },
          },
        })
      : await this.loadDraft(workflow);
    if (!version) throw new NotFoundException('Workflow version not found');

    const tenantId = (body.tenantId ?? workflow.tenantId ?? '').trim();
    if (!tenantId) {
      throw new BadRequestException({
        code: 'WORKFLOW_TENANT_REQUIRED',
        message:
          'tenantId is required for live execution of an app-wide workflow',
      });
    }
    if (workflow.tenantId && workflow.tenantId !== tenantId) {
      throw new ForbiddenException(
        'Workflow is outside the requested tenant',
      );
    }
    if (!tenantContext?.isSuperAdmin) {
      if (
        !tenantContext?.appId ||
        tenantContext.appId !== workflow.appId
      ) {
        throw new ForbiddenException(
          'Workflow is outside current app context',
        );
      }
      if (
        !tenantContext.isAppScope &&
        !tenantContext.isPlatform &&
        tenantContext.tenantId !== tenantId
      ) {
        throw new ForbiddenException(
          'Workflow target tenant is outside current context',
        );
      }
      if (
        tenantContext.isPlatform &&
        tenantContext.tenantId &&
        tenantContext.tenantId !== tenantId
      ) {
        throw new ForbiddenException(
          'Workflow target tenant is outside current context',
        );
      }
    }
    await this.ensureAppTenant(workflow.appId, tenantId);

    const graph = normalizeWorkflowGraph(body.graph ?? version.graph);
    const validation = await this.validateWithBindings(graph, {
      ...workflow,
      tenantId,
    });
    return {
      workflow,
      version,
      graph,
      validation,
      tenantId,
    };
  }

  private async findWorkflow(id: string, tenantContext?: TenantContext) {
    const workflow = await this.prisma.workflow.findUnique({ where: { id } });
    if (!workflow) throw new NotFoundException('Workflow not found');
    assertTenantScopedAccess(workflow, tenantContext);
    return workflow;
  }

  private resolveWriteScope(
    input: { appId?: string; tenantId?: string },
    tenantContext?: TenantContext,
  ) {
    const scope = tenantScopedQuery(input, tenantContext);
    const appId = scope.appId ?? tenantContext?.appId;
    if (!appId) {
      throw new BadRequestException('appId is required for a workflow');
    }
    const tenantId =
      scope.tenantId !== undefined
        ? scope.tenantId
        : tenantContext?.tenantId ?? null;
    return { appId, tenantId: tenantId ?? null };
  }

  private async ensureAppTenant(appId: string, tenantId: string | null) {
    const app = await this.prisma.app.findUnique({ where: { id: appId } });
    if (!app || app.status !== 'active') {
      throw new BadRequestException('Active app not found');
    }
    if (!tenantId) return;
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, appId, deletedAt: null },
    });
    if (!tenant || tenant.status !== 'active') {
      throw new BadRequestException('Active tenant not found in app');
    }
  }

  private async ensureUniqueKey(
    appId: string,
    tenantId: string | null,
    workflowKey: string,
  ) {
    const existing = await this.prisma.workflow.findFirst({
      where: { appId, tenantId, workflowKey },
    });
    if (existing) {
      throw new ConflictException('Workflow key already exists in this scope');
    }
  }

  private async allocateTemplateWorkflowKey(
    appId: string,
    tenantId: string | null,
    baseKey: string,
  ) {
    const base = (baseKey.trim() || 'workflow').slice(0, 72);
    for (let index = 1; index <= 100; index += 1) {
      const candidate = index === 1 ? base : `${base}-${index}`;
      const existing = await this.prisma.workflow.findFirst({
        where: { appId, tenantId, workflowKey: candidate },
        select: { id: true },
      });
      if (!existing) return candidate;
    }
    throw new ConflictException(
      'Unable to allocate a unique workflow key from template',
    );
  }

  private isUniqueConstraintError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: unknown }).code === 'P2002',
    );
  }

  private async assertNodeTestTenantScope(
    workflow: Workflow,
    tenantId: string | undefined,
    tenantContext?: TenantContext,
  ) {
    const requested = tenantId?.trim() ?? '';
    if (!requested) return;
    if (workflow.tenantId && workflow.tenantId !== requested) {
      throw new ForbiddenException(
        'Workflow is outside the requested tenant',
      );
    }
    if (!tenantContext?.isSuperAdmin) {
      if (
        !tenantContext?.appId ||
        tenantContext.appId !== workflow.appId
      ) {
        throw new ForbiddenException(
          'Workflow is outside current app context',
        );
      }
      if (
        !tenantContext.isAppScope &&
        !tenantContext.isPlatform &&
        tenantContext.tenantId !== requested
      ) {
        throw new ForbiddenException(
          'Workflow target tenant is outside current context',
        );
      }
      if (
        tenantContext.isPlatform &&
        tenantContext.tenantId &&
        tenantContext.tenantId !== requested
      ) {
        throw new ForbiddenException(
          'Workflow target tenant is outside current context',
        );
      }
    }
    if (!workflow.tenantId) {
      await this.ensureAppTenant(workflow.appId, requested);
    }
  }

  private assertNodeTestJsonLimit(value: unknown, label: string) {
    let serialized = '';
    try {
      serialized = JSON.stringify(value) ?? '';
    } catch {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_TEST_INPUT_INVALID',
        message: `${label} must be serializable JSON`,
      });
    }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_NODE_TEST_JSON_BYTES) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_TEST_INPUT_TOO_LARGE',
        message: `${label} must not exceed ${MAX_NODE_TEST_JSON_BYTES / 1024}KB`,
      });
    }
    if (jsonDepth(value) > MAX_NODE_TEST_JSON_DEPTH) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_TEST_INPUT_TOO_DEEP',
        message: `${label} must not exceed ${MAX_NODE_TEST_JSON_DEPTH} nesting levels`,
      });
    }
  }

  private collectMockOutputs(mockContext?: Record<string, unknown>) {
    const outputs = new Map<
      string,
      { output: unknown; branch: string | null }
    >();
    if (!mockContext) return outputs;
    const candidates = [
      mockContext.upstream,
      mockContext.outputs,
      mockContext.nodeOutputs,
    ];
    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        for (const item of candidate) {
          if (!isRecord(item)) continue;
          const source = [
            item.source,
            item.nodeId,
            item.nodeKey,
            item.id,
          ]
            .find(
              (value): value is string =>
                typeof value === 'string' &&
                value.trim().length > 0,
            )
            ?.trim();
          if (!source) continue;
          const hasOutput = Object.prototype.hasOwnProperty.call(
            item,
            'output',
          );
          const branch =
            typeof item.branch === 'string'
              ? item.branch
              : typeof item.condition === 'string'
                ? item.condition
                : null;
          outputs.set(source, {
            output: hasOutput ? item.output : item,
            branch,
          });
        }
      } else if (isRecord(candidate)) {
        for (const [source, output] of Object.entries(candidate)) {
          outputs.set(source, { output, branch: null });
        }
      }
    }
    for (const [key, value] of Object.entries(mockContext)) {
      if (
        key === 'upstream' ||
        key === 'outputs' ||
        key === 'nodeOutputs'
      ) {
        continue;
      }
      if (!outputs.has(key)) {
        outputs.set(key, { output: value, branch: null });
      }
    }
    return outputs;
  }

  private resolveNodeTestUpstream(
    node: WorkflowGraph['nodes'][number],
    graph: WorkflowGraph,
    mockContext?: Record<string, unknown>,
  ): NodeTestUpstreamItem[] {
    const incoming = graph.edges.filter(
      (edge) => edge.target === node.id,
    );
    if (!incoming.length) return [];
    const outputs = this.collectMockOutputs(mockContext);
    const sources = [
      ...new Set(incoming.map((edge) => edge.source)),
    ];
    const missing = sources.filter((source) => !outputs.has(source));
    if (missing.length) {
      throw new BadRequestException({
        code: 'WORKFLOW_NODE_TEST_UPSTREAM_REQUIRED',
        message: `节点 ${node.id} 需要上游模拟输出：${missing.join('、')}。请在 mockContext.upstream 中为这些节点提供输出。`,
        details: { missingSources: missing },
      });
    }
    return incoming.map((edge) => {
      const entry = outputs.get(edge.source)!;
      return {
        source: edge.source,
        branch:
          entry.branch ?? edge.condition ?? edge.label ?? null,
        output: entry.output,
      };
    });
  }

  private nodeTestSimulationInput(
    node: WorkflowGraph['nodes'][number],
    input: Record<string, unknown>,
    upstream: NodeTestUpstreamItem[],
  ) {
    if (node.type === 'input') return input;
    if (node.type === 'aggregate' || node.type === 'output') {
      return upstream;
    }
    return {
      ...input,
      runtime: input,
      upstream,
    };
  }

  private async loadDraft(workflow: Workflow) {
    const draft = await this.prisma.workflowVersion.findUnique({
      where: {
        workflowId_version: {
          workflowId: workflow.id,
          version: workflow.draftVersion,
        },
      },
    });
    if (!draft || draft.status !== 'draft') {
      throw new ConflictException('Workflow draft version is missing');
    }
    return draft;
  }

  private async loadDraftGraph(workflow: Workflow) {
    return normalizeWorkflowGraph((await this.loadDraft(workflow)).graph);
  }

  private async validateWithBindings(
    graph: WorkflowGraph,
    workflow: Workflow,
  ): Promise<WorkflowValidationResult> {
    const validation = validateWorkflowGraph(graph);
    const errors = [...validation.errors];
    const warnings = [...validation.warnings];
    const enabledNodes = graph.nodes.filter((node) => node.enabled !== false);

    const promptKeys = [
      ...new Set(
        enabledNodes
          .filter((node) => node.type === 'prompt')
          .map((node) => String(node.config.promptKey ?? '').trim())
          .filter(Boolean),
      ),
    ];
    if (promptKeys.length) {
      const prompts = await this.prisma.prompt.findMany({
        where: {
          promptKey: { in: promptKeys },
          OR: [
            { appId: workflow.appId },
            { appId: null },
          ],
        },
      });
      for (const node of enabledNodes.filter((item) => item.type === 'prompt')) {
        const promptKey = String(node.config.promptKey ?? '').trim();
        if (!promptKey) continue;
        const prompt = prompts.find(
          (candidate) =>
            candidate.promptKey === promptKey &&
            candidate.appId === workflow.appId &&
            candidate.tenantId === workflow.tenantId,
        ) ??
          prompts.find(
            (candidate) =>
              candidate.promptKey === promptKey &&
              candidate.appId === workflow.appId &&
              candidate.tenantId === null,
          ) ??
          prompts.find(
            (candidate) =>
              candidate.promptKey === promptKey &&
              candidate.appId === null &&
              candidate.tenantId === null,
          );
        if (!prompt) {
          errors.push(
            this.validationIssue(
              'PROMPT_NOT_FOUND',
              `Prompt ${promptKey} is not available in this scope`,
              node.id,
            ),
          );
        } else if (prompt.status !== 'active') {
          errors.push(
            this.validationIssue(
              'PROMPT_DISABLED',
              `Prompt ${promptKey} is not active`,
              node.id,
            ),
          );
        }
      }
    }

    for (const node of enabledNodes.filter((item) => item.type === 'llm')) {
      const routeKey = String(node.config.routeKey ?? '').trim();
      const modelId = String(node.config.modelId ?? '').trim();
      if (routeKey) {
        const routes = await this.prisma.aiModelRoute.findMany({
          where: {
            routeKey,
            OR: [
              {
                appId: workflow.appId,
                tenantId: workflow.tenantId,
              },
              {
                appId: workflow.appId,
                tenantId: null,
              },
              {
                appId: null,
                tenantId: null,
              },
            ],
          },
        });
        if (!routes.length) {
          warnings.push(
            this.validationIssue(
              'ROUTE_NOT_FOUND',
              `AI route ${routeKey} is not configured; dry-run can still simulate this node`,
              node.id,
              'warning',
            ),
          );
        } else if (!routes.some((route) => route.status === 'active')) {
          errors.push(
            this.validationIssue(
              'ROUTE_DISABLED',
              `AI route ${routeKey} is disabled`,
              node.id,
            ),
          );
        }
      }
      if (modelId) {
        const model = await this.prisma.aiModel.findUnique({
          where: { id: modelId },
        });
        if (!model) {
          errors.push(
            this.validationIssue(
              'MODEL_NOT_FOUND',
              `AI model ${modelId} does not exist`,
              node.id,
            ),
          );
        } else if (model.status !== 'active') {
          errors.push(
            this.validationIssue(
              'MODEL_DISABLED',
              `AI model ${model.modelKey} is disabled`,
              node.id,
            ),
          );
        }
      }
    }

    for (const node of enabledNodes.filter((item) => item.type === 'rag')) {
      const knowledgeBaseId = String(node.config.knowledgeBaseId ?? '').trim();
      if (!knowledgeBaseId) continue;
      const knowledgeBase = await this.prisma.knowledgeBase.findFirst({
        where: {
          id: knowledgeBaseId,
          appId: workflow.appId,
          ...(workflow.tenantId
            ? {
                OR: [
                  { tenantId: workflow.tenantId },
                  { tenantId: null, visibility: 'public' },
                ],
              }
            : { tenantId: null }),
        },
      });
      if (!knowledgeBase) {
        errors.push(
          this.validationIssue(
            'KNOWLEDGE_BASE_NOT_FOUND',
            `Knowledge base ${knowledgeBaseId} is not available in this scope`,
            node.id,
          ),
        );
      }
    }

    return {
      ...validation,
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }

  private simulateGraph(
    graph: WorkflowGraph,
    order: string[],
    input: Record<string, unknown>,
  ) {
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const incoming = new Map<string, typeof graph.edges>();
    for (const edge of graph.edges) {
      const list = incoming.get(edge.target) ?? [];
      list.push(edge);
      incoming.set(edge.target, list);
    }
    const results = new Map<
      string,
      {
        nodeId: string;
        type: string;
        title: string;
        input: unknown;
        output: unknown;
        latencyMs: number;
        status: 'succeeded';
      }
    >();
    const nodeResults: Array<
      ReturnType<typeof this.toSimulationResult>
    > = [];
    for (const [index, nodeId] of order.entries()) {
      const node = nodes.get(nodeId);
      if (!node || node.enabled === false) continue;
      const upstream = (incoming.get(nodeId) ?? [])
        .map((edge) => ({
          source: edge.source,
          condition: edge.condition ?? edge.label ?? null,
          result: results.get(edge.source)?.output ?? null,
        }))
        .filter((item) => item.result !== null);
      const nodeInput =
        node.type === 'input' ? input : { upstream, runtime: input };
      const output = this.simulateNode(node, nodeInput);
      const latencyMs = 1 + ((index + node.type.length) % 7);
      const result = this.toSimulationResult(
        node,
        nodeInput,
        output,
        latencyMs,
      );
      results.set(nodeId, result);
      nodeResults.push(result);
    }
    const outputNode = graph.nodes
      .filter((node) => node.type === 'output' && node.enabled !== false)
      .at(-1);
    return {
      topologicalOrder: order,
      nodeResults,
      finalOutput: outputNode
        ? results.get(outputNode.id)?.output ?? null
        : null,
    };
  }

  private simulateNode(
    node: WorkflowGraph['nodes'][number],
    input: unknown,
  ): unknown {
    switch (node.type) {
      case 'input':
        return input;
      case 'rag':
        return {
          knowledgeBaseId: node.config.knowledgeBaseId ?? null,
          query: String(node.config.query ?? node.config.queryKey ?? ''),
          topK: Number(node.config.topK ?? 5),
          chunks: [
            {
              id: `${node.id}-chunk-1`,
              score: 0.92,
              content: 'Dry-run RAG chunk preview',
            },
          ],
        };
      case 'prompt':
        return {
          promptKey: node.config.promptKey ?? null,
          rendered:
            `[dry-run prompt:${String(node.config.promptKey ?? '')}] ` +
            JSON.stringify(input),
        };
      case 'llm':
        return {
          routeKey: node.config.routeKey ?? null,
          modelId: node.config.modelId ?? null,
          text:
            `[dry-run llm:${String(node.config.routeKey ?? node.config.modelId ?? '')}] ` +
            'Generated deterministic preview without provider cost.',
        };
      case 'condition': {
        const expression = String(node.config.expression ?? '').trim();
        const matched = this.evaluateCondition(expression, input);
        return {
          expression: expression || 'always',
          matched,
          branch: matched ? 'true' : 'false',
        };
      }
      case 'aggregate':
        return {
          outputKey: node.config.outputKey ?? 'aggregate',
          value: input,
        };
      case 'output':
        return {
          outputKey: node.config.outputKey ?? 'result',
          value: input,
        };
      default:
        return input;
    }
  }

  private evaluateCondition(expression: string, input: unknown) {
    if (!expression || expression === 'always') return true;
    const serialized = JSON.stringify(input) ?? '';
    if (expression.startsWith('contains:')) {
      return serialized.includes(expression.slice('contains:'.length));
    }
    if (expression.startsWith('equals:')) {
      return serialized === expression.slice('equals:'.length);
    }
    if (expression.startsWith('truthy:')) {
      const key = expression.slice('truthy:'.length);
      return Boolean(this.resolvePath(input, key));
    }
    return false;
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

  private toSimulationResult(
    node: WorkflowGraph['nodes'][number],
    input: unknown,
    output: unknown,
    latencyMs: number,
  ) {
    return {
      nodeId: node.id,
      type: node.type,
      title: node.title,
      input,
      output,
      latencyMs,
      status: 'succeeded' as const,
    };
  }

  private validationIssue(
    code: string,
    message: string,
    nodeId: string,
    severity: WorkflowValidationIssue['severity'] = 'error',
  ): WorkflowValidationIssue {
    return { code, message, severity, nodeId };
  }

  private workflowAuditSnapshot(workflow: Workflow) {
    return {
      name: workflow.name,
      description: workflow.description,
      status: workflow.status,
      draftVersion: workflow.draftVersion,
      publishedVersion: workflow.publishedVersion,
    };
  }

  private async writeAudit(
    client: Pick<PrismaService, 'auditLog'> | Prisma.TransactionClient,
    tenantContext: TenantContext | undefined,
    workflow: Workflow,
    action: string,
    after: Record<string, unknown>,
  ) {
    await client.auditLog.create({
      data: {
        appId: workflow.appId,
        tenantId: workflow.tenantId,
        userId: tenantContext?.userId ?? null,
        action,
        resource: 'workflow',
        resourceId: workflow.id,
        after: after as never,
      },
    });
  }
}
