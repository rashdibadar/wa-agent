import { OpenAI } from 'openai';

export interface EmbeddingClient {
  embed(texts: string[]): Promise<number[][]>;
}

export interface EmbeddingsCreateClient {
  create(params: { model: string; input: string[] }): Promise<{
    data: ReadonlyArray<{ index: number; embedding: number[] }>;
  }>;
}

export interface OpenAiEmbeddingClientOptions {
  apiKey: string;
  model?: string;
  embeddingsApi?: EmbeddingsCreateClient;
}

/**
 * OpenAI-backed implementation of {@link EmbeddingClient}.
 */
export class OpenAiEmbeddingClient implements EmbeddingClient {
  private readonly embeddingsApi: EmbeddingsCreateClient;
  private readonly model: string;

  constructor(options: OpenAiEmbeddingClientOptions) {
    this.embeddingsApi =
      options.embeddingsApi ?? new OpenAI({ apiKey: options.apiKey }).embeddings;
    this.model = options.model ?? 'text-embedding-3-small';
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    const response = await this.embeddingsApi.create({
      model: this.model,
      input: texts,
    });

    const sorted = [...response.data].sort((a, b) => a.index - b.index);
    return sorted.map((item) => item.embedding);
  }
}
