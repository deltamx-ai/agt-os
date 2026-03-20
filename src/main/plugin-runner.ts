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

async function runPlugin(request: RunnerRequest) {
  hardenRuntime();
  const moduleUrl = `${pathToFileURL(request.pluginEntry).href}?t=${Date.now()}`;
  const pluginModule = await import(moduleUrl);
  const execute = pluginModule.execute || pluginModule.default?.execute;

  if (typeof execute !== 'function') {
    throw new Error('Plugin entry does not export an execute function');
  }

  return execute(request.input);
}

process.once('message', async (message: RunnerRequest) => {
  try {
    const result = await runPlugin(message);
    if (process.send) {
      process.send({ ok: true, result });
    }
  } catch (error: unknown) {
    if (process.send) {
      process.send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  } finally {
    process.exit(0);
  }
});
