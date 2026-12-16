import { useMemo, useRef, useState } from 'react';
import {
  Bot,
  Braces,
  CircleDot,
  GitBranch,
  Layers3,
  Link2,
  PackageOpen,
  Play,
  ScanSearch,
} from 'lucide-react';
import {
  WorkflowEdge,
  WorkflowGraph,
  WorkflowNode,
  WorkflowNodeType,
} from '../../types/workflow';

const CANVAS_WIDTH = 1600;
const CANVAS_HEIGHT = 900;

const nodeMeta: Record<
  WorkflowNodeType,
  { label: string; icon: typeof Bot; color: string }
> = {
  input: { label: '输入', icon: PackageOpen, color: '#0f766e' },
  rag: { label: 'RAG 检索', icon: ScanSearch, color: '#0369a1' },
  prompt: { label: 'Prompt', icon: Braces, color: '#7c3aed' },
  llm: { label: 'LLM', icon: Bot, color: '#c2410c' },
  condition: { label: '条件分支', icon: GitBranch, color: '#a16207' },
  aggregate: { label: '聚合', icon: Layers3, color: '#475569' },
  output: { label: '输出', icon: CircleDot, color: '#15803d' },
};

function nodeSummary(node: WorkflowNode) {
  if (node.type === 'prompt') return String(node.config.promptKey ?? '未绑定 Prompt');
  if (node.type === 'llm') {
    return String(
      node.config.routeKey ??
        node.config.modelId ??
        '未绑定模型路由',
    );
  }
  if (node.type === 'rag') {
    return String(
      node.config.knowledgeBaseId ??
        node.config.queryKey ??
        '跟随运行时知识源',
    );
  }
  if (node.type === 'condition') {
    return String(node.config.expression ?? '默认分支');
  }
  if (node.type === 'aggregate' || node.type === 'output') {
    return String(node.config.outputKey ?? '未设置输出 Key');
  }
  return String(node.config.inputKey ?? '运行时输入');
}

function edgePath(source: WorkflowNode, target: WorkflowNode) {
  const sourceX = source.position.x + 230;
  const sourceY = source.position.y + 64;
  const targetX = target.position.x;
  const targetY = target.position.y + 64;
  const distance = Math.max(80, Math.abs(targetX - sourceX) * 0.5);
  return `M ${sourceX} ${sourceY} C ${sourceX + distance} ${sourceY}, ${
    targetX - distance
  } ${targetY}, ${targetX} ${targetY}`;
}

