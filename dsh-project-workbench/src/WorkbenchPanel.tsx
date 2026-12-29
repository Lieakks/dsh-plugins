import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Check,
  ChevronDown,
  Compass,
  Download,
  FileText,
  Flag,
  LayoutDashboard,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  ShieldAlert,
  TrendingUp,
  UsersRound,
  X,
} from 'lucide-react';
import { PROJECT_STATUS_LABELS } from './constants';
import { todayISO } from './lib/format';
import {
  readWorkbenchPrefs,
  writeWorkbenchPrefs,
  type StoredGanttZoom,
  type WorkbenchPrefs,
} from './lib/local-cache';
import { milestoneAttention, todoAttention } from './lib/project';
import { ProjectFormModal } from './components/ProjectFormModal';
import { SettingsModal } from './components/SettingsModal';
import { ToastProvider } from './components/Toast';
import { useWorkspace } from './store/WorkspaceContext';
import type { Project } from './types';
import { WorkbenchChromeContext, useWorkbenchChrome, type WorkbenchChrome, type WorkbenchView } from './workbench-context';
import { DocumentsView } from './views/DocumentsView';
import { FocusView } from './views/FocusView';
import { MilestonesView } from './views/MilestonesView';
import { OverviewView } from './views/OverviewView';
import { ProgressView } from './views/ProgressView';
import { RelationsView } from './views/RelationsView';
import { RisksView } from './views/RisksView';

type Translate = (key: string) => string;

interface WorkbenchPanelProps {
  /** Translation seat injected by the DSH slot when the registration declares a locale namespace. */
  t?: Translate;
}

interface TabDefinition {
  id: WorkbenchView;
  key: string;
  fallback: string;
  icon: typeof LayoutDashboard;
}

const TABS: TabDefinition[] = [
  { id: 'overview', key: 'tab.overview', fallback: '总览', icon: LayoutDashboard },
  { id: 'progress', key: 'tab.progress', fallback: '进度追踪', icon: TrendingUp },
  { id: 'milestones', key: 'tab.milestones', fallback: '项目节点', icon: Flag },
  { id: 'risks', key: 'tab.risks', fallback: '风险管理', icon: ShieldAlert },
  { id: 'documents', key: 'tab.documents', fallback: '项目文档', icon: FileText },
  { id: 'relations', key: 'tab.relations', fallback: '周边关系', icon: UsersRound },
];

function resolveLabel(t: Translate | undefined, key: string, fallback: string): string {
  const value = t?.(key);
  return value && value !== key ? value : fallback;
}

