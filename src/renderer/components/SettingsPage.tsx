import React from 'react';
import ProviderManager from './ProviderManager';

interface Provider {
  id: string;
  name: string;
  providerType: string;
  model: string;
  baseUrl?: string | null;
  isActive?: boolean | null;
}

interface ToolDefinition {
  name: string;
  description?: string;
  source?: string;
  type?: 'builtin' | 'plugin';
  status?: 'loaded' | 'error';
  error?: string;
}

interface ToolPermission {
  id: string;
  toolName: string;
  allowedPath?: string | null;
  requiresApproval?: boolean | null;
}

interface PluginRecord {
  id: string;
  displayName: string;
  sourcePath: string;
  entryPath?: string;
  kind: 'package' | 'legacy';
  packageName?: string;
  version?: string;
  description?: string;
  apiVersion?: string;
  enabled: boolean;
  status: 'loaded' | 'error';
  error?: string;
  warnings?: string[];
  tools: string[];
}

interface ApprovalLog {
  id: string;
  toolName: string;
  targetPath: string;
  decision: string;
  createdAt: string | number | Date;
}

interface TraceError {
  id: string;
  toolName?: string | null;
  content: string;
  errorMessage?: string | null;
  createdAt: string | number | Date;
}

type SettingsTab = 'provider' | 'tools' | 'permissions' | 'audit';

