import { validateChatParse, parseChatTextOffline, type ChatParseResult } from '../core/chatParse';
import type { Customer, Item } from '../core/types';
import { bumpVoiceUsage } from './voiceClient';

/** Once the proxy has failed this session (not running), don't re-POST (and spam 404s in console) on every question. */
let proxyDown = false;
export const _resetChatProxyDownForTests = () => { proxyDown = false; };

/** Ask the proxy LLM to translate a question/payment sentence into a structured query. */
export async function parseChatViaProxy(transcript: string, customers: Customer[], items: Item[], model: string): Promise<ChatParseResult> {
  if (proxyDown) throw new Error('Chat proxy unavailable this session (local agent is answering).');
  let res: Response;
  try {
    res = await fetch('/api/chat/parse', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        transcript,
        model,
        customers: customers.map((c) => ({ id: c.id, name: c.name, aliases: c.aliases })),
        items: items.filter((i) => i.active).map((i) => ({ id: i.id, name: i.name, brand: i.brand, model: i.model, category: i.category, aliases: i.aliases, pricePaise: i.pricePaise, active: i.active })),
      }),
    });
  } catch (e) {
    proxyDown = true;
    throw e;
  }
  if (!res.ok) {
    proxyDown = true;
    let msg = `Chat service error (${res.status}). Is the proxy running? npm run proxy`;
    try { const d = await res.json() as { error?: string }; if (d.error) msg = d.error; } catch { /* keep default */ }
    throw new Error(msg);
  }
  const result = validateChatParse(transcript, await res.json(), customers);
  bumpVoiceUsage();
  return result;
}

/** Ask the LLM agent (via proxy) to write a natural-language reply from tool-computed shop facts.
 *  Throws when the proxy/LLM is unavailable — callers fall back to the deterministic text answer. */
export async function askAgentLLM(question: string, facts: unknown, model: string, lang: 'hi' | 'en'): Promise<string> {
  if (proxyDown) throw new Error('Chat proxy unavailable this session (local agent is answering).');
  let res: Response;
  try {
    res = await fetch('/api/agent/answer', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, facts, model, lang }),
    });
  } catch (e) {
    proxyDown = true;
    throw e;
  }
  if (!res.ok) {
    proxyDown = true;
    let msg = `Agent service error (${res.status}). Is the proxy running? npm run proxy`;
    try { const d = await res.json() as { error?: string }; if (d.error) msg = d.error; } catch { /* keep default */ }
    throw new Error(msg);
  }
  const data = await res.json() as { answer?: string };
  const answer = typeof data.answer === 'string' ? data.answer.trim() : '';
  if (!answer) throw new Error('Agent returned an empty answer');
  return answer;
}

/** Proxy first; deterministic offline Hinglish parser when the proxy/LLM is unavailable. */
export async function parseChat(transcript: string, customers: Customer[], items: Item[], model: string): Promise<ChatParseResult> {
  try {
    return await parseChatViaProxy(transcript, customers, items, model);
  } catch {
    return parseChatTextOffline(transcript, customers, items);
  }
}
