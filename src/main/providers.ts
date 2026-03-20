import { app, safeStorage } from 'electron';
import { join } from 'path';
import fs from 'fs';
import { eq } from 'drizzle-orm';
import { getDb } from './db';
import { providers } from '../shared/schema';

function getKeysPath() {
  return join(app.getPath('userData'), 'provider-keys.json');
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
