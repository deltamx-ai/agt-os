import React, { useEffect, useState } from 'react';

interface Provider {
  id: string;
  name: string;
  providerType: string;
  model: string;
  baseUrl?: string | null;
  isActive?: boolean | null;
}

interface ProviderManagerProps {
  onProvidersChange: (providers: Provider[]) => void;
  variant?: 'modal' | 'page';
}

interface ModelOption {
  id: string;
  label: string;
}

function getDefaultModel(providerType: string) {
  switch (providerType) {
    case 'openai':
      return 'gpt-4o-mini';
    case 'copilot':
      return 'openai/gpt-4.1';
    case 'anthropic':
    default:
      return 'claude-sonnet-4-20250514';
  }
}

function getDefaultBaseUrl(providerType: string) {
  return providerType === 'copilot' ? 'https://models.github.ai/inference' : '';
}

function getProviderName(providerType: string) {
  switch (providerType) {
    case 'copilot':
      return 'GitHub Copilot';
    case 'openai':
      return 'OpenAI';
    case 'anthropic':
    default:
      return 'Anthropic';
  }
}

function getApiKeyPlaceholder(providerType: string) {
  return providerType === 'copilot' ? 'github_pat_... or gho_...' : 'sk-...';
}

function ProviderManager({ onProvidersChange, variant = 'modal' }: ProviderManagerProps) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerType, setProviderType] = useState('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(getDefaultModel('anthropic'));
  const [baseUrl, setBaseUrl] = useState('');
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function loadProviders() {
    setLoading(true);
    setError('');

    try {
      // @ts-expect-error electron exposed via preload
      const nextProviders = await window.electron.ipcRenderer.invoke('provider:list');
      setProviders(nextProviders);
      onProvidersChange(nextProviders);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load providers');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProviders();
  }, []);

  useEffect(() => {
    setModel(getDefaultModel(providerType));
    setBaseUrl(getDefaultBaseUrl(providerType));
    setModelOptions([]);
  }, [providerType]);

  const handleFetchModels = async () => {
    if (providerType !== 'copilot' || !apiKey.trim()) {
      return;
    }

    setModelsLoading(true);
    setError('');

    try {
      // @ts-expect-error electron exposed via preload
      const models = await window.electron.ipcRenderer.invoke('provider:list-copilot-models', {
        apiKey: apiKey.trim(),
      }) as ModelOption[];
      setModelOptions(models);
      if (models.length > 0) {
        setModel(models[0].id);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load Copilot models');
    } finally {
      setModelsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;

    setSubmitting(true);
    setError('');

    try {
      // @ts-expect-error electron exposed via preload
      await window.electron.ipcRenderer.invoke('provider:add', {
        name: getProviderName(providerType),
        providerType,
        model: model.trim(),
        baseUrl: baseUrl.trim() || undefined,
        apiKey: apiKey.trim(),
      });

      setApiKey('');
      setBaseUrl('');
      await loadProviders();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save provider');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetActive = async (id: string) => {
    setError('');

    try {
      // @ts-expect-error electron exposed via preload
      await window.electron.ipcRenderer.invoke('provider:set-active', id);
      await loadProviders();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to activate provider');
    }
  };

  const handleDelete = async (id: string) => {
    setError('');

    try {
      // @ts-expect-error electron exposed via preload
      await window.electron.ipcRenderer.invoke('provider:delete', id);
      await loadProviders();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete provider');
    }
  };

  const content = (
    <>
      <div className="provider-panel__header">
        <div>
          <h2>Provider Management</h2>
          <p>Manage models, switch active provider, and add new API keys.</p>
        </div>
      </div>

      <div className="provider-manager">
        <section className="provider-card provider-card--list">
          <div className="provider-card__title">Configured Providers</div>
          {loading ? (
            <div className="provider-manager__empty">Loading providers...</div>
          ) : providers.length === 0 ? (
            <div className="provider-manager__empty">No provider configured yet.</div>
          ) : (
            <div className="provider-list">
              {providers.map((provider) => (
                <div className="provider-list__item" key={provider.id}>
                  <div className="provider-list__meta">
                    <div className="provider-list__name">
                      {provider.name}
                      {provider.isActive ? (
                        <span className="provider-list__badge">Active</span>
                      ) : null}
                    </div>
                    <div className="provider-list__detail">{provider.model}</div>
                    {provider.baseUrl ? (
                      <div className="provider-list__detail">{provider.baseUrl}</div>
                    ) : null}
                  </div>
                  <div className="provider-list__actions">
                    {!provider.isActive && (
                      <button type="button" onClick={() => handleSetActive(provider.id)}>
                        Set Active
                      </button>
                    )}
                    <button
                      type="button"
                      className="provider-list__delete"
                      onClick={() => handleDelete(provider.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="provider-card">
          <div className="provider-card__title">Add Provider</div>
          <form className="provider-form" onSubmit={handleSubmit}>
            <label>
              Provider
              <select value={providerType} onChange={(e) => setProviderType(e.target.value)}>
                <option value="anthropic">Anthropic</option>
                <option value="openai">OpenAI</option>
                <option value="copilot">GitHub Copilot</option>
              </select>
            </label>

            <label>
              Model
              {providerType === 'copilot' && modelOptions.length > 0 ? (
                <select value={model} onChange={(e) => setModel(e.target.value)}>
                  {modelOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Model name"
                />
              )}
            </label>

            <label>
              Base URL
              <input
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={providerType === 'copilot' ? 'https://models.github.ai/inference' : 'Optional custom endpoint'}
              />
            </label>

            <label>
              API Key
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={getApiKeyPlaceholder(providerType)}
              />
            </label>

            {providerType === 'copilot' ? (
              <>
                <div className="provider-form__hint">
                  Use a GitHub token that can access GitHub Models. Default endpoint is the official GitHub Models inference API.
                </div>
                <button
                  className="provider-form__secondary"
                  type="button"
                  onClick={handleFetchModels}
                  disabled={!apiKey.trim() || modelsLoading}
                >
                  {modelsLoading ? 'Loading Models...' : 'Load Models'}
                </button>
              </>
            ) : null}

            {error && <div className="provider-form__error">{error}</div>}

            <button type="submit" disabled={!apiKey.trim() || !model.trim() || submitting}>
              {submitting ? 'Saving...' : 'Add Provider'}
            </button>
          </form>
        </section>
      </div>
    </>
  );

  if (variant === 'page') {
    return <div className="provider-page">{content}</div>;
  }

  return (
    <div className="provider-overlay">
      <div className="provider-panel">{content}</div>
    </div>
  );
}

export default ProviderManager;
