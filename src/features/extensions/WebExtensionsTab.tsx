import type { MbWebExtension } from '../../shared/api/extensionsTypes.ts';
import { useI18n } from '../../i18n/i18n.tsx';

export interface WebExtensionsTabProps {
  items: MbWebExtension[];
  selectedId: string | null;
  pendingPreview: MbWebExtension | null;
  busy: boolean;
  onSelect: (id: string | null) => void;
  onInspectUnpacked: () => void;
  onConfirmInstall: () => void;
  onCancelPreview: () => void;
  onToggle: (id: string, enabled: boolean) => void;
  onPin: (id: string, pinned: boolean) => void;
  onRemove: (item: MbWebExtension) => void;
}

function ExtensionPermissionsList(props: { ext: MbWebExtension }) {
  const { t } = useI18n();
  if (props.ext.permissions.length === 0 && props.ext.hostPermissions.length === 0) {
    return <p>{t('ext.webPermsNone')}</p>;
  }
  return (
    <div>
      {props.ext.permissions.length > 0 && (
        <ul className="ext-perms-list">
          {props.ext.permissions.map((perm) => (
            <li key={perm}>{perm}</li>
          ))}
        </ul>
      )}
      {props.ext.hostPermissions.length > 0 && (
        <>
          <h3 style={{ marginTop: 12 }}>{t('ext.webHostPermsTitle')}</h3>
          <ul className="ext-perms-list">
            {props.ext.hostPermissions.map((host) => (
              <li key={host}>{host}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function WebExtensionsTab(props: WebExtensionsTabProps) {
  const { t } = useI18n();
  const selected = props.selectedId
    ? props.items.find((e) => e.id === props.selectedId) ?? null
    : null;

  if (selected) {
    return (
      <section className="ext-detail" data-testid="web-ext-detail">
        <button className="ext-link ext-details-back" type="button" onClick={() => props.onSelect(null)}>
          ← {t('ext.pageBack')}
        </button>
        <div className="ext-detail-head">
          <div>
            <h1>{selected.name}</h1>
            <p>{selected.description || selected.sourcePath}</p>
          </div>
        </div>
        <div className="ext-card ext-detail-card">
          <div className="ext-row">
            <div>
              <strong>{t('ext.webVersionLabel')}</strong>
              <p>{selected.version} · MV{selected.manifestVersion}</p>
            </div>
            <div className="ext-actions">
              <button
                className={selected.enabled ? 'ext-btn' : 'ext-btn primary'}
                type="button"
                disabled={props.busy}
                onClick={() => props.onToggle(selected.id, !selected.enabled)}
              >
                {selected.enabled ? t('ext.nrDisableBtn') : t('ext.nrEnableBtn')}
              </button>
              {selected.hasAction && (
                <button
                  className="ext-btn"
                  type="button"
                  disabled={props.busy}
                  onClick={() => props.onPin(selected.id, !selected.pinned)}
                >
                  {selected.pinned ? t('ext.nrUnpinBtn') : t('ext.nrPinBtn')}
                </button>
              )}
              <button
                className="ext-btn danger"
                type="button"
                disabled={props.busy}
                onClick={() => props.onRemove(selected)}
              >
                {t('ext.webRemoveBtn')}
              </button>
            </div>
          </div>
          <div className="ext-row">
            <div>
              <strong>{t('ext.webSourceLabel')}</strong>
              <p>{selected.sourcePath}</p>
            </div>
          </div>
        </div>
        <div className="ext-card ext-detail-card">
          <h2>{t('ext.webPermsTitle')}</h2>
          <ExtensionPermissionsList ext={selected} />
        </div>
      </section>
    );
  }

  return (
    <section className="ext-web-section" data-testid="web-extensions-tab">
      <div className="ext-section-head">
        <div>
          <h2>{t('ext.tabWeb')}</h2>
          <p>{t('ext.webSubtitle')}</p>
        </div>
        <button
          className="ext-btn primary"
          type="button"
          disabled={props.busy}
          data-testid="web-ext-load-unpacked"
          onClick={props.onInspectUnpacked}
        >
          {t('ext.webLoadUnpackedBtn')}
        </button>
      </div>

      {props.pendingPreview && (
        <div className="ext-card ext-preview-card" data-testid="web-ext-confirm-card">
          <h2>{t('ext.webConfirmInstallTitle', { name: props.pendingPreview.name })}</h2>
          <p>{props.pendingPreview.version} · {props.pendingPreview.sourcePath}</p>
          <h3>{t('ext.webPermsTitle')}</h3>
          <ExtensionPermissionsList ext={props.pendingPreview} />
          <div className="ext-actions">
            <button className="ext-btn" type="button" onClick={props.onCancelPreview}>
              {t('ext.webCancelBtn')}
            </button>
            <button
              className="ext-btn primary"
              type="button"
              disabled={props.busy}
              data-testid="web-ext-confirm-install"
              onClick={props.onConfirmInstall}
            >
              {t('ext.webConfirmInstallBtn')}
            </button>
          </div>
        </div>
      )}

      {props.items.length === 0 ? (
        <div className="ext-card ext-empty" data-testid="web-ext-empty">
          <div>
            <h3>{t('ext.webEmptyTitle')}</h3>
            <p>{t('ext.webEmptyDesc')}</p>
          </div>
        </div>
      ) : (
        <div className="ext-web-list">
          {props.items.map((item) => (
            <article className="ext-card ext-web-row" key={item.id} data-testid={`web-ext-row-${item.id}`}>
              <div>
                <h3>{item.name}</h3>
                <p>{item.description || item.sourcePath}</p>
                <div className="ext-metadata">
                  <span className={item.enabled ? 'ext-tone-good' : 'ext-tone-muted'}>
                    {item.enabled ? t('ext.webEnabled') : t('ext.webDisabled')}
                  </span>
                  <span>v{item.version}</span>
                  <span>MV{item.manifestVersion}</span>
                </div>
              </div>
              <div className="ext-actions">
                <button
                  className="ext-btn"
                  type="button"
                  data-focus-row={item.id}
                  onClick={() => props.onSelect(item.id)}
                >
                  {t('ext.webDetailsBtn')}
                </button>
                <button
                  className="ext-btn"
                  type="button"
                  disabled={props.busy}
                  onClick={() => props.onToggle(item.id, !item.enabled)}
                >
                  {item.enabled ? t('ext.nrDisableBtn') : t('ext.nrEnableBtn')}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
