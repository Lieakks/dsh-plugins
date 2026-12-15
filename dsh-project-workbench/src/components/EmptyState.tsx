import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({ icon, title, description, action, compact = false }: EmptyStateProps) {
  return (
    <div className={`htw-empty-state ${compact ? 'htw-empty-state-compact' : ''}`}>
      {icon ? <span className="htw-empty-state-icon">{icon}</span> : null}
      <div className="htw-empty-state-copy">
        <p className="htw-empty-state-title">{title}</p>
        {description ? <p className="htw-empty-state-description">{description}</p> : null}
      </div>
      {action ? <div className="htw-empty-state-action">{action}</div> : null}
    </div>
  );
}
