import type {
  CommunicationCadence,
  DocumentStatus,
  DocumentType,
  MilestoneStatus,
  ProjectStatus,
  RiskCategory,
  RiskLevel,
  RiskStatus,
  RiskStrategy,
  StakeholderStance,
  StakeholderType,
  TodoPriority,
} from './types';

export const TODO_PRIORITY_LABELS: Record<TodoPriority, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

export const TODO_PRIORITY_ORDER: TodoPriority[] = ['high', 'medium', 'low'];

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: '规划中',
  active: '进行中',
  paused: '已暂停',
  completed: '已完成',
};

export const MILESTONE_STATUS_LABELS: Record<MilestoneStatus, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  delayed: '已延期',
  completed: '已完成',
};

export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  low: '低',
  medium: '中',
  high: '高',
  critical: '严重',
};

export const RISK_LEVEL_ORDER: RiskLevel[] = ['critical', 'high', 'medium', 'low'];

export const RISK_CATEGORY_LABELS: Record<RiskCategory, string> = {
  schedule: '进度',
  cost: '成本',
  quality: '质量',
  scope: '范围',
  resource: '资源',
  supply: '供应',
  technical: '技术',
  compliance: '合规',
  external: '外部环境',
  other: '其他',
};

export const RISK_STATUS_LABELS: Record<RiskStatus, string> = {
  open: '待应对',
  monitoring: '跟踪中',
  mitigating: '应对中',
  closed: '已关闭',
};

export const RISK_STRATEGY_LABELS: Record<RiskStrategy, string> = {
  avoid: '规避',
  mitigate: '减轻',
  transfer: '转移',
  accept: '接受',
};

export const PROBABILITY_LABELS: Record<number, string> = {
  1: '极低',
  2: '较低',
  3: '中等',
  4: '较高',
  5: '极高',
};

export const IMPACT_LABELS: Record<number, string> = {
  1: '轻微',
  2: '较小',
  3: '中等',
  4: '较大',
  5: '严重',
};

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  requirement: '需求文档',
  design: '设计文档',
  plan: '计划文档',
  meeting: '会议纪要',
  test: '测试报告',
  acceptance: '验收材料',
  contract: '合同协议',
  report: '项目报告',
  other: '其他资料',
};

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  draft: '草稿',
  review: '评审中',
  approved: '已批准',
  archived: '已归档',
};

export const STAKEHOLDER_TYPE_LABELS: Record<StakeholderType, string> = {
  internal: '内部团队',
  client: '业主 / 客户',
  supplier: '供应商',
  regulator: '主管 / 监管',
  partner: '合作方',
  community: '社区 / 公众',
  other: '其他',
};

export const STAKEHOLDER_STANCE_LABELS: Record<StakeholderStance, string> = {
  supportive: '支持',
  neutral: '中立',
  resistant: '有顾虑',
  unknown: '待识别',
};

export const CADENCE_LABELS: Record<CommunicationCadence, string> = {
  weekly: '每周',
  biweekly: '每两周',
  monthly: '每月',
  quarterly: '每季度',
  ad_hoc: '按需',
};

export const MILESTONE_CATEGORIES = [
  '规划',
  '设计',
  '采购',
  '研发',
  '实施',
  '测试',
  '交付',
  '运营',
  '其他',
] as const;

/** Project identification colours map onto DSH theme tokens rather than literal colours. */
export const PROJECT_TONES = [
  { id: 'brand', label: '石墨' },
  { id: 'success', label: '松绿' },
  { id: 'warn', label: '琥珀' },
  { id: 'error', label: '赭红' },
  { id: 'secondary', label: '雾灰' },
] as const;

export const PROJECT_COLORS = PROJECT_TONES.map((tone) => tone.id);

export const STORAGE_KEY = 'hengtu.workspace.v1';
/** Raw workspace data that failed validation is preserved here before the working copy is replaced. */
export const STORAGE_BACKUP_KEY = 'hengtu.workspace.v1.unreadable';
/** Small marker that says the browser cache may contain edits not confirmed in the project folders. */
export const STORAGE_META_KEY = 'hengtu.workspace.v1.meta';
/** Journal of old attachment files that should be deleted after their replacement metadata is saved. */
export const STORAGE_CLEANUP_KEY = 'hengtu.workspace.v1.cleanup';
/** Browser-local UI preferences such as full-width layout mode. */
export const STORAGE_PREFS_KEY = 'hengtu.workspace.v1.prefs';
