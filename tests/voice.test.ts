import { describe, expect, it, vi } from 'vitest';
import type { Item } from '../src/core/types';
import { validateVoiceParse } from '../src/voice/types';
import { normalizeAudioMimeType, parseTranscript, transcribeAudio } from '../src/voice/voiceClient';

const items: Item[] = [
  { id: 'sw-anchor-16a', name: 'Switch 16A 1-Module', brand: 'Anchor', category: 'Switch', model: '16A', aliases: ['switch'], pricePaise: 14500, unit: 'pc', active: true },
  { id: 'tl-philips-20w', name: 'Tube Light 20W', brand: 'Philips', category: 'Tubelight', model: '20W', aliases: ['tubelight', 'tube light'], pricePaise: 31000, unit: 'pc', active: true },
  { id: 'fan-crompton-1200', name: 'Ceiling Fan 1200mm', brand: 'Crompton', category: 'Fan', model: '1200mm', aliases: ['pankha'], pricePaise: 210000, unit: 'pc', active: false },
];

describe('validateVoiceParse', () => {
  it('keeps valid ids and quantities, drops invented ids to unmatched', () => {
    const r = validateVoiceParse('Anchor ka switch do, tube light chaar', {
      lines: [
        { itemId: 'sw-anchor-16a', quantity: 2, spokenText: 'anchor ka switch do', confidence: 0.95 },
        { itemId: 'tl-philips-20w', quantity: 4, spokenText: 'tube light chaar', confidence: 0.9 },
        { itemId: 'made-up-id', quantity: 1, spokenText: 'unknown cheez', confidence: 0.99 },
      ],
      unmatched: [{ spokenText: 'fan ek', quantity: 1 }],
    }, items);
    expect(r.lines).toHaveLength(4);
    expect(r.lines[0]).toMatchObject({ itemId: 'sw-anchor-16a', quantity: 2 });
    expect(r.lines[1]).toMatchObject({ itemId: 'tl-philips-20w', quantity: 4 });
    // Invented id must never survive; inactive fan item must not be matched either.
    expect(r.lines[2].itemId).toBeNull();
    expect(r.lines[2].confidence).toBeLessThanOrEqual(0.5);
    expect(r.lines[3].itemId).toBeNull();
  });

  it('drops a fragment line carved out of a longer spoken phrase ("tube" from "holder for tube")', () => {
    const stock: Item[] = [
      { id: 'tube-batten-holder', name: 'Batten Holder for Tube', brand: 'Anchor', category: 'Tubelight', model: '4ft batten', aliases: ['batten'], pricePaise: 8500, unit: 'pc', active: true },
      { id: 'tl', name: 'LED Tube Light 20W', brand: 'Philips', category: 'Tubelight', model: '20W', aliases: [], pricePaise: 31000, unit: 'pc', active: true },
    ];
    const r = validateVoiceParse('Anchor baton holder for tube two pieces.', {
      lines: [
        { itemId: 'tube-batten-holder', quantity: 2, spokenText: 'Anchor baton holder for tube', confidence: 0.95 },
        { itemId: 'tl', quantity: 2, spokenText: 'tube', confidence: 0.6 },
      ],
    }, stock);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].itemId).toBe('tube-batten-holder');
  });

  it('extracts and cleans customer name/phone from speech; seller mention is ignored', () => {
    const r = validateVoiceParse('Ramesh ke liye Anchor ka switch do, phone 98123 45678', {
      customerName: '  "Ramesh   Kumar" ',
      customerPhone: '98123 45678',
      sellerName: 'Someone Else Electricals',
      lines: [{ itemId: 'sw-anchor-16a', quantity: 2, spokenText: 'anchor ka switch do', confidence: 0.9 }],
    }, items);
    expect(r.customerName).toBe('Ramesh Kumar');
    expect(r.customerPhone).toBe('9812345678');
    expect(r).not.toHaveProperty('sellerName');
    expect(r.lines[0].itemId).toBe('sw-anchor-16a');
  });

  it('regression: rescues customer name + spoken-digit phone when the LLM misroutes them as item lines', () => {
    // Exact shape from a live failure: customerName/customerPhone null, name and
    // digit-words returned as unmatched "items", real items matched correctly.
    const transcript = 'Customer ka naam hai Lakshman Garhwala aur uska aur uska phone number hai nine seven one seven one two double eight six eight. Anchor baton holder for tube chaar piece aur Crompton ceiling fan barah sau mm three piece.';
    const r = validateVoiceParse(transcript, {
      customerName: null,
      customerPhone: null,
      lines: [
        { itemId: 'tube-batten-holder', quantity: 4, spokenText: 'Anchor baton holder for tube', confidence: 0.95 },
        { itemId: 'fan-crompton-1200', quantity: 3, spokenText: 'Crompton ceiling fan barah sau mm', confidence: 0.9 },
      ],
      unmatched: [
        { spokenText: 'Lakshman Garhwala', quantity: 1 },
        { spokenText: 'nine seven one seven one two double eight six eight', quantity: 1 },
      ],
    }, [
      { id: 'tube-batten-holder', name: 'Batten Holder for Tube', brand: 'Anchor', category: 'Tubelight', model: '4ft batten', aliases: ['batten'], pricePaise: 8500, unit: 'pc', active: true },
      { id: 'fan-crompton-1200', name: 'Ceiling Fan 1200mm', brand: 'Crompton', category: 'Fan', model: '1200mm', aliases: ['pankha'], pricePaise: 185000, unit: 'pc', active: true },
    ]);
    expect(r.customerName).toBe('Lakshman Garhwala');
    expect(r.customerPhone).toBe('9717128868'); // "double eight" → 88
    expect(r.lines.map((l) => l.itemId)).toEqual(['tube-batten-holder', 'fan-crompton-1200']);
  });

  it('regression #2: drops the whole customer sentence echoed as an unmatched (yellow) line even when fields are filled', () => {
    const transcript = 'Customer ka naam hai Lakshman Garhwala aur phone number hai nine seven one seven one two double eight six eight. Anchor baton holder for tube teen piece add karo. Crompton ceiling fan barah sau mm chaar piece add karo.';
    const clause = 'Customer ka naam hai Lakshman Garhwala aur phone number hai nine seven one seven one two double eight six eight';
    const r = validateVoiceParse(transcript, {
      customerName: 'Lakshman Garhwala',
      customerPhone: '9717128868',
      lines: [
        { itemId: 'tube-batten-holder', quantity: 3, spokenText: 'Anchor baton holder for tube teen piece', confidence: 0.95 },
        { itemId: 'fan-crompton-1200', quantity: 4, spokenText: 'Crompton ceiling fan barah sau mm chaar piece', confidence: 0.9 },
      ],
      unmatched: [{ spokenText: clause, quantity: 1 }],
    }, [
      { id: 'tube-batten-holder', name: 'Batten Holder for Tube', brand: 'Anchor', category: 'Tubelight', model: '4ft batten', aliases: ['batten'], pricePaise: 8500, unit: 'pc', active: true },
      { id: 'fan-crompton-1200', name: 'Ceiling Fan 1200mm', brand: 'Crompton', category: 'Fan', model: '1200mm', aliases: ['pankha'], pricePaise: 185000, unit: 'pc', active: true },
    ]);
    expect(r.customerName).toBe('Lakshman Garhwala');
    expect(r.customerPhone).toBe('9717128868');
    expect(r.lines.map((l) => l.itemId)).toEqual(['tube-batten-holder', 'fan-crompton-1200']); // no yellow clause line
  });

  it('converts spoken digit-words in the customerPhone field itself', () => {
    const r = validateVoiceParse('phone nine eight one two three four five six seven eight', {
      customerPhone: 'nine eight one two three four five six seven eight',
      lines: [],
    }, items);
    expect(r.customerPhone).toBe('9812345678');
  });

  it('nulls missing, empty, non-string or too-short customer fields (never invents)', () => {
    expect(validateVoiceParse('x', { lines: [] }, items).customerName).toBeNull();
    expect(validateVoiceParse('x', { customerName: '   ', customerPhone: '123' }, items)).toMatchObject({ customerName: null, customerPhone: null });
    expect(validateVoiceParse('x', { customerName: 42, customerPhone: {} }, items)).toMatchObject({ customerName: null, customerPhone: null });
  });

  it('clamps quantities and tolerates garbage', () => {
    const r = validateVoiceParse('x', { lines: [{ itemId: 'sw-anchor-16a', quantity: 100000, spokenText: 'switch', confidence: 7 }] }, items);
    expect(r.lines[0].quantity).toBe(999);
    expect(r.lines[0].confidence).toBe(1);
    expect(validateVoiceParse('x', null, items).lines).toHaveLength(0);
    expect(validateVoiceParse('x', { lines: 'nope' }, items).lines).toHaveLength(0);
  });
});

