import type { ReactNode, RefObject } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
  onConfirm: () => void;
  onClose: () => void;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认删除',
  cancelLabel = '取消',
  tone = 'danger',
  onConfirm,
  onClose,
  fallbackFocusRef,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      fallbackFocusRef={fallbackFocusRef}
      footer={
        <>
          <button type="button" className="htw-btn htw-btn-secondary" data-autofocus onClick={onClose}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`htw-btn ${tone === 'danger' ? 'htw-btn-danger' : 'htw-btn-primary'}`}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="htw-confirm-content">
        <span className={`htw-confirm-icon ${tone === 'danger' ? 'htw-is-danger' : ''}`}>
          <AlertTriangle size={20} />
        </span>
        <div>{description}</div>
      </div>
    </Modal>
  );
}
