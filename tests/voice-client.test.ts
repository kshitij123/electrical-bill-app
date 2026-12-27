import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '../src/core/types';
import { bumpVoiceUsage, parseTranscript, transcribeAudio, voiceUsageToday } from '../src/voice/voiceClient';
import { parseChatViaProxy, _resetChatProxyDownForTests } from '../src/voice/chatClient';

const items: Item[] = [
  { id: 'a', name: 'Switch', brand: 'Anchor', category: 'Switch', model: '', aliases: [], pricePaise: 100, unit: 'pc', active: true },
  { id: 'b', name: 'Old Fan', brand: 'Usha', category: 'Fan', model: '', aliases: [], pricePaise: 100, unit: 'pc', active: false },
];

afterEach(() => vi.unstubAllGlobals());

function stubStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
  });
  return map;
}

describe('transcribeAudio', () => {
  it('uploads ogg with the right extension/mode and keyterms JSON (capped at 50)', async () => {
    const keyterms = Array.from({ length: 80 }, (_, i) => `k${i}`);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ transcript: 'switch do' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(transcribeAudio(new Blob(['x'], { type: 'audio/ogg' }), 'codemix', keyterms)).resolves.toBe('switch do');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/voice/transcribe');
    const form = init.body as FormData;
    expect((form.get('file') as File).name).toBe('utterance.ogg');
    expect(form.get('mode')).toBe('codemix');
    expect(form.get('language_code')).toBe('unknown');
    expect(JSON.parse(form.get('keyterms') as string)).toHaveLength(50);
  });

  it('maps audio/x-m4a to mp4/m4a and sends no keyterms field when empty', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ transcript: 'hi' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await transcribeAudio(new Blob(['x'], { type: 'audio/x-m4a' }), 'translit');
    const form = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect((form.get('file') as File).name).toBe('utterance.m4a');
    expect(form.has('keyterms')).toBe(false);
  });

  it('empty transcript and bare error bodies produce actionable errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })));
    await expect(transcribeAudio(new Blob(['x'], { type: 'audio/webm' }), 'translit')).rejects.toThrow('Empty transcript');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>down</html>', { status: 502 })));
    await expect(transcribeAudio(new Blob(['x'], { type: 'audio/webm' }), 'translit'))
      .rejects.toThrow(/proxy running/);

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'STT 400: bad audio' }), { status: 400 })));
    await expect(transcribeAudio(new Blob(['x'], { type: 'audio/webm' }), 'translit')).rejects.toThrow('STT 400: bad audio');
  });
});

describe('parseTranscript', () => {
  it('sends only active items in the snapshot plus transcript and model', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ customerName: 'Ramesh', lines: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await parseTranscript('Ramesh ke liye switch', items, 'some-model');
    expect(r.customerName).toBe('Ramesh');
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.items.map((i: { id: string }) => i.id)).toEqual(['a']);
    expect(body).toMatchObject({ transcript: 'Ramesh ke liye switch', model: 'some-model' });
  });

  it('surfaces proxy errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'proxy down' }), { status: 503 })));
    await expect(parseTranscript('x', items, 'm')).rejects.toThrow('proxy down');
  });
});

describe('voice usage counter', () => {
  it('counts today, resets on a new day, and survives corrupt storage', () => {
    stubStorage();
    expect(voiceUsageToday()).toBe(0);
    expect(bumpVoiceUsage()).toBe(1);
    expect(bumpVoiceUsage()).toBe(2);
    expect(voiceUsageToday()).toBe(2);

    const today = new Date().toISOString().slice(0, 10);
    stubStorage({ eb_voice_usage_v1: JSON.stringify({ date: '2000-01-01', count: 9 }) });
    expect(voiceUsageToday()).toBe(0);
    expect(bumpVoiceUsage()).toBe(1);

    stubStorage({ eb_voice_usage_v1: '{corrupt' });
    expect(voiceUsageToday()).toBe(0);
    expect(bumpVoiceUsage()).toBe(0); // storage threw internally → safe 0, matches today too
    expect(today).toBe(new Date().toISOString().slice(0, 10));
  });

  it('returns 0 when localStorage itself throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => undefined,
    });
    expect(voiceUsageToday()).toBe(0);
    expect(bumpVoiceUsage()).toBe(0);
  });
});

describe('chat proxy down-caching (real-browser regression)', () => {
  it('regression: a failed proxy is probed once per session, not POSTed on every question', async () => {
    _resetChatProxyDownForTests();
    const fetchMock = vi.fn(async () => new Response('not found', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(parseChatViaProxy('aaj mausam?', [], items, 'm')).rejects.toThrow();
    await expect(parseChatViaProxy('kal ki bikri?', [], items, 'm')).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    _resetChatProxyDownForTests();
  });
});