function ProjectSwitcher({ activeProject, t }: { activeProject: Project; t?: Translate }) {
  const { data, setActiveProject } = useWorkspace();
  const chrome = useWorkbenchChrome();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    const root = rootRef.current;
    function handleFocusOut(event: FocusEvent) {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !root?.contains(next)) setOpen(false);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    root?.addEventListener('focusout', handleFocusOut);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      root?.removeEventListener('focusout', handleFocusOut);
    };
  }, [open]);

  return (
    <div className="htw-switcher" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="htw-switcher-button"
        aria-expanded={open}
        aria-controls="htw-project-menu"
        aria-label={`${resolveLabel(t, 'action.switchProject', '切换项目')}：${activeProject.name}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={`htw-project-dot htw-tone-${activeProject.color}`} aria-hidden="true" />
        <span className="htw-switcher-name">{activeProject.name}</span>
        <ChevronDown size={14} className="htw-switcher-chevron" aria-hidden="true" />
      </button>
      {open ? (
        <div
          id="htw-project-menu"
          className="htw-switcher-menu"
          role="group"
          aria-label={resolveLabel(t, 'action.switchProject', '切换项目')}
        >
          <div className="htw-switcher-menu-label">项目空间</div>
          {data.projects.map((project) => {
            const selected = project.id === activeProject.id;
            return (
              <button
                key={project.id}
                type="button"
                aria-current={selected ? 'true' : undefined}
                className={`htw-switcher-item ${selected ? 'htw-is-active' : ''}`}
                onClick={() => {
                  setActiveProject(project.id);
                  chrome.setFocusMode(false);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <span className={`htw-project-dot htw-tone-${project.color}`} aria-hidden="true" />
                <span className="htw-switcher-item-copy">
                  <strong>{project.name}</strong>
                  <small>
                    {project.code} · {PROJECT_STATUS_LABELS[project.status]}
                  </small>
                </span>
                {selected ? <Check size={15} className="htw-switcher-check" aria-hidden="true" /> : null}
              </button>
            );
          })}
          <div className="htw-switcher-separator" />
          <button
            type="button"
            className="htw-switcher-item htw-switcher-create"
            onClick={() => {
              setOpen(false);
              chrome.openProjectForm(activeProject);
            }}
          >
            <Pencil size={15} aria-hidden="true" />
            <span>编辑当前项目</span>
          </button>
          <div className="htw-switcher-separator" />
          <button
            type="button"
            className="htw-switcher-item htw-switcher-create"
            onClick={() => {
              setOpen(false);
              chrome.openProjectForm(null);
            }}
          >
            <Plus size={15} aria-hidden="true" />
            <span>{resolveLabel(t, 'action.newProject', '新建项目')}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function NoProject({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="htw-no-project">
      <span className="htw-no-project-icon" aria-hidden="true">
        <Briefcase size={24} strokeWidth={1.8} />
      </span>
      <h2>还没有项目</h2>
      <p>创建第一个项目，开始记录项目进度、节点、风险、文档与周边关系。</p>
      <button type="button" className="htw-btn htw-btn-primary" onClick={onCreate}>
        <Plus size={16} />
        新建项目
      </button>
    </div>
  );
}

export function WorkbenchPanel({ t }: WorkbenchPanelProps) {
  const {
    data,
    activeProject,
    loading,
    storageStatus,
    storageMode,
    storageWarnings,
    storageNotice,
    saveError,
    storageConflict,
    dismissStorageNotice,
    retrySave,
    reloadFromStorage,
    forceSaveOverwrite,
  } = useWorkspace();
  const [view, setView] = useState<WorkbenchView>('overview');
  const [focusMode, setFocusMode] = useState(false);
  const [reloadingConflict, setReloadingConflict] = useState(false);
  const [projectForm, setProjectForm] = useState<{ open: boolean; project: Project | null }>({
    open: false,
    project: null,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prefs, setPrefs] = useState<WorkbenchPrefs>(() => {
    try {
      return typeof window !== 'undefined'
        ? readWorkbenchPrefs(window.localStorage)
        : { wideLayout: false, ganttZoom: 'fit', overviewGanttOpen: true };
    } catch {
      return { wideLayout: false, ganttZoom: 'fit', overviewGanttOpen: true };
    }
  });
  const { wideLayout, ganttZoom, overviewGanttOpen } = prefs;
  const scrollRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const newProjectButtonRef = useRef<HTMLButtonElement>(null);

  const updatePrefs = useCallback((patch: Partial<WorkbenchPrefs>) => {
    setPrefs((previous) => {
      const next: WorkbenchPrefs = { ...previous, ...patch };
      try {
        writeWorkbenchPrefs(window.localStorage, next);
      } catch {
        // Ignore unavailable localStorage.
      }
      return next;
    });
  }, []);

  const toggleWideLayout = useCallback(() => {
    setPrefs((previous) => {
      const next: WorkbenchPrefs = { ...previous, wideLayout: !previous.wideLayout };
      try {
        writeWorkbenchPrefs(window.localStorage, next);
      } catch {
        // Ignore unavailable localStorage.
      }
      return next;
    });
  }, []);

  const setGanttZoom = useCallback(
    (zoom: StoredGanttZoom) => updatePrefs({ ganttZoom: zoom }),
    [updatePrefs],
  );

  const setOverviewGanttOpen = useCallback(
    (open: boolean) => updatePrefs({ overviewGanttOpen: open }),
    [updatePrefs],
  );

  const totalOverdueCount = useMemo(() => {
    let count = 0;
    for (const project of data.projects) {
      for (const milestone of project.milestones) {
        if (milestoneAttention(milestone).overdue) count += 1;
      }
      for (const todo of project.todos ?? []) {
        if (todoAttention(todo).overdue) count += 1;
      }
    }
    return count;
  }, [data.projects]);

  const chrome = useMemo<WorkbenchChrome>(
    () => ({
      view,
      setView,
      openProjectForm: (project) => setProjectForm({ open: true, project: project ?? null }),
      openSettings: () => setSettingsOpen(true),
      wideLayout,
      toggleWideLayout,
      ganttZoom,
      setGanttZoom,
      overviewGanttOpen,
      setOverviewGanttOpen,
      focusMode,
      setFocusMode,
    }),
    [view, wideLayout, toggleWideLayout, ganttZoom, setGanttZoom, overviewGanttOpen, setOverviewGanttOpen, focusMode],
  );

  // Global keyboard shortcuts when no input or dialog is active.
  useEffect(() => {
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const root = document.querySelector('.htw-root');
      if (!root || root.getClientRects().length === 0) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open], [data-menu-popup], [role="menu"]')) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'w') {
        event.preventDefault();
        toggleWideLayout();
        return;
      }
      if (key === 'g') {
        event.preventDefault();
        setFocusMode((value) => !value);
        return;
      }
      if (event.key === '/') {
        const searchInput = document.querySelector(
          '.htw-root .htw-search-box input, .htw-root .htw-todo-input',
        ) as HTMLInputElement | null;
        if (searchInput) {
          event.preventDefault();
          searchInput.focus();
        }
        return;
      }
      const tabIndex = Number(event.key) - 1;
      if (tabIndex >= 0 && tabIndex < TABS.length && event.key === String(tabIndex + 1)) {
        event.preventDefault();
        setFocusMode(false);
        setView(TABS[tabIndex].id);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleWideLayout]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [view, activeProject?.id, focusMode]);

  async function handleReloadConflict() {
    setReloadingConflict(true);
    try {
      await reloadFromStorage();
    } finally {
      setReloadingConflict(false);
    }
  }

  function downloadUnreadableBackup() {
    if (!storageNotice?.raw) return;
    const blob = new Blob([storageNotice.raw], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hengtu-workspace-unreadable-${todayISO()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const activeTab = TABS.find((tab) => tab.id === view) ?? TABS[0];

  function focusTab(index: number) {
    const next = TABS[(index + TABS.length) % TABS.length];
    setView(next.id);
    window.requestAnimationFrame(() => {
      const nextIndex = TABS.findIndex((tab) => tab.id === next.id);
      tabRefs.current[nextIndex]?.focus();
    });
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusTab(index + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusTab(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusTab(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusTab(TABS.length - 1);
    }
  }

  function renderView() {
    switch (view) {
      case 'progress':
        return <ProgressView />;
      case 'milestones':
        return <MilestonesView />;
      case 'risks':
        return <RisksView />;
      case 'documents':
        return <DocumentsView />;
      case 'relations':
        return <RelationsView />;
      case 'overview':
      default:
        return <OverviewView />;
    }
  }

  if (loading) {
    return (
      <ToastProvider>
        <div className={`htw-root${wideLayout ? ' htw-is-wide' : ''}`}>
          <div className="htw-scroll">
            <div className="htw-content">
              <header className="htw-header" data-window-drag>
                <div className="htw-header-copy">
                  <h1>{resolveLabel(t, 'panel', '项目工作台')}</h1>
                  <span className="htw-local-note">正在读取项目文件夹…</span>
                </div>
              </header>
              <div className="htw-card htw-loading-card" role="status" aria-live="polite">
                <span className="htw-loading-icon" aria-hidden="true">
                  <LoaderCircle size={20} />
                </span>
                <div>
                  <strong>正在读取项目数据</strong>
                  <p>正在从项目文件夹载入项目、节点、风险与文档记录，请稍候。</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </ToastProvider>
    );
  }

  const storageNote =
    storageStatus === 'error'
      ? storageMode === 'filesystem'
        ? '项目文件夹保存失败，请立即处理'
        : '文件存储不可用，当前仅保存在浏览器'
      : storageStatus === 'saving'
        ? '正在保存到项目文件夹…'
        : storageMode === 'filesystem'
          ? '已保存到项目文件夹'
          : '数据保存在当前浏览器';

  return (
    <ToastProvider>
      <WorkbenchChromeContext.Provider value={chrome}>
        <div className={`htw-root${wideLayout ? ' htw-is-wide' : ''}`}>
          <div className="htw-scroll" ref={scrollRef}>
            <div className="htw-content">
              <header className="htw-header" data-window-drag>
                <div className="htw-header-copy">
                  <h1>{resolveLabel(t, 'panel', '项目工作台')}</h1>
                  <span className={`htw-local-note ${storageStatus === 'error' ? 'htw-is-error' : ''}`}>
                    {storageNote}
                  </span>
                </div>
                <div className="htw-header-actions">
                  {data.projects.length > 0 ? (
                    <button
                      type="button"
                      className={`htw-btn htw-btn-secondary htw-focus-btn${focusMode ? ' htw-is-active' : ''}`}
                      aria-pressed={focusMode}
                      title={
                        focusMode
                          ? `${resolveLabel(t, 'action.backToProject', '返回项目')} (g)`
                          : `${resolveLabel(t, 'action.focusView', '全局聚焦')} (g)`
                      }
                      onClick={() => setFocusMode((value) => !value)}
                    >
                      <Compass size={15} aria-hidden="true" />
                      <span>{resolveLabel(t, 'action.focusView', '全局聚焦')}</span>
                      {totalOverdueCount > 0 ? (
                        <em className="htw-focus-badge" aria-label={`${totalOverdueCount} 项逾期`}>
                          {totalOverdueCount > 99 ? '99+' : totalOverdueCount}
                        </em>
                      ) : null}
                    </button>
                  ) : null}
                  {activeProject ? <ProjectSwitcher activeProject={activeProject} t={t} /> : null}
                  <button
                    type="button"
                    className={`htw-icon-button${wideLayout ? ' htw-is-active' : ''}`}
                    aria-pressed={wideLayout}
                    aria-label={resolveLabel(
                      t,
                      wideLayout ? 'action.standardLayout' : 'action.wideLayout',
                      wideLayout ? '恢复居中宽度' : '切换全宽显示',
                    )}
                    title={`${resolveLabel(
                      t,
                      wideLayout ? 'action.standardLayout' : 'action.wideLayout',
                      wideLayout ? '恢复居中宽度' : '切换全宽显示',
                    )} (w)`}
                    onClick={toggleWideLayout}
                  >
                    {wideLayout ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  </button>
                  <button
                    type="button"
                    className="htw-icon-button"
                    aria-label={resolveLabel(t, 'action.settings', '工作区设置')}
                    title={resolveLabel(t, 'action.settings', '工作区设置')}
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Settings2 size={17} />
                  </button>
                  <button
                    ref={newProjectButtonRef}
                    type="button"
                    className="htw-btn htw-btn-primary"
                    aria-label={resolveLabel(t, 'action.newProject', '新建项目')}
                    onClick={() => setProjectForm({ open: true, project: null })}
                  >
                    <Plus size={16} />
                    <span>{resolveLabel(t, 'action.newProject', '新建项目')}</span>
                  </button>
                </div>
              </header>

              {storageWarnings.length > 0 ? (
                <div className="htw-storage-banner" role="status">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <div className="htw-storage-banner-copy">
                    <strong>项目文件夹提示</strong>
                    <p>{storageWarnings.join('；')}</p>
                    <p>无法读取的文件夹仍保留在项目根目录中；可在工作区设置中查看存储位置，修复后刷新页面即可重新载入。</p>
                  </div>
                  <div className="htw-storage-banner-actions">
                    <button
                      type="button"
                      className="htw-btn htw-btn-secondary htw-btn-sm"
                      onClick={() => setSettingsOpen(true)}
                    >
                      打开设置
                    </button>
                  </div>
                </div>
              ) : null}

              {storageConflict ? (
                <div className="htw-storage-banner htw-is-error htw-is-conflict" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <div className="htw-storage-banner-copy">
                    <strong>检测到数据冲突</strong>
                    <p>{storageConflict.message}</p>
                    <p>可能另一个标签页或外部程序刚更新了项目文件夹。请选择加载最新版本，或确认以当前内容覆盖保存。</p>
                  </div>
                  <div className="htw-storage-banner-actions">
                    <button
                      type="button"
                      className="htw-btn htw-btn-primary htw-btn-sm"
                      disabled={reloadingConflict}
                      onClick={() => void handleReloadConflict()}
                    >
                      <RefreshCw size={13} className={reloadingConflict ? 'htw-doc-spinner' : undefined} />
                      重新加载最新数据
                    </button>
                    <button
                      type="button"
                      className="htw-btn htw-btn-secondary htw-btn-sm"
                      onClick={forceSaveOverwrite}
                    >
                      强制覆盖保存
                    </button>
                  </div>
                </div>
              ) : storageNotice ? (
                <div className="htw-storage-banner" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <div className="htw-storage-banner-copy">
                    <strong>本地数据未能读取</strong>
                    <p>{storageNotice.message}</p>
                  </div>
                  <div className="htw-storage-banner-actions">
                    {storageNotice.raw ? (
                      <button
                        type="button"
                        className="htw-btn htw-btn-secondary htw-btn-sm"
                        onClick={downloadUnreadableBackup}
                      >
                        <Download size={14} />
                        下载原数据
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="htw-icon-btn"
                      aria-label="关闭本地数据提示"
                      title="关闭"
                      onClick={dismissStorageNotice}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
              ) : storageStatus === 'error' ? (
                <div className="htw-storage-banner htw-is-error" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <div className="htw-storage-banner-copy">
                    <strong>{storageMode === 'filesystem' ? '项目文件夹保存失败' : '文件存储不可用'}</strong>
                    <p>
                      {saveError ??
                        (storageMode === 'filesystem'
                          ? '当前修改尚未写入项目文件夹，请检查存储目录权限或磁盘空间后重试。'
                          : '当前修改仅保存在浏览器缓存，刷新页面后可能丢失；请检查 Host 插件和存储目录。')}
                    </p>
                  </div>
                  <div className="htw-storage-banner-actions">
                    {storageMode === 'filesystem' ? (
                      <button
                        type="button"
                        className="htw-btn htw-btn-secondary htw-btn-sm"
                        onClick={retrySave}
                      >
                        重试保存
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="htw-btn htw-btn-secondary htw-btn-sm"
                      onClick={() => setSettingsOpen(true)}
                    >
                      打开设置
                    </button>
                  </div>
                </div>
              ) : null}

              {focusMode && data.projects.length > 0 ? (
                <FocusView />
              ) : activeProject ? (
                <>
                  <div className="htw-tabs" role="tablist" aria-label="工作台模块">
                    {TABS.map((tab, index) => {
                      const Icon = tab.icon;
                      const active = view === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          id={`htw-tab-${tab.id}`}
                          aria-selected={active}
                          aria-controls="htw-panel"
                          tabIndex={active ? 0 : -1}
                          ref={(node) => {
                            tabRefs.current[index] = node;
                          }}
                          className={`htw-tab ${active ? 'htw-is-active' : ''}`}
                          onClick={() => setView(tab.id)}
                          onKeyDown={(event) => handleTabKeyDown(event, index)}
                        >
                          <Icon size={16} strokeWidth={1.9} aria-hidden="true" />
                          <span>{resolveLabel(t, tab.key, tab.fallback)}</span>
                        </button>
                      );
                    })}
                  </div>
                  <section
                    key={activeProject.id}
                    className="htw-view"
                    role="tabpanel"
                    id="htw-panel"
                    aria-labelledby={`htw-tab-${activeTab.id}`}
                  >
                    {renderView()}
                  </section>
                </>
              ) : (
                <NoProject onCreate={() => setProjectForm({ open: true, project: null })} />
              )}
            </div>
          </div>

          <ProjectFormModal
            open={projectForm.open}
            project={projectForm.project}
            onClose={() => setProjectForm({ open: false, project: null })}
            fallbackFocusRef={newProjectButtonRef}
          />
          <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        </div>
      </WorkbenchChromeContext.Provider>
    </ToastProvider>
  );
}