describe('normalizeAudioMimeType (Sarvam exact-MIME allowlist)', () => {
  it('strips codecs parameters that Sarvam rejects with 400', () => {
    expect(normalizeAudioMimeType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeAudioMimeType('audio/mp4;codecs=mp4a.40.2')).toBe('audio/mp4');
    expect(normalizeAudioMimeType('video/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeAudioMimeType(' AUDIO/OGG;codecs=opus ')).toBe('audio/ogg');
    expect(normalizeAudioMimeType('')).toBe('audio/webm');
  });

  it('transcribeAudio uploads a plain audio/webm file even for a codecs blob', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ transcript: 'switch do' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await transcribeAudio(new Blob(['x'], { type: 'audio/webm;codecs=opus' }), 'translit');
    const form = ((fetchMock.mock.calls[0] as unknown[])[1] as RequestInit).body as FormData;
    const file = form.get('file') as File;
    expect(file.type).toBe('audio/webm');
    expect(file.name).toBe('utterance.webm');
    vi.unstubAllGlobals();
  });
});

describe('voiceClient (mocked proxy)', () => {
  it('transcribeAudio posts a Saaras v4 form and returns the transcript', async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ transcript: 'anchor ka switch do' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const text = await transcribeAudio(new Blob(['x'], { type: 'audio/webm' }), 'translit', ['Anchor']);
    expect(text).toBe('anchor ka switch do');
    const body = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    const form = body.body as FormData;
    expect(form.get('model')).toBe('saaras:v4');
    expect(form.get('mode')).toBe('translit');
    vi.unstubAllGlobals();
  });

  it('parseTranscript validates the LLM payload and surfaces proxy errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      lines: [{ itemId: 'sw-anchor-16a', quantity: 2, spokenText: 'anchor switch do', confidence: 0.9 }],
    }), { status: 200 })));
    const r = await parseTranscript('anchor switch do', items, 'sarvam-105b-conversations');
    expect(r.lines[0]).toMatchObject({ itemId: 'sw-anchor-16a', quantity: 2 });

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'proxy down' }), { status: 503 })));
    await expect(parseTranscript('x', items, 'm')).rejects.toThrow('proxy down');
    vi.unstubAllGlobals();
  });
});
