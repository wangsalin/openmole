import {
  normalizeWorkflowGraph,
  WorkflowGraph,
} from './workflow-graph';

export interface WorkflowTemplate {
  key: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  defaultName: string;
  defaultDescription: string;
  graph: WorkflowGraph;
  requiresBindings: string[];
}

const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    key: 'prompt-sequence',
    name: 'Prompt 顺序链',
    description:
      '将输入交给 Prompt 模板渲染，再调用 LLM 生成回答，适合通用问答与文本生成场景。',
    category: '文本生成',
    icon: 'braces',
    defaultName: 'Prompt 顺序链',
    defaultDescription:
      '输入 → Prompt 渲染 → LLM 生成 → 输出。创建后请替换占位 Prompt 与路由绑定。',
    graph: {
      nodes: [
        {
          id: 'input-query',
          type: 'input',
          title: '用户输入',
          position: { x: 60, y: 120 },
          config: { inputKey: 'query' },
          enabled: true,
        },
        {
          id: 'prompt-draft',
          type: 'prompt',
          title: 'Prompt 渲染',
          position: { x: 320, y: 120 },
          config: { promptKey: 'placeholder.prompt' },
          enabled: true,
        },
        {
          id: 'llm-answer',
          type: 'llm',
          title: 'LLM 生成',
          position: { x: 580, y: 120 },
          config: { routeKey: 'placeholder.route' },
          enabled: true,
        },
        {
          id: 'output-answer',
          type: 'output',
          title: '回答输出',
          position: { x: 840, y: 120 },
          config: { outputKey: 'answer' },
          enabled: true,
        },
      ],
      edges: [
        {
          id: 'edge-input-prompt',
          source: 'input-query',
          target: 'prompt-draft',
        },
        {
          id: 'edge-prompt-llm',
          source: 'prompt-draft',
          target: 'llm-answer',
        },
        {
          id: 'edge-llm-output',
          source: 'llm-answer',
          target: 'output-answer',
        },
      ],
    },
    requiresBindings: [
      'Prompt 节点：将 placeholder.prompt 替换为当前作用域可用的 Prompt Key',
      'LLM 节点：将 placeholder.route 替换为已启用的 AI Route 或配置 modelId',
    ],
  },
  {
    key: 'rag-qa',
    name: 'RAG 知识问答',
    description:
      '先从知识库检索相关片段，再通过 Prompt 与 LLM 生成带依据的回答，适合客服与文档问答。',
    category: '知识检索',
    icon: 'scan-search',
    defaultName: 'RAG 知识问答',
    defaultDescription:
      '输入 → 知识检索 → Prompt 渲染 → LLM 生成 → 输出。创建后请绑定可用知识库、Prompt 与路由。',
    graph: {
      nodes: [
        {
          id: 'input-query',
          type: 'input',
          title: '用户问题',
          position: { x: 40, y: 160 },
          config: { inputKey: 'query' },
          enabled: true,
        },
        {
          id: 'rag-retrieve',
          type: 'rag',
          title: '知识检索',
          position: { x: 280, y: 160 },
          config: { queryKey: 'query', topK: 5 },
          enabled: true,
        },
        {
          id: 'prompt-answer',
          type: 'prompt',
          title: 'Prompt 渲染',
          position: { x: 520, y: 160 },
          config: { promptKey: 'placeholder.prompt' },
          enabled: true,
        },
        {
          id: 'llm-answer',
          type: 'llm',
          title: 'LLM 生成',
          position: { x: 760, y: 160 },
          config: { routeKey: 'placeholder.route' },
          enabled: true,
        },
        {
          id: 'output-answer',
          type: 'output',
          title: '回答输出',
          position: { x: 1000, y: 160 },
          config: { outputKey: 'answer' },
          enabled: true,
        },
      ],
      edges: [
        {
          id: 'edge-input-rag',
          source: 'input-query',
          target: 'rag-retrieve',
        },
        {
          id: 'edge-rag-prompt',
          source: 'rag-retrieve',
          target: 'prompt-answer',
        },
        {
          id: 'edge-prompt-llm',
          source: 'prompt-answer',
          target: 'llm-answer',
        },
        {
          id: 'edge-llm-output',
          source: 'llm-answer',
          target: 'output-answer',
        },
      ],
    },
    requiresBindings: [
      'RAG 节点：选择知识库；留空时使用当前作用域的默认 RAG 配置',
      'Prompt 节点：将 placeholder.prompt 替换为当前作用域可用的 Prompt Key',
      'LLM 节点：将 placeholder.route 替换为已启用的 AI Route 或配置 modelId',
    ],
  },
  {
    key: 'classification-branch',
    name: '分类条件分支',
    description:
      '根据输入内容匹配条件表达式并路由到不同输出分支，适合意图识别、工单分流与关键词分类。',
    category: '分类与路由',
    icon: 'git-branch',
    defaultName: '分类条件分支',
    defaultDescription:
      '输入 → 条件判断 → 两个输出分支。默认以“退款”关键词演示分支，可按业务调整表达式。',
    graph: {
      nodes: [
        {
          id: 'input-text',
          type: 'input',
          title: '待分类文本',
          position: { x: 40, y: 180 },
          config: { inputKey: 'text' },
          enabled: true,
        },
        {
          id: 'condition-intent',
          type: 'condition',
          title: '意图判断',
          position: { x: 300, y: 180 },
          config: { expression: 'contains:退款' },
          enabled: true,
        },
        {
          id: 'output-refund',
          type: 'output',
          title: '退款分支',
          position: { x: 600, y: 80 },
          config: { outputKey: 'refund' },
          enabled: true,
        },
        {
          id: 'output-other',
          type: 'output',
          title: '其他分支',
          position: { x: 600, y: 280 },
          config: { outputKey: 'other' },
          enabled: true,
        },
      ],
      edges: [
        {
          id: 'edge-input-condition',
          source: 'input-text',
          target: 'condition-intent',
        },
        {
          id: 'edge-condition-refund',
          source: 'condition-intent',
          target: 'output-refund',
          label: '匹配',
          condition: 'true',
        },
        {
          id: 'edge-condition-other',
          source: 'condition-intent',
          target: 'output-other',
          label: '未匹配',
          condition: 'false',
        },
      ],
    },
    requiresBindings: [
      '条件表达式：按业务调整 contains:退款，可改为 equals:、truthy: 或其他安全表达式',
    ],
  },
];

function cloneTemplate(template: WorkflowTemplate): WorkflowTemplate {
  return {
    ...template,
    graph: normalizeWorkflowGraph(template.graph),
    requiresBindings: [...template.requiresBindings],
  };
}

export function listWorkflowTemplates(): WorkflowTemplate[] {
  return WORKFLOW_TEMPLATES.map(cloneTemplate);
}

export function findWorkflowTemplate(
  key: string | undefined,
): WorkflowTemplate | undefined {
  const normalized = key?.trim() ?? '';
  if (!normalized) return undefined;
  const template = WORKFLOW_TEMPLATES.find((item) => item.key === normalized);
  return template ? cloneTemplate(template) : undefined;
}
