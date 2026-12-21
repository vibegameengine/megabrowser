import { useEffect, useRef } from 'react';
import './extensions.css';
import { useI18n } from '../../i18n/i18n.tsx';
import type { ExtensionsController } from '../../features/extensions/extensionsStore.ts';
import { formatBytesCompact } from '../../features/extensions/extensionsStore.ts';
import { WebExtensionsTab } from '../../features/extensions/WebExtensionsTab.tsx';
import { canInstallAndEnable, NeuralRenderingCard } from '../../features/neural-rendering/NeuralRenderingCard.tsx';
import { NeuralRenderingDetail } from '../../features/neural-rendering/NeuralRenderingDetail.tsx';

export interface ExtensionsPageProps {
  controller: ExtensionsController;
  activeTab: 'modules' | 'web';
  detailId: string | null;
  onChangeTab: (tab: 'modules' | 'web') => void;
  onSelectDetail: (id: string | null) => void;
  onOpenDemo: (url: string) => void;
  onToast: (message: string) => void;
  onBack?: () => void;
  onClose: () => void;
}

export function ExtensionsPage(props: ExtensionsPageProps) {
  const { t } = useI18n();
  const { controller } = props;
  const lastRowRef = useRef<string | null>(null);

  useEffect(() => {
    void controller.refresh();
  }, [controller]);

  useEffect(() => {
    if (!props.detailId && lastRowRef.current) {
      const target = document.querySelector<HTMLElement>(
        `[data-focus-row="${CSS.escape(lastRowRef.current)}"]`,
      );
      if (target) target.focus();
      lastRowRef.current = null;
    }
  }, [props.detailId, props.activeTab]);

  const openDetail = (id: string) => {
    lastRowRef.current = id;
    props.onSelectDetail(id);
  };

  const status = controller.status;

  const handleInstallRuntime = async () => {
    const res = await controller.installRuntime();
    if (!res.ok) return;
    if (status && canInstallAndEnable(status) && res.status?.nr.modelValid && !res.status.nr.enabled) {
      const enabledRes = await controller.setNrEnabled(true);
      if (enabledRes.ok) {
        props.onToast(t('ext.nrEnabledToast'));
        return;
      }
    }
    props.onToast(t('ext.nrRuntimeInstalledToast'));
  };

  const handleImportModel = async () => {
    const res = await controller.importModel();
    if (res.ok) props.onToast(t('ext.nrModelImportedToast'));
  };

  const handleToggleNr = async (enabled: boolean) => {
    const res = await controller.setNrEnabled(enabled);
    if (res.ok) props.onToast(t(enabled ? 'ext.nrEnabledToast' : 'ext.nrDisabledToast'));
  };

  const handleUninstallNr = async () => {
    const res = await controller.uninstallNr();
    if (res.ok) {
      props.onToast(t('ext.nrUninstallDone', { size: formatBytesCompact(res.freedBytes ?? 0) }));
      props.onSelectDetail(null);
    }
  };

  const handleConfirmWebExt = async () => {
    const res = await controller.confirmInstallPendingWebExt();
    if (res.ok && res.installed) {
      props.onToast(t('ext.webInstalledToast', { name: res.installed.name }));
    }
  };

  const handleRemoveWebExt = async (item: { id: string; name: string }) => {
    const res = await controller.removeWebExt(item.id);
    if (res.ok) {
      props.onToast(t('ext.webRemovedToast', { name: item.name }));
      props.onSelectDetail(null);
    }
  };

  if (props.detailId === 'magma-nr' && status) {
    return (
      <main className="ext-screen" data-testid="extensions-screen">
        <div className="ext-container">
          <NeuralRenderingDetail
            status={status}
            busy={controller.busy}
            lastError={controller.lastError}
            onBack={() => props.onSelectDetail(null)}
            onDone={props.onClose}
            onRecheck={() => void controller.recheck()}
            onInstallRuntime={() => void handleInstallRuntime()}
            onImportModel={() => void handleImportModel()}
            onToggleEnabled={(en) => void handleToggleNr(en)}
            onTogglePinned={(pin) => void controller.setNrPinned(pin)}
            onOpenDemo={() => props.onOpenDemo(status.nr.demoUrl)}
            onRevokeOrigin={(origin) => void controller.revokeOrigin(origin)}
            onUninstall={() => void handleUninstallNr()}
          />
        </div>
      </main>
    );
  }

  return (
    <main className="ext-screen" data-testid="extensions-screen">
      <div className="ext-container">
        <div className="ext-page-head">
          <div className="ext-page-head-left">
            <button
              className="ext-btn"
              type="button"
              data-testid="extensions-back-btn"
              onClick={() => (props.onBack ?? props.onClose)()}
            >
              ← {t('ext.back')}
            </button>
            <h1>{t('ext.pageTitle')}</h1>
          </div>
          <div className="ext-page-head-actions">
            <button className="ext-btn primary" type="button" onClick={props.onClose}>
              {t('settings.done')}
            </button>
          </div>
        </div>

        {!props.detailId && (
          <nav className="ext-tabs-nav" aria-label={t('ext.pageTitle')}>
            <button
              type="button"
              data-testid="ext-tab-modules"
              aria-current={props.activeTab === 'modules' ? 'page' : undefined}
              onClick={() => props.onChangeTab('modules')}
            >
              {t('ext.tabModules')}
            </button>
            <button
              type="button"
              data-testid="ext-tab-web"
              aria-current={props.activeTab === 'web' ? 'page' : undefined}
              onClick={() => props.onChangeTab('web')}
            >
              {t('ext.tabWeb')}
            </button>
          </nav>
        )}

        {controller.lastError && <p className="ext-notice" role="alert">{controller.lastError}</p>}

        {props.activeTab === 'modules' ? (
          <section className="ext-modules-section" data-testid="ext-modules-panel">
            <div className="ext-section-head">
              <div>
                <h2>{t('ext.tabModules')}</h2>
                <p>{t('ext.modulesSubtitle')}</p>
              </div>
            </div>
            {status ? (
              <NeuralRenderingCard
                status={status}
                busy={controller.busy}
                onConfigure={() => openDetail('magma-nr')}
                onInstallRuntime={() => void handleInstallRuntime()}
                onImportModel={() => void handleImportModel()}
                onEnable={() => void handleToggleNr(true)}
                onOpenDemo={() => props.onOpenDemo(status.nr.demoUrl)}
                onRecheck={() => void controller.recheck()}
              />
            ) : (
              <div className="ext-card ext-empty">
                <p>{t('ext.busyWorking')}</p>
              </div>
            )}
          </section>
        ) : (
          <WebExtensionsTab
            items={status?.webExtensions ?? []}
            selectedId={props.detailId}
            pendingPreview={controller.pendingWebPreview}
            busy={controller.busy}
            onSelect={(id) => (id ? openDetail(id) : props.onSelectDetail(null))}
            onInspectUnpacked={() => void controller.inspectUnpacked()}
            onConfirmInstall={() => void handleConfirmWebExt()}
            onCancelPreview={() => controller.cancelWebPreview()}
            onToggle={(id, en) => void controller.setWebExtEnabled(id, en)}
            onPin={(id, pin) => void controller.setWebExtPinned(id, pin)}
            onRemove={(item) => void handleRemoveWebExt(item)}
          />
        )}
      </div>
    </main>
  );
}
