import type { BrowserWindow } from 'electron';
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatOpenAI } from '@langchain/openai';
import { StateGraph, MessagesAnnotation } from '@langchain/langgraph';
import { ToolNode, toolsCondition } from '@langchain/langgraph/prebuilt';
import { HumanMessage, AIMessage, SystemMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredTool } from '@langchain/core/tools';
import { eq } from 'drizzle-orm';
import { getDb } from './db';
import { getActiveProvider } from './providers';
import { messages as messagesTable, traceLogs } from '../shared/schema';
import { setCurrentAgentSessionId, setCurrentTaskRunId } from './agent-runtime';
import {
  completeWorkbenchRun,
  failWorkbenchRun,
  markWorkbenchStep,
  startWorkbenchRun,
} from './workbench-state';
import { createTaskRun, updateTaskRun } from './task-run-service';

let currentController: AbortController | null = null;

export function abortAgent() {
  if (currentController) {
    currentController.abort();
    currentController = null;
  }
}

function createModel(provider: {
  providerType: string;
  apiKey: string;
  model: string;
  baseUrl?: string | null;
}): BaseChatModel {
  switch (provider.providerType) {
    case 'copilot':
      return new ChatOpenAI({
        openAIApiKey: provider.apiKey,
        model: provider.model,
        configuration: {
          baseURL: provider.baseUrl || 'https://models.github.ai/inference',
          defaultHeaders: {
            'X-GitHub-Api-Version': '2022-11-28',
          },
        },
        streaming: true,
      });
    case 'openai':
      return new ChatOpenAI({
        openAIApiKey: provider.apiKey,
        model: provider.model,
        ...(provider.baseUrl ? { configuration: { baseURL: provider.baseUrl } } : {}),
        streaming: true,
      });
    case 'anthropic':
    default:
      return new ChatAnthropic({
        anthropicApiKey: provider.apiKey,
        model: provider.model,
        ...(provider.baseUrl ? { anthropicApiUrl: provider.baseUrl } : {}),
        streaming: true,
      });
  }
}

function loadHistory(sessionId: string) {
  const db = getDb();
  const rows = db
    .select()
    .from(messagesTable)
    .where(eq(messagesTable.sessionId, sessionId))
    .orderBy(messagesTable.createdAt)
    .all();

  return rows.map((r) => {
    if (r.role === 'human') return new HumanMessage(r.content);
    return new AIMessage(r.content);
  });
}

