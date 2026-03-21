import { app, safeStorage } from 'electron';
import { join } from 'path';
import fs from 'fs';
import { eq } from 'drizzle-orm';
import { getDb } from './db';
import { providers } from '../shared/schema';

const GITHUB_MODELS_CATALOG_URL = 'https://models.github.ai/catalog/models';
const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';
const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';

function getKeysPath() {
  return join(app.getPath('userData'), 'provider-keys.json');
}

function getProviderConfigPath() {
  return join(app.getPath('userData'), 'provider-config.json');
}

function readKeys(): Record<string, string> {
  const keysPath = getKeysPath();
  if (!fs.existsSync(keysPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(keysPath, 'utf-8'));
  } catch {
    return {};
  }
}

function writeKeys(keys: Record<string, string>) {
  fs.writeFileSync(getKeysPath(), JSON.stringify(keys, null, 2), 'utf-8');
}

function readProviderConfig(): {
  copilotClientId?: string;
} {
  const configPath = getProviderConfigPath();
  if (!fs.existsSync(configPath)) return {};

  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch {
    return {};
  }
}

function writeProviderConfig(config: {
  copilotClientId?: string;
}) {
  fs.writeFileSync(getProviderConfigPath(), JSON.stringify(config, null, 2), 'utf-8');
}

function encryptKey(apiKey: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(apiKey).toString('base64');
  }
  console.warn('[agt-os] safeStorage not available, storing key in plaintext');
  return `plain:${apiKey}`;
}

function decryptKey(stored: string): string {
  if (stored.startsWith('plain:')) {
    return stored.slice(6);
  }
  return safeStorage.decryptString(Buffer.from(stored, 'base64'));
}

export function addProvider(data: {
  name: string;
  providerType: string;
  baseUrl?: string;
  model: string;
  apiKey: string;
}) {
  const db = getDb();
  const id = crypto.randomUUID();

  db.insert(providers).values({
    id,
    name: data.name,
    providerType: data.providerType,
    baseUrl: data.baseUrl ?? null,
    model: data.model,
    isActive: false,
    createdAt: new Date(),
  }).run();

  const keys = readKeys();
  keys[id] = encryptKey(data.apiKey);
  writeKeys(keys);

  return id;
}

export function getProviders() {
  return getDb().select().from(providers).all();
}

export function getProviderWithKey(id: string) {
  const db = getDb();
  const provider = db.select().from(providers).where(eq(providers.id, id)).get();
  if (!provider) return null;

  const keys = readKeys();
  const apiKey = keys[id] ? decryptKey(keys[id]) : null;
  return { ...provider, apiKey };
}

export function getActiveProvider() {
  const db = getDb();
  const provider = db.select().from(providers).where(eq(providers.isActive, true)).get();
  if (!provider) return null;

  const keys = readKeys();
  const apiKey = keys[provider.id] ? decryptKey(keys[provider.id]) : null;
  return { ...provider, apiKey };
}

export function setActiveProvider(id: string) {
  const db = getDb();
  db.update(providers).set({ isActive: false }).run();
  db.update(providers).set({ isActive: true }).where(eq(providers.id, id)).run();
}

export function deleteProvider(id: string) {
  const db = getDb();
  db.delete(providers).where(eq(providers.id, id)).run();

  const keys = readKeys();
  delete keys[id];
  writeKeys(keys);
}

export function getProviderConfig() {
  return readProviderConfig();
}

export function updateProviderConfig(config: {
  copilotClientId?: string;
}) {
  const current = readProviderConfig();
  const next = {
    ...current,
    copilotClientId: config.copilotClientId?.trim() || '',
  };
  writeProviderConfig(next);
  return next;
}

export async function listCopilotModels(apiKey: string) {
  if (!apiKey.trim()) {
    throw new Error('GitHub token is required to load models');
  }

  const response = await fetch(GITHUB_MODELS_CATALOG_URL, {
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      'X-GitHub-Api-Version': '2022-11-28',
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Failed to load Copilot models (${response.status}): ${detail || response.statusText}`);
  }

  const payload = await response.json() as unknown;
  const rawModels = Array.isArray(payload)
    ? payload
    : typeof payload === 'object' && payload && 'data' in payload && Array.isArray((payload as { data?: unknown[] }).data)
      ? (payload as { data: unknown[] }).data
      : [];

  const models = rawModels
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const candidate = item as Record<string, unknown>;
      const id = candidate.id || candidate.name || candidate.model;
      const label = candidate.name || candidate.id || candidate.model;
      if (typeof id !== 'string' || typeof label !== 'string') return null;
      return {
        id,
        label,
      };
    })
    .filter((item): item is { id: string; label: string } => Boolean(item))
    .sort((left, right) => left.label.localeCompare(right.label));

  return models;
}

export async function startCopilotDeviceAuth(clientId: string) {
  const trimmedClientId = clientId.trim();
  if (!trimmedClientId) {
    throw new Error('GitHub client ID is required');
  }

  const response = await fetch(GITHUB_DEVICE_CODE_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: trimmedClientId,
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Failed to start GitHub device auth (${response.status}): ${detail || response.statusText}`);
  }

  const payload = await response.json() as {
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
    error?: string;
    error_description?: string;
  };

  if (!payload.device_code || !payload.user_code || !payload.verification_uri) {
    throw new Error(payload.error_description || payload.error || 'Invalid device auth response');
  }

  return {
    deviceCode: payload.device_code,
    userCode: payload.user_code,
    verificationUri: payload.verification_uri,
    expiresIn: payload.expires_in || 900,
    interval: payload.interval || 5,
  };
}

export async function pollCopilotDeviceAuth(input: {
  clientId: string;
  deviceCode: string;
}) {
  const response = await fetch(GITHUB_ACCESS_TOKEN_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: input.clientId.trim(),
      device_code: input.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Failed to complete GitHub device auth (${response.status}): ${detail || response.statusText}`);
  }

  const payload = await response.json() as {
    access_token?: string;
    token_type?: string;
    error?: string;
    error_description?: string;
    interval?: number;
  };

  if (payload.access_token) {
    return {
      status: 'authorized' as const,
      accessToken: payload.access_token,
      tokenType: payload.token_type || 'bearer',
    };
  }

  if (payload.error === 'authorization_pending') {
    return {
      status: 'pending' as const,
      interval: payload.interval || 5,
    };
  }

  if (payload.error === 'slow_down') {
    return {
      status: 'slow_down' as const,
      interval: payload.interval || 10,
    };
  }

  throw new Error(payload.error_description || payload.error || 'GitHub device auth failed');
}
