import type { Item } from '../core/types';
import { validateVoiceParse, type SttMode, type VoiceParseResult } from './types';

async function readError(res: Response): Promise<string> {
  try {
    const data = await res.json() as { error?: string };
    if (data.error) return data.error;
  } catch { /* fall through */ }
  return `Voice service error (${res.status}). Is the proxy running? npm run proxy`;
}

/**
 * Sarvam validates the uploaded file's MIME type against an exact allowlist:
 * `audio/webm` passes, `audio/webm;codecs=opus` (Chrome's MediaRecorder default
 * when a codecs param is requested) is rejected with HTTP 400. Strip parameters.
 */
export function normalizeAudioMimeType(type: string): string {
  const base = (type || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp4' || base === 'audio/x-m4a') return 'audio/mp4';
  if (base === 'audio/ogg') return 'audio/ogg';
  if (base === 'audio/webm' || base === 'video/webm') return 'audio/webm';
  return 'audio/webm';
}

/** POST audio to the local proxy, which forwards it (key server-side) to Sarvam Saaras v4. */
export async function transcribeAudio(audio: Blob, mode: SttMode, keyterms: string[] = []): Promise<string> {
  const mime = normalizeAudioMimeType(audio.type);
  const ext = mime === 'audio/mp4' ? 'm4a' : mime === 'audio/ogg' ? 'ogg' : 'webm';
  const form = new FormData();
  form.append('file', new Blob([audio], { type: mime }), `utterance.${ext}`);
  form.append('model', 'saaras:v4');
  form.append('mode', mode);
  form.append('language_code', 'unknown');
  // Sarvam expects keyterms as a JSON array string, validated live against the API.
  if (keyterms.length) form.append('keyterms', JSON.stringify(keyterms.slice(0, 50)));
  const res = await fetch('/api/voice/transcribe', { method: 'POST', body: form });
  if (!res.ok) throw new Error(await readError(res));
  const data = await res.json() as { transcript?: string };
  if (!data.transcript) throw new Error('Empty transcript returned.');
  return data.transcript;
}

/** Send a transcript (+ inventory snapshot) to the proxy's tool-calling parse endpoint. */
export async function parseTranscript(transcript: string, items: Item[], model: string): Promise<VoiceParseResult> {
  const snapshot = items.filter((i) => i.active).map((i) => ({
    id: i.id, name: i.name, brand: i.brand, model: i.model, category: i.category, aliases: i.aliases, pricePaise: i.pricePaise, active: i.active,
  }));
  const res = await fetch('/api/voice/parse', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ transcript, items: snapshot, model }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return validateVoiceParse(transcript, await res.json(), items);
}

/** Daily voice usage counter (cost guardrail), stored locally. */
const USAGE_KEY = 'eb_voice_usage_v1';
export function bumpVoiceUsage(): number {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const cur = JSON.parse(localStorage.getItem(USAGE_KEY) || '{}') as { date?: string; count?: number };
    const next = cur.date === today ? { date: today, count: (cur.count ?? 0) + 1 } : { date: today, count: 1 };
    localStorage.setItem(USAGE_KEY, JSON.stringify(next));
    return next.count;
  } catch { return 0; }
}
export function voiceUsageToday(): number {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const cur = JSON.parse(localStorage.getItem(USAGE_KEY) || '{}') as { date?: string; count?: number };
    return cur.date === today ? (cur.count ?? 0) : 0;
  } catch { return 0; }
}
