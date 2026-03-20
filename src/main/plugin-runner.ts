import { pathToFileURL } from 'url';
import childProcess from 'child_process';
import dns from 'dns';
import dgram from 'dgram';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import tls from 'tls';
import workerThreads from 'worker_threads';

interface RunnerRequest {
  pluginEntry: string;
  input: unknown;
}

interface RunnerResultMessage {
  type: 'result';
  ok: boolean;
  result?: unknown;
  error?: string;
}

interface ToolCallMessage {
  type: 'tool-call';
  requestId: string;
  toolName: string;
  input: unknown;
}

interface ToolResponseMessage {
  type: 'tool-response';
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

const READ_ONLY_FS_METHODS = [
  'accessSync',
  'createReadStream',
  'existsSync',
  'lstatSync',
  'openSync',
  'readFileSync',
  'readdirSync',
  'readlinkSync',
  'realpathSync',
  'statSync',
] as const;

function deny(message: string) {
  return () => {
    throw new Error(message);
  };
}

function hardenRuntime() {
  for (const key of Object.keys(process.env)) {
    delete process.env[key];
  }

  Object.freeze(process.env);

  process.chdir = deny('Plugins cannot change the working directory');

  const denyProcessSpawn = deny('Plugins cannot spawn child processes');
  childProcess.exec = denyProcessSpawn as typeof childProcess.exec;
  childProcess.execFile = denyProcessSpawn as typeof childProcess.execFile;
  childProcess.execFileSync = denyProcessSpawn as typeof childProcess.execFileSync;
  childProcess.execSync = denyProcessSpawn as typeof childProcess.execSync;
  childProcess.fork = denyProcessSpawn as typeof childProcess.fork;
  childProcess.spawn = denyProcessSpawn as typeof childProcess.spawn;
  childProcess.spawnSync = denyProcessSpawn as typeof childProcess.spawnSync;

  workerThreads.Worker = class BlockedWorker {
    constructor() {
      throw new Error('Plugins cannot create worker threads');
    }
  } as typeof workerThreads.Worker;

  const denyNetwork = deny('Plugins cannot access the network directly');
  net.connect = denyNetwork as typeof net.connect;
  net.createConnection = denyNetwork as typeof net.createConnection;
  net.createServer = denyNetwork as typeof net.createServer;
  http.get = denyNetwork as typeof http.get;
  http.request = denyNetwork as typeof http.request;
  https.get = denyNetwork as typeof https.get;
  https.request = denyNetwork as typeof https.request;
  tls.connect = denyNetwork as typeof tls.connect;
  tls.createServer = denyNetwork as typeof tls.createServer;
  dgram.createSocket = denyNetwork as typeof dgram.createSocket;
  dns.lookup = denyNetwork as typeof dns.lookup;
  dns.lookupService = denyNetwork as typeof dns.lookupService;
  globalThis.fetch = denyNetwork as typeof fetch;

  const denyWrite = deny('Plugins cannot modify the filesystem directly');
  for (const key of Object.keys(fs)) {
    if (READ_ONLY_FS_METHODS.includes(key as (typeof READ_ONLY_FS_METHODS)[number])) {
      continue;
    }

    const value = fs[key as keyof typeof fs];
    if (typeof value === 'function') {
      (fs as Record<string, unknown>)[key] = denyWrite;
    }
  }
}

const pendingToolCalls = new Map<
  string,
  {
    resolve: (result: unknown) => void;
    reject: (error: Error) => void;
  }
>();

function requestHostTool(toolName: string, input: unknown) {
  return new Promise<unknown>((resolve, reject) => {
    const requestId = crypto.randomUUID();
    pendingToolCalls.set(requestId, { resolve, reject });

    if (!process.send) {
      pendingToolCalls.delete(requestId);
      reject(new Error('Host tool proxy is unavailable'));
      return;
    }

    process.send({
      type: 'tool-call',
      requestId,
      toolName,
      input,
    } satisfies ToolCallMessage);
  });
}

async function runPlugin(request: RunnerRequest) {
  hardenRuntime();
  const moduleUrl = `${pathToFileURL(request.pluginEntry).href}?t=${Date.now()}`;
  const pluginModule = await import(moduleUrl);
  const execute = pluginModule.execute || pluginModule.default?.execute;

  if (typeof execute !== 'function') {
    throw new Error('Plugin entry does not export an execute function');
  }

  return execute(request.input, {
    host: {
      callTool: requestHostTool,
    },
    tools: {
      searchWorkspace: (input: unknown) => requestHostTool('search_workspace', input),
      readWorkspace: (input: unknown) => requestHostTool('read_workspace', input),
      editWorkspace: (input: unknown) => requestHostTool('edit_workspace', input),
      verifyWorkspace: (input: unknown) => requestHostTool('verify_workspace', input),
    },
  });
}

process.on('message', async (message: RunnerRequest | ToolResponseMessage) => {
  if ('type' in message && message.type === 'tool-response') {
    const pending = pendingToolCalls.get(message.requestId);
    if (!pending) {
      return;
    }

    pendingToolCalls.delete(message.requestId);

    if (message.ok) {
      pending.resolve(message.result);
      return;
    }

    pending.reject(new Error(message.error || 'Host tool request failed'));
    return;
  }

  try {
    const result = await runPlugin(message);
    if (process.send) {
      process.send({
        type: 'result',
        ok: true,
        result,
      } satisfies RunnerResultMessage);
    }
  } catch (error: unknown) {
    if (process.send) {
      process.send({
        type: 'result',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      } satisfies RunnerResultMessage);
    }
  } finally {
    process.exit(0);
  }
});
