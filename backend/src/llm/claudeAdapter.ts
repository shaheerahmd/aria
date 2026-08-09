import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

// Swap this one string to change models — nothing else knows the model.
const MODEL = 'claude-sonnet-5';

export type LlmResult = { text: string; latencyMs: number };

export const claudeAdapter = {
  // Send a prompt, time it, return what came back. Knows nothing about
  // transactions, schemas, or validation.
  async send(prompt: string): Promise<LlmResult> {
    const started = Date.now();
    const message = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      messages: [{ role: 'user', content: prompt }],
    });
    const latencyMs = Date.now() - started;

    const text = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');

    return { text, latencyMs };
  },
};

export type ClaudeAdapter = typeof claudeAdapter;
