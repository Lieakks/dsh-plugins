import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, HardDrive, RotateCcw, Upload } from 'lucide-react';
import { todayISO } from '../lib/format';
import { parseWorkspace } from '../lib/validation';
import { useWorkspace } from '../store/WorkspaceContext';
import type { WorkspaceData } from '../types';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

function workspaceStats(data: WorkspaceData) {
  return data.projects.reduce(
    (totals, project) => ({
      projects: totals.projects + 1,
      milestones: totals.milestones + project.milestones.length,
      risks: totals.risks + project.risks.length,
      documents: totals.documents + project.documents.length,
      stakeholders: totals.stakeholders + project.stakeholders.length,
    }),
    { projects: 0, milestones: 0, risks: 0, documents: 0, stakeholders: 0 },
  );
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const { data, importWorkspace, resetWorkspace } = useWorkspace();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{ data: WorkspaceData; name: string } | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPendingImport(null);
    setConfirmingReset(false);
  }, [open]);

  const stats = workspaceStats(data);

  function handleExport() {
    const payload = {
      ...data,
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hengtu-workspace-${todayISO()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('已导出工作区数据');
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    setConfirmingReset(false);
    try {
      const text = await file.text();
      let raw: unknown;
      try {
        raw = JSON.parse(text.replace(/^\uFEFF/, ''));
      } catch {
        throw new Error('文件内容不是有效的 JSON，请确认选择的是工作区导出文件');
      }
      const parsed = parseWorkspace(raw);
      setPendingImport({ data: parsed, name: file.name });
    } catch (caught) {
      setPendingImport(null);
      setError(caught instanceof Error ? caught.message : '无法读取该文件，请确认它是项目工作台导出的 JSON 文件');
    }
  }

  function handleImportConfirm() {
    if (!pendingImport) return;
    try {
      importWorkspace(pendingImport.data);
      toast.success('数据已导入，工作区已更新');
      setPendingImport(null);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '导入失败，请检查文件内容');
    }
  }

  function handleResetConfirm() {
    resetWorkspace();
    toast.success('已恢复初始演示数据');
    setConfirmingReset(false);
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="工作区设置"
      subtitle="管理本地数据的备份、迁移与演示数据恢复。"
      size="md"
      footer={
        <button type="button" className="htw-btn htw-btn-secondary" onClick={onClose}>
          完成
        </button>
      }
    >
      <div className="htw-settings-stack">
        <div className="htw-settings-note">
          <span className="htw-settings-note-icon">
            <HardDrive size={18} />
          </span>
          <div>
            <strong>数据仅保存在当前浏览器</strong>
            <p>
              所有项目、节点、风险、文档和关系均存储在本机 localStorage 中，不会上传服务器。更换设备或清理浏览器数据前，请先导出备份。
            </p>
          </div>
        </div>

        <div className="htw-settings-stats">
          <div>
            <strong>{stats.projects}</strong>
            <span>项目</span>
          </div>
          <div>
            <strong>{stats.milestones}</strong>
            <span>节点</span>
          </div>
          <div>
            <strong>{stats.risks}</strong>
            <span>风险</span>
          </div>
          <div>
            <strong>{stats.documents}</strong>
            <span>文档</span>
          </div>
          <div>
            <strong>{stats.stakeholders}</strong>
            <span>周边关系</span>
          </div>
        </div>

        {error ? <p className="htw-form-error-banner" role="alert">{error}</p> : null}

        <section className="htw-settings-block">
          <div className="htw-settings-block-copy">
            <h3>导出工作区</h3>
            <p>将全部项目及其节点、风险、文档、关系导出为一个 JSON 文件，便于备份或迁移。</p>
          </div>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={handleExport}>
            <Download size={16} />
            导出 JSON
          </button>
        </section>

        <section className="htw-settings-block">
          <div className="htw-settings-block-copy">
            <h3>导入工作区</h3>
            <p>选择此前由项目工作台导出的 JSON 文件。导入将覆盖当前工作区的全部数据。</p>
          </div>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={() => fileRef.current?.click()}>
            <Upload size={16} />
            选择文件
          </button>
          <input
            ref={fileRef}
            className="htw-sr-only"
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            aria-label="选择要导入的 JSON 文件"
          />
        </section>

        {pendingImport ? (
          <div className="htw-inline-confirm">
            <div>
              <strong>导入并覆盖当前数据？</strong>
              <p>
                {pendingImport.name} 包含 {pendingImport.data.projects.length} 个项目、
                {workspaceStats(pendingImport.data).milestones} 个节点；当前工作区数据将被替换。
              </p>
            </div>
            <div className="htw-inline-confirm-actions">
              <button type="button" className="htw-btn htw-btn-primary htw-btn-sm" onClick={handleImportConfirm}>
                覆盖并导入
              </button>
              <button
                type="button"
                className="htw-btn htw-btn-secondary htw-btn-sm"
                onClick={() => setPendingImport(null)}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}

        <section className="htw-settings-block htw-settings-block-danger">
          <div className="htw-settings-block-copy">
            <h3>恢复演示数据</h3>
            <p>重置为初始的两个演示项目，当前工作区中的所有修改将会丢失。</p>
          </div>
          <button
            type="button"
            className="htw-btn htw-btn-outline-danger"
            onClick={() => {
              setConfirmingReset(true);
              setPendingImport(null);
            }}
          >
            <RotateCcw size={16} />
            恢复演示数据
          </button>
        </section>

        {confirmingReset ? (
          <div className="htw-inline-confirm htw-inline-confirm-danger">
            <div>
              <strong>确认恢复演示数据？</strong>
              <p>你当前的所有项目与记录将被替换，建议先导出备份。</p>
            </div>
            <div className="htw-inline-confirm-actions">
              <button type="button" className="htw-btn htw-btn-danger htw-btn-sm" onClick={handleResetConfirm}>
                确认恢复
              </button>
              <button
                type="button"
                className="htw-btn htw-btn-secondary htw-btn-sm"
                onClick={() => setConfirmingReset(false)}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
