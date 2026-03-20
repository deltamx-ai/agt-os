import fs from 'fs';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { join } from 'path';
import { asc, desc, eq } from 'drizzle-orm';
import { initDatabase, getDb } from './db';
import { PluginLoader } from './plugin-loader';
import { createBuiltinTools, getBuiltinToolDefinitions } from './builtin-tools';
import {
  ensureDefaultToolPermissions,
  listApprovalLogs,
  listToolPermissions,
  registerApprovalNotifier,
  resolveToolApproval,
  updateToolPermission,
} from './tool-permissions';
import { addProvider, getProviders, deleteProvider, setActiveProvider } from './providers';
import { runAgent, abortAgent } from './agent';
import {
  approvalRequests,
  messages,
  pendingChanges,
  sessions,
  sessionWorkbenchStates,
  traceLogs,
  verifyResults,
} from '../shared/schema';
import { applyPendingChange, getWorkbenchSnapshot, rejectPendingChange } from './workbench-state';

let mainWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let pluginsWatcher: fs.FSWatcher | null = null;
let pluginReloadTimer: NodeJS.Timeout | null = null;

const pluginsPath = join(app.getPath('userData'), 'plugins');
const loader = new PluginLoader(pluginsPath);
const builtinTools = createBuiltinTools();
const builtinToolMap = new Map(builtinTools.map((tool) => [tool.name, tool]));

function getAvailableTools() {
  return [...builtinTools, ...loader.getTools()];
}

function serializeTools() {
  return [...getBuiltinToolDefinitions(), ...loader.getToolDefinitions()];
}

function notifyToolsUpdated() {
  settingsWindow?.webContents.send('plugins:updated', serializeTools());
}

function schedulePluginReload() {
  if (pluginReloadTimer) {
    clearTimeout(pluginReloadTimer);
  }

  pluginReloadTimer = setTimeout(async () => {
    try {
      await loader.loadPlugins();
      notifyToolsUpdated();
    } catch (error) {
      console.error('Failed to reload plugins after filesystem change:', error);
    } finally {
      pluginReloadTimer = null;
    }
  }, 150);
}

function startPluginWatcher() {
  if (pluginsWatcher) return;

  pluginsWatcher = fs.watch(pluginsPath, () => {
    schedulePluginReload();
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 900,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

async function createSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    return settingsWindow;
  }

  settingsWindow = new BrowserWindow({
    width: 960,
    height: 760,
    minWidth: 760,
    minHeight: 560,
    title: 'Agt-OS Settings',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    settingsWindow.loadURL(`${process.env.VITE_DEV_SERVER_URL}?window=settings`);
  } else {
    settingsWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { window: 'settings' },
    });
  }

  return settingsWindow;
}

