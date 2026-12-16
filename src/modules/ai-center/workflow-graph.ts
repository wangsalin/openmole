export const WORKFLOW_NODE_TYPES = [
  'input',
  'rag',
  'prompt',
  'llm',
  'condition',
  'aggregate',
  'output',
] as const;

export type WorkflowNodeType = (typeof WORKFLOW_NODE_TYPES)[number];

export interface WorkflowNode {
  id: string;
  type: WorkflowNodeType;
  title: string;
  position: { x: number; y: number };
  config: Record<string, unknown>;
  enabled?: boolean;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  condition?: string;
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface WorkflowValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface WorkflowValidationResult {
  valid: boolean;
  errors: WorkflowValidationIssue[];
  warnings: WorkflowValidationIssue[];
  summary: {
    nodeCount: number;
    edgeCount: number;
    enabledNodeCount: number;
    inputCount: number;
    outputCount: number;
    reachableNodeCount: number;
    unreachableNodeIds: string[];
    cycleNodeIds: string[];
  };
  topologicalOrder: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function issue(
  severity: WorkflowValidationIssue['severity'],
  code: string,
  message: string,
  target: Pick<WorkflowValidationIssue, 'nodeId' | 'edgeId'> = {},
) {
  return { severity, code, message, ...target };
}

export function validateWorkflowGraph(input: unknown): WorkflowValidationResult {
  const errors: WorkflowValidationIssue[] = [];
  const warnings: WorkflowValidationIssue[] = [];
  const emptySummary = {
    nodeCount: 0,
    edgeCount: 0,
    enabledNodeCount: 0,
    inputCount: 0,
    outputCount: 0,
    reachableNodeCount: 0,
    unreachableNodeIds: [] as string[],
    cycleNodeIds: [] as string[],
  };

  if (!isRecord(input) || !Array.isArray(input.nodes) || !Array.isArray(input.edges)) {
    errors.push(
      issue(
        'error',
        'GRAPH_SHAPE',
        'Workflow graph must contain nodes and edges arrays',
      ),
    );
    return {
      valid: false,
      errors,
      warnings,
      summary: emptySummary,
      topologicalOrder: [],
    };
  }

  if (input.nodes.length > 100) {
    errors.push(issue('error', 'TOO_MANY_NODES', 'A workflow can contain at most 100 nodes'));
  }
  if (input.edges.length > 300) {
    errors.push(issue('error', 'TOO_MANY_EDGES', 'A workflow can contain at most 300 edges'));
  }

  const nodes: WorkflowNode[] = [];
  const nodeIds = new Set<string>();
  for (const [index, rawNode] of input.nodes.entries()) {
    if (!isRecord(rawNode)) {
      errors.push(
        issue('error', 'INVALID_NODE', `Node ${index + 1} must be an object`),
      );
      continue;
    }
    const id = nonEmptyString(rawNode.id) ? rawNode.id.trim() : '';
    if (!id) {
      errors.push(
        issue('error', 'MISSING_NODE_ID', `Node ${index + 1} is missing an id`),
      );
      continue;
    }
    if (nodeIds.has(id)) {
      errors.push(
        issue('error', 'DUPLICATE_NODE_ID', `Node id ${id} is duplicated`, {
          nodeId: id,
        }),
      );
      continue;
    }
    nodeIds.add(id);
    const type = rawNode.type;
    if (!WORKFLOW_NODE_TYPES.includes(type as WorkflowNodeType)) {
      errors.push(
        issue(
          'error',
          'INVALID_NODE_TYPE',
          `Node ${id} has an unsupported type`,
          { nodeId: id },
        ),
      );
    }
    const position = isRecord(rawNode.position) ? rawNode.position : {};
    const x = Number(position.x);
    const y = Number(position.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      warnings.push(
        issue(
          'warning',
          'INVALID_POSITION',
          `Node ${id} has no valid canvas position and will be auto-laid out`,
          { nodeId: id },
        ),
      );
    }
    const config = isRecord(rawNode.config) ? rawNode.config : {};
    if (!isRecord(rawNode.config)) {
      warnings.push(
        issue(
          'warning',
          'MISSING_CONFIG',
          `Node ${id} has no configuration object`,
          { nodeId: id },
        ),
      );
    }
    const title = nonEmptyString(rawNode.title) ? rawNode.title.trim() : id;
    nodes.push({
      id,
      type: type as WorkflowNodeType,
      title,
      position: {
        x: Number.isFinite(x) ? x : 0,
        y: Number.isFinite(y) ? y : 0,
      },
      config,
      enabled: rawNode.enabled !== false,
    });
  }

  const edges: WorkflowEdge[] = [];
  const edgeIds = new Set<string>();
  const edgePairs = new Set<string>();
  for (const [index, rawEdge] of input.edges.entries()) {
    if (!isRecord(rawEdge)) {
      errors.push(
        issue('error', 'INVALID_EDGE', `Edge ${index + 1} must be an object`),
      );
      continue;
    }
    const id = nonEmptyString(rawEdge.id)
      ? rawEdge.id.trim()
      : `edge-${index + 1}`;
    if (edgeIds.has(id)) {
      errors.push(
        issue('error', 'DUPLICATE_EDGE_ID', `Edge id ${id} is duplicated`, {
          edgeId: id,
        }),
      );
      continue;
    }
    edgeIds.add(id);
    const source = nonEmptyString(rawEdge.source)
      ? rawEdge.source.trim()
      : '';
    const target = nonEmptyString(rawEdge.target)
      ? rawEdge.target.trim()
      : '';
    if (!source || !target) {
      errors.push(
        issue(
          'error',
          'MISSING_EDGE_ENDPOINT',
          `Edge ${id} requires source and target node ids`,
          { edgeId: id },
        ),
      );
      continue;
    }
    if (!nodeIds.has(source) || !nodeIds.has(target)) {
      errors.push(
        issue(
          'error',
          'UNKNOWN_EDGE_ENDPOINT',
          `Edge ${id} references a node that does not exist`,
          { edgeId: id },
        ),
      );
      continue;
    }
    if (source === target) {
      errors.push(
        issue('error', 'SELF_LOOP', `Edge ${id} connects a node to itself`, {
          edgeId: id,
        }),
      );
    }
    const pairKey = `${source}\u0000${target}`;
    if (edgePairs.has(pairKey)) {
      warnings.push(
        issue(
          'warning',
          'DUPLICATE_EDGE',
          `Edge ${id} duplicates another connection between the same nodes`,
          { edgeId: id },
        ),
      );
    }
    edgePairs.add(pairKey);
    edges.push({
      id,
      source,
      target,
      ...(nonEmptyString(rawEdge.label)
        ? { label: rawEdge.label.trim().slice(0, 120) }
        : {}),
      ...(nonEmptyString(rawEdge.condition)
        ? { condition: rawEdge.condition.trim().slice(0, 500) }
        : {}),
    });
  }

  const enabledNodes = nodes.filter((node) => node.enabled !== false);
  const enabledById = new Map(enabledNodes.map((node) => [node.id, node]));
  const enabledEdges = edges.filter(
    (edge) => enabledById.has(edge.source) && enabledById.has(edge.target),
  );
  const inputNodes = enabledNodes.filter((node) => node.type === 'input');
  const outputNodes = enabledNodes.filter((node) => node.type === 'output');

  if (!enabledNodes.length) {
    errors.push(
      issue('error', 'EMPTY_WORKFLOW', 'A workflow must contain at least one enabled node'),
    );
  }
  if (!inputNodes.length) {
    errors.push(
      issue('error', 'MISSING_INPUT', 'A workflow requires at least one input node'),
    );
  }
  if (!outputNodes.length) {
    errors.push(
      issue('error', 'MISSING_OUTPUT', 'A workflow requires at least one output node'),
    );
  }

  const incoming = new Map<string, WorkflowEdge[]>();
  const outgoing = new Map<string, WorkflowEdge[]>();
  for (const node of enabledNodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
  }
  for (const edge of enabledEdges) {
    incoming.get(edge.target)?.push(edge);
    outgoing.get(edge.source)?.push(edge);
  }

  for (const node of enabledNodes) {
    if (node.type !== 'input' && !(incoming.get(node.id)?.length ?? 0)) {
      errors.push(
        issue(
          'error',
          'MISSING_INBOUND',
          `Node ${node.id} has no inbound connection`,
          { nodeId: node.id },
        ),
      );
    }
    if (node.type !== 'output' && !(outgoing.get(node.id)?.length ?? 0)) {
      errors.push(
        issue(
          'error',
          'MISSING_OUTBOUND',
          `Node ${node.id} has no outbound connection`,
          { nodeId: node.id },
        ),
      );
    }
    if (node.type === 'input' && (incoming.get(node.id)?.length ?? 0) > 0) {
      warnings.push(
        issue(
          'warning',
          'INPUT_HAS_INBOUND',
          `Input node ${node.id} has inbound connections`,
          { nodeId: node.id },
        ),
      );
    }
    if (node.type === 'output' && (outgoing.get(node.id)?.length ?? 0) > 0) {
      warnings.push(
        issue(
          'warning',
          'OUTPUT_HAS_OUTBOUND',
          `Output node ${node.id} has outbound connections`,
          { nodeId: node.id },
        ),
      );
    }
    if (node.type === 'prompt' && !nonEmptyString(node.config.promptKey)) {
      errors.push(
        issue(
          'error',
          'PROMPT_NOT_BOUND',
          `Prompt node ${node.id} must bind a promptKey`,
          { nodeId: node.id },
        ),
      );
    }
    if (
      node.type === 'llm' &&
      !nonEmptyString(node.config.routeKey) &&
      !nonEmptyString(node.config.modelId)
    ) {
      errors.push(
        issue(
          'error',
          'MODEL_NOT_BOUND',
          `LLM node ${node.id} must bind a routeKey or modelId`,
          { nodeId: node.id },
        ),
      );
    }
    if (
      (node.type === 'aggregate' || node.type === 'output') &&
      !nonEmptyString(node.config.outputKey)
    ) {
      errors.push(
        issue(
          'error',
          'OUTPUT_KEY_MISSING',
          `Node ${node.id} must define an outputKey`,
          { nodeId: node.id },
        ),
      );
    }
    if (
      node.type === 'condition' &&
      !nonEmptyString(node.config.expression)
    ) {
      warnings.push(
        issue(
          'warning',
          'CONDITION_EMPTY',
          `Condition node ${node.id} has no expression and will use the default branch`,
          { nodeId: node.id },
        ),
      );
    }
    if (
      node.type === 'condition' &&
      (outgoing.get(node.id)?.length ?? 0) < 2
    ) {
      warnings.push(
        issue(
          'warning',
          'CONDITION_SINGLE_BRANCH',
          `Condition node ${node.id} has fewer than two outgoing branches`,
          { nodeId: node.id },
        ),
      );
    }
  }

  const topologicalOrder: string[] = [];
  const indegree = new Map(
    enabledNodes.map((node) => [
      node.id,
      incoming.get(node.id)?.length ?? 0,
    ]),
  );
  const queue = enabledNodes
    .filter((node) => (indegree.get(node.id) ?? 0) === 0)
    .map((node) => node.id);
  while (queue.length) {
    const nodeId = queue.shift()!;
    topologicalOrder.push(nodeId);
    for (const edge of outgoing.get(nodeId) ?? []) {
      const next = (indegree.get(edge.target) ?? 0) - 1;
      indegree.set(edge.target, next);
      if (next === 0) queue.push(edge.target);
    }
  }
  const cycleNodeIds = enabledNodes
    .map((node) => node.id)
    .filter((nodeId) => !topologicalOrder.includes(nodeId));
  if (cycleNodeIds.length) {
    errors.push(
      issue(
        'error',
        'CYCLE_DETECTED',
        `Workflow contains a dependency cycle: ${cycleNodeIds.join(', ')}`,
      ),
    );
  }

  const reachable = new Set<string>();
  const reachQueue = inputNodes.map((node) => node.id);
  while (reachQueue.length) {
    const nodeId = reachQueue.shift()!;
    if (reachable.has(nodeId)) continue;
    reachable.add(nodeId);
    for (const edge of outgoing.get(nodeId) ?? []) {
      reachQueue.push(edge.target);
    }
  }
  const unreachableNodeIds = enabledNodes
    .map((node) => node.id)
    .filter((nodeId) => !reachable.has(nodeId));
  for (const nodeId of unreachableNodeIds) {
    errors.push(
      issue(
        'error',
        'UNREACHABLE_NODE',
        `Node ${nodeId} is not reachable from an input node`,
        { nodeId },
      ),
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      enabledNodeCount: enabledNodes.length,
      inputCount: inputNodes.length,
      outputCount: outputNodes.length,
      reachableNodeCount: reachable.size,
      unreachableNodeIds,
      cycleNodeIds,
    },
    topologicalOrder,
  };
}

export function normalizeWorkflowGraph(input: unknown): WorkflowGraph {
  if (!isRecord(input) || !Array.isArray(input.nodes) || !Array.isArray(input.edges)) {
    return { nodes: [], edges: [] };
  }
  const nodes = input.nodes.flatMap((rawNode, index) => {
    if (!isRecord(rawNode)) return [];
    const id = nonEmptyString(rawNode.id) ? rawNode.id.trim() : '';
    const type = rawNode.type;
    if (!id || !WORKFLOW_NODE_TYPES.includes(type as WorkflowNodeType)) {
      return [];
    }
    const position = isRecord(rawNode.position) ? rawNode.position : {};
    return [
      {
        id,
        type: type as WorkflowNodeType,
        title: nonEmptyString(rawNode.title) ? rawNode.title.trim() : `节点 ${index + 1}`,
        position: {
          x: Number.isFinite(Number(position.x)) ? Number(position.x) : index * 260,
          y: Number.isFinite(Number(position.y)) ? Number(position.y) : 80,
        },
        config: isRecord(rawNode.config) ? rawNode.config : {},
        enabled: rawNode.enabled !== false,
      },
    ];
  });
  const edges = input.edges.flatMap((rawEdge, index) => {
    if (!isRecord(rawEdge)) return [];
    const source = nonEmptyString(rawEdge.source)
      ? rawEdge.source.trim()
      : '';
    const target = nonEmptyString(rawEdge.target)
      ? rawEdge.target.trim()
      : '';
    if (!source || !target) return [];
    return [
      {
        id: nonEmptyString(rawEdge.id)
          ? rawEdge.id.trim()
          : `edge-${index + 1}`,
        source,
        target,
        ...(nonEmptyString(rawEdge.label)
          ? { label: rawEdge.label.trim().slice(0, 120) }
          : {}),
        ...(nonEmptyString(rawEdge.condition)
          ? { condition: rawEdge.condition.trim().slice(0, 500) }
          : {}),
      },
    ];
  });
  return { nodes, edges };
}

export function diffWorkflowGraphs(
  beforeInput: unknown,
  afterInput: unknown,
) {
  const before = normalizeWorkflowGraph(beforeInput);
  const after = normalizeWorkflowGraph(afterInput);
  const beforeNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const afterNodes = new Map(after.nodes.map((node) => [node.id, node]));
  const beforeEdges = new Map(before.edges.map((edge) => [edge.id, edge]));
  const afterEdges = new Map(after.edges.map((edge) => [edge.id, edge]));
  const addedNodeIds = after.nodes
    .filter((node) => !beforeNodes.has(node.id))
    .map((node) => node.id);
  const removedNodeIds = before.nodes
    .filter((node) => !afterNodes.has(node.id))
    .map((node) => node.id);
  const changedNodeIds = after.nodes
    .filter((node) => {
      const previous = beforeNodes.get(node.id);
      return previous && JSON.stringify(previous) !== JSON.stringify(node);
    })
    .map((node) => node.id);
  const addedEdgeIds = after.edges
    .filter((edge) => !beforeEdges.has(edge.id))
    .map((edge) => edge.id);
  const removedEdgeIds = before.edges
    .filter((edge) => !afterEdges.has(edge.id))
    .map((edge) => edge.id);
  const changedEdgeIds = after.edges
    .filter((edge) => {
      const previous = beforeEdges.get(edge.id);
      return previous && JSON.stringify(previous) !== JSON.stringify(edge);
    })
    .map((edge) => edge.id);
  return {
    addedNodeIds,
    removedNodeIds,
    changedNodeIds,
    addedEdgeIds,
    removedEdgeIds,
    changedEdgeIds,
    changed:
      addedNodeIds.length +
        removedNodeIds.length +
        changedNodeIds.length +
        addedEdgeIds.length +
        removedEdgeIds.length +
        changedEdgeIds.length >
      0,
  };
}