function SettingsPage() {
  const [activeTab, setActiveTab] = React.useState<SettingsTab>('provider');
  const [, setProviders] = React.useState<Provider[]>([]);
  const [tools, setTools] = React.useState<ToolDefinition[]>([]);
  const [toolsLoading, setToolsLoading] = React.useState(false);
  const [toolsRefreshing, setToolsRefreshing] = React.useState(false);
  const [toolsError, setToolsError] = React.useState('');
  const [plugins, setPlugins] = React.useState<PluginRecord[]>([]);
  const [pluginsLoading, setPluginsLoading] = React.useState(false);
  const [pluginsActionError, setPluginsActionError] = React.useState('');
  const [pluginsNotice, setPluginsNotice] = React.useState('');
  const [permissions, setPermissions] = React.useState<ToolPermission[]>([]);
  const [permissionDrafts, setPermissionDrafts] = React.useState<Record<string, {
    allowedPath: string;
    requiresApproval: boolean;
  }>>({});
  const [permissionsLoading, setPermissionsLoading] = React.useState(false);
  const [permissionsSaving, setPermissionsSaving] = React.useState<Record<string, boolean>>({});
  const [permissionsError, setPermissionsError] = React.useState('');
  const [permissionsNotice, setPermissionsNotice] = React.useState('');
  const [auditLoading, setAuditLoading] = React.useState(false);
  const [auditError, setAuditError] = React.useState('');
  const [approvalLogs, setApprovalLogs] = React.useState<ApprovalLog[]>([]);
  const [traceErrors, setTraceErrors] = React.useState<TraceError[]>([]);

  const loadTools = React.useCallback(async (mode: 'load' | 'refresh' = 'load') => {
    if (mode === 'refresh') {
      setToolsRefreshing(true);
    } else {
      setToolsLoading(true);
    }
    setToolsError('');

    try {
      // @ts-expect-error electron exposed via preload
      const nextTools = await window.electron.ipcRenderer.invoke(
        mode === 'refresh' ? 'plugins:refresh' : 'get-tools'
      );
      setTools(nextTools);
    } catch (error: unknown) {
      setToolsError(error instanceof Error ? error.message : 'Failed to load tools');
    } finally {
      if (mode === 'refresh') {
        setToolsRefreshing(false);
      } else {
        setToolsLoading(false);
      }
    }
  }, []);

  const loadPlugins = React.useCallback(async () => {
    setPluginsLoading(true);
    setPluginsActionError('');

    try {
      // @ts-expect-error electron exposed via preload
      const nextPlugins = await window.electron.ipcRenderer.invoke('plugins:list');
      setPlugins(nextPlugins);
    } catch (error: unknown) {
      setPluginsActionError(error instanceof Error ? error.message : 'Failed to load plugins');
    } finally {
      setPluginsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (activeTab !== 'tools') return;
    loadTools();
    loadPlugins();
  }, [activeTab, loadTools, loadPlugins]);

  React.useEffect(() => {
    const onPluginsUpdated = (nextTools: ToolDefinition[]) => {
      setTools(nextTools);
      setToolsLoading(false);
      setToolsRefreshing(false);
      setToolsError('');
      loadPlugins();
    };

    // @ts-expect-error electron exposed via preload
    window.electron.ipcRenderer.on('plugins:updated', onPluginsUpdated);

    return () => {
      // @ts-expect-error electron exposed via preload
      window.electron.ipcRenderer.removeListener('plugins:updated', onPluginsUpdated);
    };
  }, [loadPlugins]);

  const handleImportPlugin = async () => {
    setPluginsActionError('');
    setPluginsNotice('');

    try {
      // @ts-expect-error electron exposed via preload
      const result = await window.electron.ipcRenderer.invoke('plugins:import-local');
      if (!result) {
        return;
      }

      setPlugins(result.plugins);
      setTools(result.tools);
      setPluginsNotice(`Imported plugin from ${result.importedPath}`);
    } catch (error: unknown) {
      setPluginsActionError(error instanceof Error ? error.message : 'Failed to import plugin');
    }
  };

  const handleSetPluginEnabled = async (sourcePath: string, enabled: boolean) => {
    setPluginsActionError('');
    setPluginsNotice('');

    try {
      // @ts-expect-error electron exposed via preload
      const result = await window.electron.ipcRenderer.invoke('plugins:set-enabled', {
        sourcePath,
        enabled,
      });
      setPlugins(result.plugins);
      setTools(result.tools);
      setPluginsNotice(`${enabled ? 'Enabled' : 'Disabled'} plugin ${sourcePath}`);
    } catch (error: unknown) {
      setPluginsActionError(error instanceof Error ? error.message : 'Failed to update plugin state');
    }
  };

  const handleRemovePlugin = async (sourcePath: string) => {
    setPluginsActionError('');
    setPluginsNotice('');

    try {
      // @ts-expect-error electron exposed via preload
      const result = await window.electron.ipcRenderer.invoke('plugins:remove', {
        sourcePath,
      });
      setPlugins(result.plugins);
      setTools(result.tools);
      setPluginsNotice(`Removed plugin ${sourcePath}`);
    } catch (error: unknown) {
      setPluginsActionError(error instanceof Error ? error.message : 'Failed to remove plugin');
    }
  };

  const loadPermissions = React.useCallback(async () => {
    setPermissionsLoading(true);
    setPermissionsError('');

    try {
      // @ts-expect-error electron exposed via preload
      const nextPermissions = await window.electron.ipcRenderer.invoke('tool-permissions:list');
      setPermissions(nextPermissions);
      setPermissionDrafts(
        Object.fromEntries(
          nextPermissions.map((permission: ToolPermission) => [
            permission.toolName,
            {
              allowedPath: permission.allowedPath || '.',
              requiresApproval: Boolean(permission.requiresApproval),
            },
          ])
        )
      );
    } catch (error: unknown) {
      setPermissionsError(error instanceof Error ? error.message : 'Failed to load permissions');
    } finally {
      setPermissionsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (activeTab !== 'permissions') return;
    loadPermissions();
  }, [activeTab, loadPermissions]);

  const loadAudit = React.useCallback(async () => {
    setAuditLoading(true);
    setAuditError('');

    try {
      // @ts-expect-error electron exposed via preload
      const result = await window.electron.ipcRenderer.invoke('audit:list');
      setApprovalLogs(result.approvals);
      setTraceErrors(result.traceErrors);
    } catch (error: unknown) {
      setAuditError(error instanceof Error ? error.message : 'Failed to load audit records');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (activeTab !== 'audit') return;
    loadAudit();
  }, [activeTab, loadAudit]);

  const updatePermissionDraft = (toolName: string, nextDraft: {
    allowedPath: string;
    requiresApproval: boolean;
  }) => {
    setPermissionDrafts((current) => ({
      ...current,
      [toolName]: nextDraft,
    }));
  };

  const handleSavePermission = async (toolName: string) => {
    const draft = permissionDrafts[toolName];
    if (!draft) return;

    setPermissionsSaving((current) => ({ ...current, [toolName]: true }));
    setPermissionsError('');
    setPermissionsNotice('');

    try {
      // @ts-expect-error electron exposed via preload
      const updated = await window.electron.ipcRenderer.invoke('tool-permissions:update', {
        toolName,
        allowedPath: draft.allowedPath,
        requiresApproval: draft.requiresApproval,
      });

      setPermissions((current) =>
        current.map((permission) =>
          permission.toolName === toolName ? updated : permission
        )
      );
      setPermissionsNotice(`Saved permission policy for ${toolName}.`);
    } catch (error: unknown) {
      setPermissionsError(error instanceof Error ? error.message : 'Failed to save permission');
    } finally {
      setPermissionsSaving((current) => ({ ...current, [toolName]: false }));
    }
  };

  return (
    <div className="settings-page">
      <div className="settings-page__header">
        <div>
          <h1>Settings</h1>
          <p>Manage application integrations and local configuration.</p>
        </div>
      </div>

      <div className="settings-page__body">
        <aside className="settings-nav">
          <button
            className={`settings-nav__item ${activeTab === 'provider' ? 'settings-nav__item--active' : ''}`}
            type="button"
            onClick={() => setActiveTab('provider')}
          >
            Provider
          </button>
          <button
            className={`settings-nav__item ${activeTab === 'tools' ? 'settings-nav__item--active' : ''}`}
            type="button"
            onClick={() => setActiveTab('tools')}
          >
            Tools / Plugins
          </button>
          <button
            className={`settings-nav__item ${activeTab === 'permissions' ? 'settings-nav__item--active' : ''}`}
            type="button"
            onClick={() => setActiveTab('permissions')}
          >
            Permissions
          </button>
          <button
            className={`settings-nav__item ${activeTab === 'audit' ? 'settings-nav__item--active' : ''}`}
            type="button"
            onClick={() => setActiveTab('audit')}
          >
            Audit
          </button>
        </aside>

        <section className="settings-content">
          {activeTab === 'provider' && (
            <ProviderManager onProvidersChange={setProviders} variant="page" />
          )}
          {activeTab === 'tools' && (
            <div className="settings-tools">
              <div className="settings-placeholder">
                <div className="settings-placeholder__top">
                  <div>
                    <div className="settings-placeholder__eyebrow">Tools</div>
                    <h2>Loaded tools</h2>
                    <p>
                      This page shows the tools currently loaded by the app. Plugin lifecycle
                      actions and local package imports are managed here.
                    </p>
                  </div>
                  <button
                    className="settings-placeholder__action"
                    type="button"
                    onClick={() => loadTools('refresh')}
                    disabled={toolsRefreshing}
                  >
                    {toolsRefreshing ? 'Refreshing...' : 'Refresh Plugins'}
                  </button>
                  <button
                    className="settings-placeholder__action"
                    type="button"
                    onClick={handleImportPlugin}
                  >
                    Import Plugin Package
                  </button>
                </div>
              </div>

              {pluginsNotice ? (
                <div className="tool-registry__notice">{pluginsNotice}</div>
              ) : null}
              {pluginsActionError ? (
                <div className="tool-registry__empty tool-registry__empty--error">
                  {pluginsActionError}
                </div>
              ) : null}
              <div className="tool-registry">
                <div className="tool-registry__summary">Installed plugins</div>
                {pluginsLoading ? (
                  <div className="tool-registry__empty">Loading plugins...</div>
                ) : plugins.length === 0 ? (
                  <div className="tool-registry__empty">No local plugins installed.</div>
                ) : (
                  <div className="tool-registry__list">
                    {plugins.map((plugin) => (
                      <article className="tool-registry__item" key={plugin.sourcePath}>
                        <div className="tool-registry__item-top">
                          <div className="tool-registry__title">
                            <h3>{plugin.displayName}</h3>
                            <div className="tool-registry__meta">
                              <span className="tool-registry__source">{plugin.kind}</span>
                              <span>{plugin.enabled ? 'enabled' : 'disabled'}</span>
                            </div>
                          </div>
                          <span className={`tool-registry__badge ${plugin.status === 'error' ? 'tool-registry__badge--error' : ''}`}>
                            {plugin.enabled ? plugin.status : 'disabled'}
                          </span>
                        </div>
                        <div className="plugin-detail-grid">
                          <div className="plugin-detail-row">
                            <span className="plugin-detail-label">Package</span>
                            <span className="plugin-detail-value">{plugin.packageName || 'N/A'}</span>
                          </div>
                          <div className="plugin-detail-row">
                            <span className="plugin-detail-label">Version</span>
                            <span className="plugin-detail-value">{plugin.version || 'N/A'}</span>
                          </div>
                          <div className="plugin-detail-row">
                            <span className="plugin-detail-label">Source</span>
                            <span className="plugin-detail-value">{plugin.sourcePath}</span>
                          </div>
                          <div className="plugin-detail-row">
                            <span className="plugin-detail-label">Entry</span>
                            <span className="plugin-detail-value">{plugin.entryPath || 'N/A'}</span>
                          </div>
                          <div className="plugin-detail-row">
                            <span className="plugin-detail-label">API Version</span>
                            <span className="plugin-detail-value">{plugin.apiVersion || 'N/A'}</span>
                          </div>
                          <div className="plugin-detail-row">
                            <span className="plugin-detail-label">Type</span>
                            <span className="plugin-detail-value">{plugin.kind}</span>
                          </div>
                          <div className="plugin-detail-row">
                            <span className="plugin-detail-label">Description</span>
                            <span className="plugin-detail-value">{plugin.description || 'N/A'}</span>
                          </div>
                          <div className="plugin-detail-row">
                            <span className="plugin-detail-label">Tools</span>
                            <span className="plugin-detail-value">
                              {plugin.tools.length > 0 ? plugin.tools.join(', ') : 'No tools exposed'}
                            </span>
                          </div>
                        </div>
                        {plugin.warnings && plugin.warnings.length > 0 ? (
                          <div className="tool-registry__error">
                            Warnings: {plugin.warnings.join(' · ')}
                          </div>
                        ) : null}
                        <div className="tool-registry__actions">
                          <button
                            className="settings-placeholder__action"
                            type="button"
                            onClick={() => handleSetPluginEnabled(plugin.sourcePath, !plugin.enabled)}
                          >
                            {plugin.enabled ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            className="settings-placeholder__action settings-placeholder__action--danger"
                            type="button"
                            onClick={() => handleRemovePlugin(plugin.sourcePath)}
                          >
                            Uninstall
                          </button>
                        </div>
                        {plugin.error ? <div className="tool-registry__error">{plugin.error}</div> : null}
                      </article>
                    ))}
                  </div>
                )}
              </div>

              <div className="tool-registry">
                {toolsLoading ? (
                  <div className="tool-registry__empty">Loading tools...</div>
                ) : toolsError ? (
                  <div className="tool-registry__empty tool-registry__empty--error">
                    {toolsError}
                  </div>
                ) : tools.length === 0 ? (
                  <div className="tool-registry__empty">
                    No tools loaded. Add plugins to the plugins directory to see them here.
                  </div>
                ) : (
                  <>
                    <div className="tool-registry__summary">{tools.length} tools loaded</div>
                    <div className="tool-registry__list">
                      {tools.map((tool) => (
                        <article className="tool-registry__item" key={tool.name}>
                          <div className="tool-registry__item-top">
                            <div className="tool-registry__title">
                              <h3>{tool.name}</h3>
                              <div className="tool-registry__meta">
                                <span className="tool-registry__source">
                                  {tool.type === 'builtin' ? 'builtin' : 'plugin'}
                                </span>
                                {tool.source ? <span>{tool.source}</span> : null}
                              </div>
                            </div>
                            <span className={`tool-registry__badge ${tool.status === 'error' ? 'tool-registry__badge--error' : ''}`}>
                              {tool.status || 'loaded'}
                            </span>
                          </div>
                          <p>{tool.description || 'No description provided.'}</p>
                          {tool.error ? (
                            <div className="tool-registry__error">{tool.error}</div>
                          ) : null}
                        </article>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          {activeTab === 'permissions' && (
            <div className="settings-tools">
              <div className="settings-placeholder">
                <div className="settings-placeholder__top">
                  <div>
                    <div className="settings-placeholder__eyebrow">Permissions</div>
                    <h2>Tool permission policies</h2>
                    <p>
                      Control which workspace paths a tool can access and whether it should be
                      blocked pending approval.
                    </p>
                  </div>
                </div>
              </div>

              <div className="tool-registry">
                {permissionsLoading ? (
                  <div className="tool-registry__empty">Loading permission policies...</div>
                ) : permissionsError ? (
                  <div className="tool-registry__empty tool-registry__empty--error">
                    {permissionsError}
                  </div>
                ) : permissions.length === 0 ? (
                  <div className="tool-registry__empty">No tool permissions configured.</div>
                ) : (
                  <>
                    {permissionsNotice && (
                      <div className="tool-registry__notice">{permissionsNotice}</div>
                    )}
                    <div className="permission-list">
                      {permissions.map((permission) => {
                        const draft = permissionDrafts[permission.toolName] || {
                          allowedPath: permission.allowedPath || '.',
                          requiresApproval: Boolean(permission.requiresApproval),
                        };

                        return (
                          <article className="permission-card" key={permission.id}>
                            <div className="permission-card__top">
                              <div>
                                <h3>{permission.toolName}</h3>
                                <p>Current workspace scope for this tool.</p>
                              </div>
                              <button
                                className="settings-placeholder__action"
                                type="button"
                                onClick={() => handleSavePermission(permission.toolName)}
                                disabled={Boolean(permissionsSaving[permission.toolName])}
                              >
                                {permissionsSaving[permission.toolName] ? 'Saving...' : 'Save'}
                              </button>
                            </div>

                            <label className="permission-card__field">
                              Allowed Path
                              <input
                                type="text"
                                value={draft.allowedPath}
                                onChange={(event) =>
                                  updatePermissionDraft(permission.toolName, {
                                    ...draft,
                                    allowedPath: event.target.value,
                                  })
                                }
                                placeholder="."
                              />
                            </label>

                            <label className="permission-card__checkbox">
                              <input
                                type="checkbox"
                                checked={draft.requiresApproval}
                                onChange={(event) =>
                                  updatePermissionDraft(permission.toolName, {
                                    ...draft,
                                    requiresApproval: event.target.checked,
                                  })
                                }
                              />
                              <span>Require approval before this tool can access files</span>
                            </label>
                          </article>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          {activeTab === 'audit' && (
            <div className="settings-tools">
              <div className="settings-placeholder">
                <div className="settings-placeholder__top">
                  <div>
                    <div className="settings-placeholder__eyebrow">Audit</div>
                    <h2>Recent approvals and failures</h2>
                    <p>
                      Review recent approval decisions and the latest tool execution failures from
                      one place.
                    </p>
                  </div>
                  <button
                    className="settings-placeholder__action"
                    type="button"
                    onClick={loadAudit}
                    disabled={auditLoading}
                  >
                    {auditLoading ? 'Refreshing...' : 'Refresh Audit'}
                  </button>
                </div>
              </div>

              {auditError ? (
                <div className="tool-registry__empty tool-registry__empty--error">{auditError}</div>
              ) : null}

              <div className="audit-grid">
                <div className="tool-registry">
                  <div className="tool-registry__summary">Recent approval decisions</div>
                  {approvalLogs.length === 0 ? (
                    <div className="tool-registry__empty">No approval records yet.</div>
                  ) : (
                    <div className="audit-list">
                      {approvalLogs.map((entry) => (
                        <article className="audit-item" key={entry.id}>
                          <div className="audit-item__top">
                            <div className="audit-item__name">{entry.toolName}</div>
                            <div className={`tool-registry__badge ${entry.decision === 'denied' ? 'tool-registry__badge--error' : ''}`}>
                              {entry.decision}
                            </div>
                          </div>
                          <div className="audit-item__meta">{entry.targetPath}</div>
                          <div className="audit-item__meta">
                            {new Date(entry.createdAt).toLocaleString()}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>

                <div className="tool-registry">
                  <div className="tool-registry__summary">Recent tool failures</div>
                  {traceErrors.length === 0 ? (
                    <div className="tool-registry__empty">No tool failures recorded.</div>
                  ) : (
                    <div className="audit-list">
                      {traceErrors.map((entry) => (
                        <article className="audit-item" key={entry.id}>
                          <div className="audit-item__top">
                            <div className="audit-item__name">{entry.toolName || 'agent'}</div>
                            <div className="tool-registry__badge tool-registry__badge--error">
                              error
                            </div>
                          </div>
                          <div className="audit-item__error">
                            {entry.errorMessage || entry.content}
                          </div>
                          <div className="audit-item__meta">
                            {new Date(entry.createdAt).toLocaleString()}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default SettingsPage;
