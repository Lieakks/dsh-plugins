import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, HardDrive, RotateCcw, Upload } from 'lucide-react';
import { stripDocumentAttachments, stripRawDocumentAttachments } from '../lib/documents';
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
      todos: totals.todos + (project.todos ?? []).length,
    }),
    { projects: 0, milestones: 0, risks: 0, documents: 0, stakeholders: 0, todos: 0 },
  );
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const {
    data,
    activeProject,
    importWorkspace,
    resetWorkspace,
    storageMode,
    storageRoot,
    storageFolders,
    storageWarnings,
  } = useWorkspace();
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
    const { workspace: exportable, removed } = stripDocumentAttachments(data);
    const payload = {
      ...exportable,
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
    toast.success(
      removed > 0
        ? `已导出工作区数据；${removed} 个附件文件未包含在 JSON 中，原文件仍在项目文件夹`
        : '已导出工作区数据',
    );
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
      const parsed = parseWorkspace(stripRawDocumentAttachments(raw));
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
      subtitle="查看项目文件夹位置，管理数据备份、迁移与演示数据恢复。"
      size="md"
      footer={
        <button type="button" className="htw-btn htw-btn-secondary" onClick={onClose}>
          完成
        </button>
      }
    >
      <div className="htw-settings-stack">
        <div className={`htw-settings-note ${storageMode === 'local' ? 'htw-is-warning' : ''}`}>
          <span className="htw-settings-note-icon">
            <HardDrive size={18} />
          </span>
          <div>
            <strong>
              {storageMode === 'filesystem' ? '项目数据保存在本机文件夹' : '文件存储暂不可用，当前仅保存在浏览器'}
            </strong>
            <p>
              {storageMode === 'filesystem'
                ? '每个项目保存为一个独立文件夹：project.json 记录项目数据，documents/ 保存上传的文档原文件；工作区顺序与当前项目记录在 workspace.json，浏览器仍保留一份本地缓存作为兜底。'
                : '项目文件夹暂时无法读取或保存，当前修改只写入浏览器缓存。恢复文件存储前，请先导出 JSON 备份；刷新页面可重试连接。'}
            </p>
            {storageWarnings.length > 0 ? (
              <p className="htw-settings-warning">
                存储提示：{storageWarnings.join('；')}
              </p>
            ) : null}
          </div>
        </div>

        {storageMode === 'filesystem' && storageRoot ? (
          <div className="htw-storage-location">
            <div>
              <span>存储根目录</span>
              <code>{storageRoot}</code>
            </div>
            {activeProject && storageFolders[activeProject.id] ? (
              <div>
                <span>当前项目文件夹</span>
                <code>{storageFolders[activeProject.id]}</code>
              </div>
            ) : null}
            <p>
              文件夹名在首次保存时按「项目编号 + 名称」生成并保持稳定；移除项目时，文件夹会移入{' '}
              <code>_archive</code> 归档目录，不会直接删除。可在插件配置的 <code>projectsRoot</code>{' '}
              中修改根目录。
            </p>
          </div>
        ) : null}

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
          <div>
            <strong>{stats.todos}</strong>
            <span>待办</span>
          </div>
        </div>

        {error ? <p className="htw-form-error-banner" role="alert">{error}</p> : null}

        <section className="htw-settings-block">
          <div className="htw-settings-block-copy">
            <h3>导出工作区</h3>
            <p>将全部项目及其节点、风险、文档登记信息、关系导出为一个 JSON 文件。文档附件原文件不包含在 JSON 中，它们保存在各项目文件夹的 documents/ 子目录。</p>
          </div>
          <button type="button" className="htw-btn htw-btn-secondary" onClick={handleExport}>
            <Download size={16} />
            导出 JSON
          </button>
        </section>

        <section className="htw-settings-block">
          <div className="htw-settings-block-copy">
            <h3>导入工作区</h3>
            <p>选择此前由项目工作台导出的 JSON 文件。导入会覆盖当前工作区的全部数据，被替换的项目文件夹（含其中的附件文件）会移入归档目录；JSON 不含附件，文档记录的附件关联会被清除。</p>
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
                附件文件不随 JSON 导入，文档的附件关联会被清除；原项目文件夹（含附件）会归档。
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
            <p>重置为初始的两个演示项目，当前工作区中的修改会从界面移除，原有项目文件夹（含附件文件）会移入归档目录。</p>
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
              <p>当前项目会从工作台替换为演示数据，原有项目文件夹（含附件文件）会移入归档目录。建议先导出 JSON 备份。</p>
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

        <section className="htw-shortcuts-card" aria-label="快捷键说明">
          <h3>快捷键</h3>
          <div className="htw-shortcuts-grid">
            <span><kbd>w</kbd> 切换全宽 / 居中</span>
            <span><kbd>g</kbd> 切换全局聚焦</span>
            <span><kbd>/</kbd> 聚焦搜索或待办</span>
            <span><kbd>1</kbd>–<kbd>6</kbd> 切换模块标签</span>
            <span><kbd>Esc</kbd> 关闭弹窗 / 取消拖拽</span>
          </div>
        </section>
      </div>
    </Modal>
  );
}