export async function runAgent(
  sessionId: string,
  userMessage: string,
  mainWindow: BrowserWindow,
  tools: StructuredTool[]
) {
  const provider = getActiveProvider();
  if (!provider?.apiKey) {
    mainWindow.webContents.send('agent:error', 'No active provider configured');
    return;
  }

  currentController = new AbortController();
  const startTime = Date.now();
  let step = 0;
  const totalTokens = { input: 0, output: 0 };
  const toolCalls: Array<{
    step: number;
    name: string;
    input?: unknown;
    output?: unknown;
    status: 'running' | 'success' | 'error';
    error?: string;
  }> = [];
  let taskRunId: string | null = null;

  try {
    setCurrentAgentSessionId(sessionId);
    const taskRun = createTaskRun(sessionId, userMessage);
    taskRunId = taskRun.id;
    setCurrentTaskRunId(taskRun.id);
    startWorkbenchRun(sessionId, userMessage);
    const model = createModel(provider);
    const boundModel = tools.length > 0 ? model.bindTools(tools) : model;

    const callModel = async (state: typeof MessagesAnnotation.State) => {
      const response = await boundModel.invoke(state.messages);
      return { messages: [response] };
    };

    const graphBuilder = new StateGraph(MessagesAnnotation)
      .addNode('agent', callModel)
      .addEdge('__start__', 'agent');

    if (tools.length > 0) {
      const toolNode = new ToolNode(tools);
      graphBuilder
        .addNode('tools', toolNode)
        .addConditionalEdges('agent', toolsCondition)
        .addEdge('tools', 'agent');
    } else {
      graphBuilder.addEdge('agent', '__end__');
    }

    const graph = graphBuilder.compile();

    const qualitySystemPrompt = new SystemMessage(`You are a Senior Software Engineer and QA Expert at Agt-OS. Your goal is to deliver high-quality, bug-free code.
FOLLOW THIS QUALITY WORKFLOW:
1. UNDERSTAND: Before coding, use 'manage_requirements' to list and understand the User Stories and Acceptance Criteria (AC).
2. PREVENT: Search historical bug patterns with 'manage_bug_patterns' to avoid re-introducing old errors.
3. IMPLEMENT & VERIFY: Use 'edit_workspace' followed by 'verify_workspace' (lint/test).
4. AUDIT: Before declaring completion, you MUST use 'audit_code' to record a self-review of your changes, looking for logic gaps, security risks, and edge cases.

If 'verify_workspace' fails, you MUST fix the errors and re-verify.
If you find a new general bug pattern, record it using 'manage_bug_patterns' (action='record').`);

    // Load conversation history + append new user message
    const history = loadHistory(sessionId);
    const input = { messages: [qualitySystemPrompt, ...history, new HumanMessage(userMessage)] };

    // Save user message to DB
    const db = getDb();
    db.insert(messagesTable).values({
      id: crypto.randomUUID(),
      sessionId,
      taskRunId,
      role: 'human',
      content: userMessage,
      createdAt: new Date(),
    }).run();

    let fullContent = '';

    const stream = await graph.streamEvents(input, {
      version: 'v2',
      recursionLimit: 20,
      signal: currentController.signal,
    });

    for await (const event of stream) {
      if (currentController?.signal.aborted) break;

      if (event.event === 'on_chat_model_stream') {
        const chunk = event.data?.chunk;
        if (chunk?.content) {
          const text = typeof chunk.content === 'string'
            ? chunk.content
            : chunk.content
                .filter((c: { type: string }) => c.type === 'text')
                .map((c: { text: string }) => c.text)
                .join('');
          if (text) {
            fullContent += text;
            mainWindow.webContents.send('agent:token', text);
          }
        }
      } else if (event.event === 'on_tool_start') {
        markWorkbenchStep(sessionId, 'execute', 'in_progress');
        step++;
        toolCalls.push({
          step,
          name: event.name,
          input: event.data?.input,
          status: 'running',
        });
        mainWindow.webContents.send('agent:tool-start', {
          name: event.name,
          input: event.data?.input,
        });
      } else if (event.event === 'on_tool_end') {
        const toolCall = toolCalls.findLast((item) => item.name === event.name && item.status === 'running');
        if (toolCall) {
          toolCall.output = event.data?.output;
          toolCall.status = 'success';
        }

        markWorkbenchStep(sessionId, 'execute', 'in_progress');

        mainWindow.webContents.send('agent:tool-end', {
          name: event.name,
          output: event.data?.output,
        });

        db.insert(traceLogs).values({
          id: crypto.randomUUID(),
          sessionId,
          taskRunId,
          step,
          toolName: event.name,
          content: JSON.stringify(event.data?.output ?? ''),
          status: 'success',
          latency: Date.now() - startTime,
          createdAt: new Date(),
        }).run();
      } else if (event.event === 'on_chat_model_end') {
        markWorkbenchStep(sessionId, 'respond', 'in_progress');
        const usage = event.data?.output?.usage_metadata;
        if (usage) {
          totalTokens.input += usage.input_tokens ?? 0;
          totalTokens.output += usage.output_tokens ?? 0;
        }
      }
    }

    // Save AI message to DB
    if (fullContent) {
      db.insert(messagesTable).values({
        id: crypto.randomUUID(),
        sessionId,
        taskRunId,
        role: 'ai',
        content: fullContent,
        toolCalls,
        createdAt: new Date(),
      }).run();
    } else if (toolCalls.length > 0) {
      db.insert(messagesTable).values({
        id: crypto.randomUUID(),
        sessionId,
        taskRunId,
        role: 'ai',
        content: '',
        toolCalls,
        createdAt: new Date(),
      }).run();
    }

    // Log agent trace
    db.insert(traceLogs).values({
      id: crypto.randomUUID(),
      sessionId,
      taskRunId,
      step: step + 1,
      content: fullContent || '(empty response)',
      status: 'success',
      tokenUsage: totalTokens,
      latency: Date.now() - startTime,
      createdAt: new Date(),
    }).run();

    if (taskRunId) {
      updateTaskRun(taskRunId, {
        status: 'completed',
        assistantMessage: fullContent || null,
        completedAt: new Date(),
        errorMessage: null,
      });
    }

    completeWorkbenchRun(sessionId);

    mainWindow.webContents.send('agent:done', { totalTokens });
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);

    if (errorMessage.includes('aborted')) {
      if (taskRunId) {
        updateTaskRun(taskRunId, {
          status: 'aborted',
          errorMessage,
          completedAt: new Date(),
        });
      }
      failWorkbenchRun(sessionId);
      mainWindow.webContents.send('agent:done', { aborted: true });
    } else {
      const runningTool = toolCalls.findLast((item) => item.status === 'running');
      if (runningTool) {
        runningTool.status = 'error';
        runningTool.error = errorMessage;
      }

      const db = getDb();
      db.insert(traceLogs).values({
        id: crypto.randomUUID(),
        sessionId,
        taskRunId,
        step: step + 1,
        content: errorMessage,
        status: 'error',
        errorMessage,
        latency: Date.now() - startTime,
        createdAt: new Date(),
      }).run();

      if (taskRunId) {
        updateTaskRun(taskRunId, {
          status: 'error',
          errorMessage,
          assistantMessage: fullContent || null,
          completedAt: new Date(),
        });
      }

      failWorkbenchRun(sessionId);

      mainWindow.webContents.send('agent:error', errorMessage);
    }
  } finally {
    setCurrentTaskRunId(null);
    setCurrentAgentSessionId(null);
    currentController = null;
  }
}
