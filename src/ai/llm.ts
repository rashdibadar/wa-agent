import { OpenAI } from 'openai';
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';

export interface LlmToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export type LlmMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmCompletionRequest {
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  temperature?: number;
}

export interface LlmCompletionResponse {
  content: string | null;
  toolCalls: LlmToolCall[];
}

export interface LlmClient {
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse>;
}

export interface ChatCompletionsCreateClient {
  create(params: ChatCompletionCreateParamsNonStreaming): Promise<ChatCompletion>;
}

export interface OpenAiLlmClientOptions {
  apiKey: string;
  model?: string;
  chatCompletionsApi?: ChatCompletionsCreateClient;
}

function mapMessageToOpenAi(message: LlmMessage): ChatCompletionMessageParam {
  switch (message.role) {
    case 'system':
      return { role: 'system', content: message.content };
    case 'user':
      return { role: 'user', content: message.content };
    case 'assistant': {
      const toolCalls =
        message.toolCalls && message.toolCalls.length > 0
          ? message.toolCalls.map((call) => ({
              id: call.id,
              type: 'function' as const,
              function: {
                name: call.name,
                arguments: call.argumentsJson,
              },
            }))
          : undefined;
      return {
        role: 'assistant',
        content: message.content,
        ...(toolCalls ? { tool_calls: toolCalls } : {}),
      };
    }
    case 'tool':
      return {
        role: 'tool',
        tool_call_id: message.toolCallId,
        content: message.content,
      };
  }
}

function mapToolToOpenAi(tool: LlmToolDefinition): ChatCompletionTool {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}

/**
 * OpenAI-backed implementation of {@link LlmClient}.
 */
export class OpenAiLlmClient implements LlmClient {
  private readonly chatCompletionsApi: ChatCompletionsCreateClient;
  private readonly model: string;

  constructor(options: OpenAiLlmClientOptions) {
    this.chatCompletionsApi =
      options.chatCompletionsApi ?? new OpenAI({ apiKey: options.apiKey }).chat.completions;
    this.model = options.model ?? 'gpt-4o-mini';
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const params: ChatCompletionCreateParamsNonStreaming = {
      model: this.model,
      messages: request.messages.map(mapMessageToOpenAi),
      ...(request.tools && request.tools.length > 0
        ? { tools: request.tools.map(mapToolToOpenAi), tool_choice: 'auto' }
        : {}),
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    };

    const completion = await this.chatCompletionsApi.create(params);
    const choice = completion.choices[0]?.message;

    const toolCalls: LlmToolCall[] = (choice?.tool_calls ?? [])
      .filter((tc): tc is Extract<typeof tc, { type: 'function' }> => tc.type === 'function')
      .map((tc) => ({
        id: tc.id,
        name: tc.function.name,
        argumentsJson: tc.function.arguments,
      }));

    return {
      content: choice?.content ?? null,
      toolCalls,
    };
  }
}