app.whenReady().then(async () => {
  initDatabase();
  ensureDefaultToolPermissions();
  registerApprovalNotifier(({ sessionId }) => {
    if (sessionId) {
      mainWindow?.webContents.send('approval:requested', { sessionId });
    }
  });
  loader.setHostToolExecutor(async (toolName, input) => {
    const tool = builtinToolMap.get(toolName);
    if (!tool) {
      throw new Error(`Unsupported host tool "${toolName}"`);
    }

    return tool.invoke(input as never);
  });
  await loader.loadPlugins();
  startPluginWatcher();
  createWindow();

  // Tool listing
  ipcMain.handle('get-tools', () => {
    return serializeTools();
  });

  ipcMain.handle('plugins:refresh', async () => {
    await loader.loadPlugins();
    const tools = serializeTools();
    notifyToolsUpdated();
    return tools;
  });

  ipcMain.handle('plugins:list', () => {
    return loader.getPluginRecords();
  });

  ipcMain.handle('plugins:set-enabled', async (_event, { sourcePath, enabled }) => {
    loader.setPluginEnabled(sourcePath, enabled);
    await loader.loadPlugins();
    const tools = serializeTools();
    notifyToolsUpdated();
    return {
      plugins: loader.getPluginRecords(),
      tools,
    };
  });

  ipcMain.handle('plugins:remove', async (_event, { sourcePath }) => {
    loader.removePlugin(sourcePath);
    await loader.loadPlugins();
    const tools = serializeTools();
    notifyToolsUpdated();
    return {
      plugins: loader.getPluginRecords(),
      tools,
    };
  });

  ipcMain.handle('plugins:import-local', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Import Local Plugin Package',
      properties: ['openDirectory', 'openFile'],
      filters: [
        {
          name: 'Plugin Packages',
          extensions: ['tgz', 'gz'],
        },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const importedPath = loader.importLocalPackage(result.filePaths[0]);
    await loader.loadPlugins();
    notifyToolsUpdated();

    return {
      importedPath,
      plugins: loader.getPluginRecords(),
      tools: serializeTools(),
    };
  });

  ipcMain.handle('settings:open', () => {
    return createSettingsWindow();
  });

  ipcMain.handle('tool-permissions:list', () => {
    return listToolPermissions();
  });

  ipcMain.handle('tool-permissions:update', (_event, { toolName, allowedPath, requiresApproval }) => {
    return updateToolPermission(toolName, { allowedPath, requiresApproval });
  });

  ipcMain.handle('audit:list', () => {
    const db = getDb();
    const traceErrors = db
      .select()
      .from(traceLogs)
      .where(eq(traceLogs.status, 'error'))
      .orderBy(desc(traceLogs.createdAt))
      .limit(20)
      .all();

    return {
      approvals: listApprovalLogs(20),
      traceErrors,
    };
  });

  // Provider management
  ipcMain.handle('provider:add', (_event, data) => {
    const id = addProvider(data);
    setActiveProvider(id);
    return id;
  });

  ipcMain.handle('provider:list', () => {
    return getProviders();
  });

  ipcMain.handle('provider:delete', (_event, id: string) => {
    deleteProvider(id);
  });

  ipcMain.handle('provider:set-active', (_event, id: string) => {
    setActiveProvider(id);
  });

  // Session management
  ipcMain.handle('session:create', (_event, title: string) => {
    const db = getDb();
    const id = crypto.randomUUID();
    const session = { id, title, createdAt: new Date() };
    db.insert(sessions).values(session).run();
    return session;
  });

  ipcMain.handle('session:list', () => {
    const db = getDb();
    return db
      .select()
      .from(sessions)
      .orderBy(asc(sessions.archivedAt), desc(sessions.createdAt))
      .all();
  });

  ipcMain.handle('session:update-title', (_event, { sessionId, title }: { sessionId: string; title: string }) => {
    const db = getDb();
    const nextTitle = title.trim();
    if (!nextTitle) {
      throw new Error('Session title cannot be empty');
    }

    db.update(sessions)
      .set({ title: nextTitle })
      .where(eq(sessions.id, sessionId))
      .run();

    return db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
  });

  ipcMain.handle('session:set-archived', (_event, { sessionId, archived }: { sessionId: string; archived: boolean }) => {
    const db = getDb();
    db.update(sessions)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(sessions.id, sessionId))
      .run();

    return db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
  });

  ipcMain.handle('session:delete', (_event, sessionId: string) => {
    const db = getDb();
    db.delete(messages).where(eq(messages.sessionId, sessionId)).run();
    db.delete(traceLogs).where(eq(traceLogs.sessionId, sessionId)).run();
    db.delete(sessionWorkbenchStates).where(eq(sessionWorkbenchStates.sessionId, sessionId)).run();
    db.delete(pendingChanges).where(eq(pendingChanges.sessionId, sessionId)).run();
    db.delete(approvalRequests).where(eq(approvalRequests.sessionId, sessionId)).run();
    db.delete(verifyResults).where(eq(verifyResults.sessionId, sessionId)).run();
    db.delete(sessions).where(eq(sessions.id, sessionId)).run();
    return true;
  });

  ipcMain.handle('session:export', async (_event, sessionId: string) => {
    const db = getDb();
    const session = db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
    if (!session) {
      throw new Error('Session not found');
    }

    const saveResult = await dialog.showSaveDialog({
      title: 'Export Session Record',
      defaultPath: `${session.title.replace(/[^\w.-]+/g, '-').toLowerCase() || 'session'}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return null;
    }

    const payload = {
      session,
      messages: db.select().from(messages).where(eq(messages.sessionId, sessionId)).orderBy(messages.createdAt).all(),
      traceLogs: db.select().from(traceLogs).where(eq(traceLogs.sessionId, sessionId)).orderBy(traceLogs.createdAt).all(),
      workbench: getWorkbenchSnapshot(sessionId),
    };

    fs.writeFileSync(saveResult.filePath, JSON.stringify(payload, null, 2), 'utf-8');
    return { filePath: saveResult.filePath };
  });

  ipcMain.handle('session:messages', (_event, sessionId: string) => {
    const db = getDb();
    return db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .orderBy(messages.createdAt)
      .all();
  });

  ipcMain.handle('workbench:get', (_event, sessionId: string) => {
    return getWorkbenchSnapshot(sessionId);
  });

  ipcMain.handle('workbench:apply-change', (_event, { sessionId, changeId }) => {
    applyPendingChange(changeId);
    return getWorkbenchSnapshot(sessionId);
  });

  ipcMain.handle('workbench:reject-change', (_event, { sessionId, changeId }) => {
    rejectPendingChange(changeId);
    return getWorkbenchSnapshot(sessionId);
  });

  ipcMain.handle('approval:resolve', (_event, { sessionId, requestId, decision }) => {
    resolveToolApproval(requestId, decision);
    return getWorkbenchSnapshot(sessionId);
  });

  ipcMain.handle('workbench:resume', (_event, sessionId: string) => {
    const snapshot = getWorkbenchSnapshot(sessionId);
    if (!snapshot.lastUserMessage) {
      throw new Error('No previous task available to resume');
    }

    if (!mainWindow) {
      throw new Error('Main window is not available');
    }

    runAgent(sessionId, snapshot.lastUserMessage, mainWindow, getAvailableTools());
    return snapshot;
  });

  // Agent communication
  ipcMain.on('agent:send', (_event, { sessionId, message }) => {
    if (!mainWindow) return;
    runAgent(sessionId, message, mainWindow, getAvailableTools());
  });

  ipcMain.on('agent:abort', () => {
    abortAgent();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (pluginReloadTimer) {
    clearTimeout(pluginReloadTimer);
    pluginReloadTimer = null;
  }

  if (pluginsWatcher) {
    pluginsWatcher.close();
    pluginsWatcher = null;
  }
});
