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
type SettingsTab = 'provider' | 'tools';

function SettingsPage() {
  const [activeTab, setActiveTab] = React.useState<SettingsTab>('provider');
  const [, setProviders] = React.useState<Provider[]>([]);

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
            <div className="settings-placeholder">
              <div className="settings-placeholder__eyebrow">Tools</div>
              <h2>Plugins management is the next workspace.</h2>
              <p>
                This page is now reserved for plugin and tool management. The next step will
                populate it with loaded tools, plugin status, and refresh controls.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default SettingsPage;
