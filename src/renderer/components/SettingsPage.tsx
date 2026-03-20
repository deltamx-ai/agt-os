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
}

type SettingsTab = 'provider' | 'tools';

function SettingsPage() {
  const [activeTab, setActiveTab] = React.useState<SettingsTab>('provider');
  const [, setProviders] = React.useState<Provider[]>([]);
  const [tools, setTools] = React.useState<ToolDefinition[]>([]);
  const [toolsLoading, setToolsLoading] = React.useState(false);
  const [toolsRefreshing, setToolsRefreshing] = React.useState(false);
  const [toolsError, setToolsError] = React.useState('');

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

  React.useEffect(() => {
    if (activeTab !== 'tools') return;
    loadTools();
  }, [activeTab, loadTools]);

  React.useEffect(() => {
    const onPluginsUpdated = (nextTools: ToolDefinition[]) => {
      setTools(nextTools);
      setToolsLoading(false);
      setToolsRefreshing(false);
      setToolsError('');
    };

    // @ts-expect-error electron exposed via preload
    window.electron.ipcRenderer.on('plugins:updated', onPluginsUpdated);

    return () => {
      // @ts-expect-error electron exposed via preload
      window.electron.ipcRenderer.removeListener('plugins:updated', onPluginsUpdated);
    };
  }, []);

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
                      actions beyond refresh will be added next.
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
                </div>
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
                            <h3>{tool.name}</h3>
                            <span className="tool-registry__badge">loaded</span>
                          </div>
                          <p>{tool.description || 'No description provided.'}</p>
                        </article>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default SettingsPage;
