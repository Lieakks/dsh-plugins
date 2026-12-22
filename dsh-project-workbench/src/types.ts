export type ProjectStatus = 'planning' | 'active' | 'paused' | 'completed';

export type MilestoneStatus = 'not_started' | 'in_progress' | 'delayed' | 'completed';

export type RiskCategory =
  | 'schedule'
  | 'cost'
  | 'quality'
  | 'scope'
  | 'resource'
  | 'supply'
  | 'technical'
  | 'compliance'
  | 'external'
  | 'other';

export type RiskStatus = 'open' | 'monitoring' | 'mitigating' | 'closed';
export type RiskStrategy = 'avoid' | 'mitigate' | 'transfer' | 'accept';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type DocumentType =
  | 'requirement'
  | 'design'
  | 'plan'
  | 'meeting'
  | 'test'
  | 'acceptance'
  | 'contract'
  | 'report'
  | 'other';

export type DocumentStatus = 'draft' | 'review' | 'approved' | 'archived';

export type StakeholderType =
  | 'internal'
  | 'client'
  | 'supplier'
  | 'regulator'
  | 'partner'
  | 'community'
  | 'other';

export type StakeholderStance = 'supportive' | 'neutral' | 'resistant' | 'unknown';
export type CommunicationCadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'ad_hoc';
export type TodoPriority = 'low' | 'medium' | 'high';

export interface TodoItem {
  id: string;
  title: string;
  completed: boolean;
  priority: TodoPriority;
  owner: string;
  dueDate?: string;
  milestoneId?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface Milestone {
  id: string;
  title: string;
  description: string;
  owner: string;
  /** Parent node id for a finer-grained subnode. Missing means this node is top-level. */
  parentId?: string;
  /** Optional for workspaces created before Gantt support; the UI derives a start date when absent. */
  startDate?: string;
  dueDate: string;
  status: MilestoneStatus;
  progress: number;
  weight: number;
  category: string;
  updatedAt: string;
}

export interface Risk {
  id: string;
  title: string;
  description: string;
  category: RiskCategory;
  probability: number;
  impact: number;
  status: RiskStatus;
  strategy: RiskStrategy;
  owner: string;
  dueDate: string;
  response: string;
  milestoneId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentAttachment {
  /** Original file name shown in the workbench. */
  fileName: string;
  /** Path-safe name inside <project folder>/documents/. */
  storedName: string;
  mimeType: string;
  /** Byte size of the stored file. */
  size: number;
  /** ISO timestamp of the upload or replacement. */
  uploadedAt: string;
}

export interface ProjectDocument {
  id: string;
  title: string;
  description: string;
  type: DocumentType;
  status: DocumentStatus;
  version: string;
  owner: string;
  updatedAt: string;
  url: string;
  tags: string[];
  /** Original document file stored in the project folder; absent for link-only records. */
  attachment?: DocumentAttachment;
}

export interface Stakeholder {
  id: string;
  name: string;
  organization: string;
  role: string;
  type: StakeholderType;
  influence: number;
  interest: number;
  stance: StakeholderStance;
  contact: string;
  cadence: CommunicationCadence;
  strategy: string;
  notes: string;
  updatedAt: string;
}

export interface ProgressSnapshot {
  date: string;
  percent: number;
}

export interface Project {
  id: string;
  name: string;
  code: string;
  description: string;
  owner: string;
  status: ProjectStatus;
  startDate: string;
  endDate: string;
  color: string;
  milestones: Milestone[];
  risks: Risk[];
  documents: ProjectDocument[];
  stakeholders: Stakeholder[];
  todos: TodoItem[];
  snapshots: ProgressSnapshot[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceData {
  version: number;
  projects: Project[];
  activeProjectId: string | null;
}

export type MilestoneInput = Omit<Milestone, 'id' | 'updatedAt'>;
export type RiskInput = Omit<Risk, 'id' | 'createdAt' | 'updatedAt'>;
export type DocumentInput = Omit<ProjectDocument, 'id' | 'attachment'>;
export type StakeholderInput = Omit<Stakeholder, 'id' | 'updatedAt'>;
export type TodoInput = {
  title: string;
  priority: TodoPriority;
  owner: string;
  dueDate?: string;
  milestoneId?: string;
  note?: string;
  completed?: boolean;
};
export type ProjectInput = Pick<
  Project,
  'name' | 'code' | 'description' | 'owner' | 'status' | 'startDate' | 'endDate' | 'color'
>;
