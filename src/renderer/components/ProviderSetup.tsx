import React, { useState } from 'react';

interface ProviderSetupProps {
  onComplete: () => void;
}

function ProviderSetup({ onComplete }: ProviderSetupProps) {
  const [providerType, setProviderType] = useState('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('claude-sonnet-4-20250514');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;

    setLoading(true);
    setError('');

    try {
      // @ts-expect-error electron exposed via preload
      await window.electron.ipcRenderer.invoke('provider:add', {
        name: providerType.charAt(0).toUpperCase() + providerType.slice(1),
        providerType,
        model,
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
            placeholder="sk-..."
          />
        </label>

        {error && <div className="provider-form__error">{error}</div>}

        <button type="submit" disabled={!apiKey.trim() || loading}>
          {loading ? 'Saving...' : 'Save & Start'}
        </button>
      </form>
    </div>
  );
}

export default ProviderSetup;