export function WorkflowCanvas({
  graph,
  selectedNodeId,
  selectedEdgeId,
  connectionSource,
  zoom,
  readOnly,
  onSelectNode,
  onSelectEdge,
  onStartConnection,
  onChangeNode,
  onConnect,
}: {
  graph: WorkflowGraph;
  selectedNodeId?: string;
  selectedEdgeId?: string;
  connectionSource?: string;
  zoom: number;
  readOnly: boolean;
  onSelectNode(id: string): void;
  onSelectEdge(id: string): void;
  onStartConnection(id: string): void;
  onChangeNode(node: WorkflowNode): void;
  onConnect(source: string, target: string): void;
}) {
  const drag = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | undefined>(undefined);
  const [draggingId, setDraggingId] = useState<string>();
  const nodesById = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph.nodes],
  );

  function finishDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) {
      drag.current = undefined;
      setDraggingId(undefined);
    }
  }

  return (
    <div className="workflow-canvas-scroll" aria-label="工作流画布">
      <div
        className="workflow-canvas"
        style={{
          width: CANVAS_WIDTH * zoom,
          height: CANVAS_HEIGHT * zoom,
        }}
      >
        <div
          className="workflow-canvas-world"
          style={{
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT,
            transform: `scale(${zoom})`,
          }}
        >
          <svg
            className="workflow-edge-layer"
            viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`}
            aria-hidden="true"
          >
            <defs>
              <marker
                id="workflow-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
              </marker>
            </defs>
            {graph.edges.map((edge) => {
              const source = nodesById.get(edge.source);
              const target = nodesById.get(edge.target);
              if (!source || !target) return null;
              const selected = selectedEdgeId === edge.id;
              return (
                <g
                  key={edge.id}
                  className={`workflow-edge ${selected ? 'is-selected' : ''}`}
                  onClick={() => onSelectEdge(edge.id)}
                >
                  <path
                    className="workflow-edge-hit"
                    d={edgePath(source, target)}
                  />
                  <path
                    className="workflow-edge-line"
                    d={edgePath(source, target)}
                    markerEnd="url(#workflow-arrow)"
                  />
                  {edge.label || edge.condition ? (
                    <text
                      x={(source.position.x + target.position.x + 230) / 2}
                      y={(source.position.y + target.position.y) / 2 + 54}
                      className="workflow-edge-label"
                    >
                      {edge.condition ?? edge.label}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
          {graph.nodes.map((node) => {
            const meta = nodeMeta[node.type];
            const Icon = meta.icon;
            const selected = selectedNodeId === node.id;
            const isSource = connectionSource === node.id;
            return (
              <div
                key={node.id}
                className={[
                  'workflow-node',
                  selected ? 'is-selected' : '',
                  isSource ? 'is-connection-source' : '',
                  connectionSource && connectionSource !== node.id
                    ? 'is-connection-target'
                    : '',
                  node.enabled === false ? 'is-disabled' : '',
                  draggingId === node.id ? 'is-dragging' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  left: node.position.x,
                  top: node.position.y,
                  '--workflow-node-color': meta.color,
                } as React.CSSProperties}
                role="button"
                tabIndex={0}
                aria-label={`${meta.label}节点 ${node.title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  if (
                    connectionSource &&
                    connectionSource !== node.id
                  ) {
                    onConnect(connectionSource, node.id);
                  } else {
                    onSelectNode(node.id);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelectNode(node.id);
                  }
                }}
                onPointerDown={(event) => {
                  if (readOnly || (event.target as HTMLElement).closest('button')) {
                    return;
                  }
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = {
                    id: node.id,
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    originX: node.position.x,
                    originY: node.position.y,
                  };
                  setDraggingId(node.id);
                }}
                onPointerMove={(event) => {
                  if (drag.current?.id !== node.id) return;
                  const next = {
                    ...node,
                    position: {
                      x: Math.max(
                        24,
                        Math.min(
                          CANVAS_WIDTH - 260,
                          drag.current.originX +
                            (event.clientX - drag.current.startX) / zoom,
                        ),
                      ),
                      y: Math.max(
                        24,
                        Math.min(
                          CANVAS_HEIGHT - 150,
                          drag.current.originY +
                            (event.clientY - drag.current.startY) / zoom,
                        ),
                      ),
                    },
                  };
                  onChangeNode(next);
                }}
                onPointerUp={finishDrag}
                onPointerCancel={finishDrag}
              >
                <div className="workflow-node-head">
                  <span className="workflow-node-icon">
                    <Icon size={16} />
                  </span>
                  <span>{meta.label}</span>
                  <span className="workflow-node-id">{node.id}</span>
                </div>
                <strong>{node.title}</strong>
                <p>{nodeSummary(node)}</p>
                <div className="workflow-node-foot">
                  <span>
                    {node.enabled === false ? '已停用' : '已启用'}
                  </span>
                  {!readOnly ? (
                    <button
                      type="button"
                      className="workflow-node-link"
                      aria-label={`从 ${node.title} 创建连线`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onStartConnection(node.id);
                      }}
                    >
                      <Link2 size={13} />
                      连线
                    </button>
                  ) : (
                    <span className="workflow-node-readonly">
                      <Play size={12} /> 已发布
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="workflow-minimap" aria-label="画布缩略图">
        <div className="workflow-minimap-title">Minimap</div>
        <div className="workflow-minimap-surface">
          {graph.nodes.map((node) => (
            <span
              key={node.id}
              className={[
                'workflow-minimap-node',
                selectedNodeId === node.id ? 'is-selected' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{
                left: `${(node.position.x / CANVAS_WIDTH) * 100}%`,
                top: `${(node.position.y / CANVAS_HEIGHT) * 100}%`,
                background: nodeMeta[node.type].color,
              }}
            />
          ))}
          <span className="workflow-minimap-viewport" />
        </div>
      </div>
    </div>
  );
}

export function nextNodeId(
  graph: WorkflowGraph,
  type: WorkflowNodeType,
) {
  const base = `${type}-${Date.now().toString(36)}`;
  let id = base;
  let suffix = 1;
  const ids = new Set(graph.nodes.map((node) => node.id));
  while (ids.has(id)) id = `${base}-${suffix++}`;
  return id;
}

export function nextEdgeId(graph: WorkflowGraph) {
  const base = `edge-${Date.now().toString(36)}`;
  let id = base;
  let suffix = 1;
  const ids = new Set(graph.edges.map((edge) => edge.id));
  while (ids.has(id)) id = `${base}-${suffix++}`;
  return id;
}

export function autoLayoutGraph(graph: WorkflowGraph): WorkflowGraph {
  const incoming = new Map<string, WorkflowEdge[]>();
  const outgoing = new Map<string, WorkflowEdge[]>();
  for (const node of graph.nodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
  }
  for (const edge of graph.edges) {
    incoming.get(edge.target)?.push(edge);
    outgoing.get(edge.source)?.push(edge);
  }
  const levels = new Map<string, number>();
  const queue = graph.nodes
    .filter((node) => !(incoming.get(node.id)?.length ?? 0))
    .map((node) => node.id);
  while (queue.length) {
    const id = queue.shift()!;
    const level = levels.get(id) ?? 0;
    for (const edge of outgoing.get(id) ?? []) {
      levels.set(edge.target, Math.max(levels.get(edge.target) ?? 0, level + 1));
      queue.push(edge.target);
    }
  }
  const rows = new Map<number, number>();
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const level = levels.get(node.id) ?? 0;
      const row = rows.get(level) ?? 0;
      rows.set(level, row + 1);
      return {
        ...node,
        position: {
          x: 80 + level * 300,
          y: 80 + row * 170,
        },
      };
    }),
  };
}
