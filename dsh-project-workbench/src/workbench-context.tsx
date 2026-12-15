import { createContext, useContext } from 'react';
import type { Project } from './types';

export type WorkbenchView = 'overview' | 'progress' | 'milestones' | 'risks' | 'documents' | 'relations';

export interface WorkbenchChrome {
  view: WorkbenchView;
  setView: (view: WorkbenchView) => void;
  openProjectForm: (project?: Project | null) => void;
  openSettings: () => void;
}

export const WorkbenchChromeContext = createContext<WorkbenchChrome | null>(null);

export function useWorkbenchChrome(): WorkbenchChrome {
  const context = useContext(WorkbenchChromeContext);
  if (!context) throw new Error('useWorkbenchChrome 必须在项目工作台面板内使用');
  return context;
}
