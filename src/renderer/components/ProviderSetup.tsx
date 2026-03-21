import React, { useState } from 'react';

interface ProviderSetupProps {
  onComplete: () => void;
}

interface ModelOption {
  id: string;
  label: string;
}

type CopilotAuthMode = 'token' | 'device';

interface ProviderConfig {
  copilotClientId?: string;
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
  const [copilotAuthMode, setCopilotAuthMode] = useState<CopilotAuthMode>('device');
  const [apiKey, setApiKey] = useState('');
  const [clientId, setClientId] = useState('');
  const [savedClientId, setSavedClientId] = useState('');
  const [editingSavedClientId, setEditingSavedClientId] = useState(false);
  const [model, setModel] = useState(getDefaultModel('anthropic'));
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [deviceAuthLoading, setDeviceAuthLoading] = useState(false);
  const [deviceAuthState, setDeviceAuthState] = useState<{
    deviceCode: string;
    userCode: string;
    verificationUri: string;
    interval: number;
  } | null>(null);
  const [error, setError] = useState('');

  React.useEffect(() => {
    setModel(getDefaultModel(providerType));
    setModelOptions([]);
    setDeviceAuthState(null);
  }, [providerType]);

  React.useEffect(() => {
    if (providerType !== 'copilot' || copilotAuthMode !== 'device') {
      setEditingSavedClientId(false);
    }
  }, [providerType, copilotAuthMode]);

  React.useEffect(() => {
    // @ts-expect-error electron exposed via preload
    window.electron.ipcRenderer.invoke('provider:get-config').then((config: ProviderConfig) => {
      if (config.copilotClientId) {
        setSavedClientId(config.copilotClientId);
        setClientId(config.copilotClientId);
      }
    }).catch(() => {});
  }, []);

  const effectiveClientId = clientId.trim();
  const hasSavedClientId = Boolean(savedClientId.trim());
  const showClientIdInput = !hasSavedClientId || editingSavedClientId;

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

  const pollForDeviceToken = async (nextClientId: string, deviceCode: string, intervalSeconds: number) => {
    let waitSeconds = intervalSeconds;

    while (true) {
      await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));

      // @ts-expect-error electron exposed via preload
      const result = await window.electron.ipcRenderer.invoke('provider:copilot-device-poll', {
        clientId: nextClientId,
        deviceCode,
      }) as
        | { status: 'pending'; interval: number }
        | { status: 'slow_down'; interval: number }
        | { status: 'authorized'; accessToken: string };

      if (result.status === 'authorized') {
        setApiKey(result.accessToken);
        setDeviceAuthLoading(false);
        return;
      }

      waitSeconds = result.interval;
    }
  };

  const handleStartDeviceAuth = async () => {
    if (providerType !== 'copilot' || !effectiveClientId) {
      return;
    }

    setDeviceAuthLoading(true);
    setError('');

    try {
      // @ts-expect-error electron exposed via preload
      const authState = await window.electron.ipcRenderer.invoke('provider:copilot-device-start', {
        clientId: effectiveClientId,
      }) as {
        deviceCode: string;
        userCode: string;
        verificationUri: string;
        interval: number;
      };

      setDeviceAuthState(authState);
      void pollForDeviceToken(effectiveClientId, authState.deviceCode, authState.interval).catch((err: unknown) => {
        setDeviceAuthLoading(false);
        setError(err instanceof Error ? err.message : 'GitHub device auth failed');
      });
    } catch (err: unknown) {
      setDeviceAuthLoading(false);
      setError(err instanceof Error ? err.message : 'Failed to start GitHub device auth');
    }
  };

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

        {providerType === 'copilot' ? (
          <label>
            Authentication
            <select
              value={copilotAuthMode}
              onChange={(e) => setCopilotAuthMode(e.target.value as CopilotAuthMode)}
            >
              <option value="device">Connect with code</option>
              <option value="token">Use token</option>
            </select>
          </label>
        ) : null}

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
              placeholder="e.g. claude-sonnet-4-20250514"
            />
          )}
        </label>

        <label>
          API Key
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={providerType === 'copilot' ? 'github_pat_... or gho_...' : 'sk-...'}
            disabled={providerType === 'copilot' && copilotAuthMode === 'device'}
          />
        </label>

        {providerType === 'copilot' ? (
          <>
            <div className="provider-form__hint">
              This uses the official GitHub Models endpoint. Device auth requires a GitHub OAuth or GitHub App client ID with device flow enabled.
            </div>
            {copilotAuthMode === 'device' ? (
              <>
                {showClientIdInput ? (
                  <label>
                    Client ID
                    <input
                      type="text"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      placeholder="Iv1...."
                    />
                  </label>
                ) : (
                  <div className="provider-form__device">
                    <div>Using saved Client ID</div>
                    <div>{savedClientId}</div>
                  </div>
                )}
                {hasSavedClientId ? (
                  <button
                    className="provider-form__secondary"
                    type="button"
                    onClick={() => setEditingSavedClientId((current) => !current)}
                  >
                    {editingSavedClientId ? 'Use Saved Client ID' : 'Override Client ID'}
                  </button>
                ) : null}
                <button
                  className="provider-form__secondary"
                  type="button"
                  onClick={handleStartDeviceAuth}
                  disabled={!effectiveClientId || deviceAuthLoading}
                >
                  {deviceAuthLoading ? 'Waiting For Authorization...' : 'Connect with GitHub'}
                </button>
                {deviceAuthState ? (
                  <div className="provider-form__device">
                    <div>Code: <strong>{deviceAuthState.userCode}</strong></div>
                    <div>Open: {deviceAuthState.verificationUri}</div>
                  </div>
                ) : null}
              </>
            ) : null}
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

        <button type="submit" disabled={!apiKey.trim() || loading}>
          {loading ? 'Saving...' : 'Save & Start'}
        </button>
      </form>
    </div>
  );
}

export default ProviderSetup;
