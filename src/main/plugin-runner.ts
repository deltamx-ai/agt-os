import { pathToFileURL } from 'url';

interface RunnerRequest {
  pluginEntry: string;
  input: unknown;
}

async function runPlugin(request: RunnerRequest) {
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
