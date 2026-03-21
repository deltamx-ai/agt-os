import React, { useState } from 'react';

interface ProviderSetupProps {
  onComplete: () => void;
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

function getDefaultBaseUrl(providerType: string) {
  return providerType === 'copilot' ? 'https://models.github.ai/inference' : undefined;
}

function ProviderSetup({ onComplete }: ProviderSetupProps) {
  const [providerType, setProviderType] = useState('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(getDefaultModel('anthropic'));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  React.useEffect(() => {
    setModel(getDefaultModel(providerType));
  }, [providerType]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;

    setLoading(true);
    setError('');

    try {
      // @ts-expect-error electron exposed via preload
      await window.electron.ipcRenderer.invoke('provider:add', {
        name: getProviderName(providerType),
        providerType,
        model,
        baseUrl: getDefaultBaseUrl(providerType),
        apiKey: apiKey.trim(),
      });
      onComplete();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save provider');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="provider-overlay">
      <form className="provider-form" onSubmit={handleSubmit}>
        <h2>Configure AI Provider</h2>
        <p>Set up your API key to get started.</p>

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
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. claude-sonnet-4-20250514"
          />
        </label>

        <label>
          API Key
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={providerType === 'copilot' ? 'github_pat_... or gho_...' : 'sk-...'}
          />
        </label>

        {providerType === 'copilot' ? (
          <div className="provider-form__hint">
            This uses the official GitHub Models endpoint and requires a GitHub token with access to models.
          </div>
        ) : null}

        {error && <div className="provider-form__error">{error}</div>}

        <button type="submit" disabled={!apiKey.trim() || loading}>
          {loading ? 'Saving...' : 'Save & Start'}
        </button>
      </form>
    </div>
  );
}

export default ProviderSetup;
