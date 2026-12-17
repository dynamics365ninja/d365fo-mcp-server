/**
 * The server's prompts in the shape of knowledge entries.
 *
 * They teach X++ like a knowledge topic does, but no gate read them: the data entity guide showed
 * four attributes that do not exist (H-064). As entries they pass through the same audits; a test also
 * reads the workspace instruction file through entryFromMarkdown. Each
 * fenced block is an example, labelled by its language; every other line is a rule.
 */
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { GetPromptRequestSchema, ListPromptsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { registerCodeReviewPrompt } from '../../prompts/codeReview.js';
import type { KnowledgeEntry } from '../../tools/knowledge/xppKnowledge.js';
import type { XppServerContext } from '../../types/context.js';

type Handler = (request: unknown) => Promise<unknown>;

/** These two wrap source the caller passes in, which is not ours to audit. */
const ECHO_PROMPTS = new Set(['xpp_code_review', 'xpp_explain_class']);

export function entryFromMarkdown(id: string, markdown: string): KnowledgeEntry {
  const examples: { label: string; code: string }[] = [];
  const rest = markdown.replace(/\r/g, '').replace(/^```(\w*)[^\n]*\n([\s\S]*?)^```$/gm, (_all, lang: string, code: string) => {
    examples.push({ label: `${lang || 'text'} ${examples.length + 1}`, code: code.trimEnd() });
    return '';
  });
  const rules = rest.split('\n').map(l => l.trim()).filter(Boolean);
  return { id, title: id, keywords: [], summary: '', rules, examples };
}

/** Every prompt the server publishes, read through the handlers a client calls. */
export async function promptEntries(): Promise<KnowledgeEntry[]> {
  const handlers = new Map<unknown, Handler>();
  const server = { setRequestHandler: (schema: unknown, handler: Handler) => handlers.set(schema, handler) };
  registerCodeReviewPrompt(server as unknown as Server, {} as XppServerContext);
  const { prompts } = await handlers.get(ListPromptsRequestSchema)!({}) as { prompts: { name: string }[] };
  const entries: KnowledgeEntry[] = [];
  for (const { name } of prompts) {
    if (ECHO_PROMPTS.has(name)) continue;
    const reply = await handlers.get(GetPromptRequestSchema)!({ params: { name, arguments: {} } }) as
      { messages: { content: { text: string } }[] };
    entries.push(entryFromMarkdown(`prompt:${name}`, reply.messages.map(m => m.content.text).join('\n')));
  }
  return entries;
}
