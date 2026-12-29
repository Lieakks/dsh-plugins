/**
 * DSH Client plugin entry for the project workbench.
 *
 * The workbench is a native main-panel plugin: the DSH sidebar gains one icon,
 * and selecting it renders the full workbench without an iframe or a second app.
 * Project data is persisted by the Host in per-project folders, with browser
 * localStorage kept as a fallback cache.
 */
import { Component, useEffect, useState, type ReactNode } from 'react';
import cssText from './styles/workbench.css';
import { WorkbenchPanel } from './WorkbenchPanel';
import { en, NS, zh } from './locales';
import { WorkspaceProvider } from './store/WorkspaceContext';

const PANEL_ID = 'project-workbench';

interface ClientContext {
  effect: (callback: () => void | (() => void), label?: string) => void;
  locale: {
    bind: (namespace: string) => (key: string) => string;
    register: (namespace: string, dictionaries: Record<string, Record<string, string>>) => () => void;
    subscribe?: (listener: () => void) => () => void;
  };
  slots: {
    inject: (key: string, callback: () => unknown) => unknown;
    register: (options: Record<string, unknown>, component: unknown) => unknown;
  };
}

/** Required Client services. */
export const inject = ['slots', 'locale'];

interface RootProps {
  /** Translation seat injected by the DSH slot. */
  t?: (key: string) => string;
  /** Optional locale change subscription for live language switching. */
  subscribeLocale?: (listener: () => void) => () => void;
}

class WorkbenchErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error('Project workbench failed to render:', error);
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="htw-root">
          <div className="htw-content htw-error-boundary">
            <h2>项目工作台暂时无法显示</h2>
            <p>请刷新页面重试。已保存的项目数据不会被清除。</p>
            <button type="button" className="htw-btn htw-btn-primary" onClick={() => window.location.reload()}>
              重新加载
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Slot entry: gives the panel its own local workspace store and a render-error fallback. */
function WorkbenchRoot(props: RootProps) {
  const [, setLocaleRevision] = useState(0);
  useEffect(() => {
    if (typeof props.subscribeLocale !== 'function') return undefined;
    return props.subscribeLocale(() => setLocaleRevision((value) => value + 1));
  }, [props.subscribeLocale]);
  return (
    <WorkbenchErrorBoundary>
      <WorkspaceProvider>
        <WorkbenchPanel t={props.t} />
      </WorkspaceProvider>
    </WorkbenchErrorBoundary>
  );
}

/** Sidebar entry glyph, drawn in the host's current text colour. */
function SidebarPanelIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 7.6V6.2C9 5.54 9.54 5 10.2 5h3.6c.66 0 1.2.54 1.2 1.2v1.4" />
      <rect x="3.5" y="7.6" width="17" height="11.4" rx="2.6" />
      <path d="M3.5 12.2h17" />
      <path d="M10.5 12.2v1.9h3v-1.9" />
    </svg>
  );
}

/**
 * Register the workbench panel, its locale dictionaries, and one scoped stylesheet.
 * @param ctx - browser services used by these contributions.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS);
  const subscribeLocale = (listener: () => void) =>
    typeof ctx.locale.subscribe === 'function' ? ctx.locale.subscribe(listener) : () => undefined;
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'hengtu-workbench: locale dictionaries');

  ctx.effect(() => {
    document.querySelectorAll('style[data-hengtu-workbench]').forEach((node) => node.remove());
    const style = document.createElement('style');
    style.setAttribute('data-hengtu-workbench', '');
    style.textContent = cssText;
    document.head.appendChild(style);
    return () => style.remove();
  }, 'hengtu-workbench: styles');

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({ subscribeLocale }),
      },
      WorkbenchRoot,
    ),
  );

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 30,
        locale: NS,
        label: () => t('panel'),
      },
      SidebarPanelIcon,
    ),
  );
}
