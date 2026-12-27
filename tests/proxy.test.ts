import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// @ts-ignore - plain .mjs server module, no types
import { agentSystemPrompt, cleanAgentAnswer, contentTypeFor, dropSubsetLines, resolveStaticPath, searchInventory, server } from '../server/proxy.mjs';
// @ts-ignore - node builtins used only in this test (no @types/node in the app template)
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
// @ts-ignore - node builtins used only in this test
import { tmpdir } from 'node:os';
// @ts-ignore - node builtins used only in this test
import { join } from 'node:path';

type Row = { id: string; name: string; brand: string; category: string; model: string; aliases: string[]; pricePaise: number; active: boolean };
const rows: Row[] = [
  { id: 'sw-anchor', name: 'Switch 16A', brand: 'Anchor', category: 'Switch', model: '16A', aliases: ['switch board'], pricePaise: 14500, active: true },
  { id: 'sw-legrand', name: 'Switch 16A', brand: 'Legrand', category: 'Switch', model: '16A', aliases: [], pricePaise: 15000, active: true },
  { id: 'fan', name: 'Ceiling Fan', brand: 'Crompton', category: 'Fan', model: '1200mm', aliases: ['pankha'], pricePaise: 210000, active: true },
  { id: 'off', name: 'Switch Old', brand: 'Anchor', category: 'Switch', model: '', aliases: [], pricePaise: 1, active: false },
];

describe('proxy searchInventory tool', () => {
  it('honours the limit argument', () => {
    expect(searchInventory(rows, 'switch', 1)).toHaveLength(1);
  });

  it('empty query scores everything 1 (returns active items up to limit)', () => {
    const r = searchInventory(rows, '', 2);
    expect(r).toHaveLength(2);
    expect(r.map((x: { id: string }) => x.id)).not.toContain('off');
  });

  it('tolerates junk input', () => {
    expect(searchInventory(null, 'switch')).toEqual([]);
    expect(searchInventory(undefined, 'switch')).toEqual([]);
    expect(searchInventory([null, { nope: 1 }], 'switch')).toEqual([]);
  });

  it('returns compact rows (id/brand/name/model/category only — inventory carries no price)', () => {
    const [r] = searchInventory(rows, 'pankha');
    expect(Object.keys(r).sort()).toEqual(['brand', 'category', 'id', 'model', 'name']);
    expect(r.id).toBe('fan');
  });

  it('brand disambiguates same-name items', () => {
    expect(searchInventory(rows, 'anchor switch')[0].id).toBe('sw-anchor');
    expect(searchInventory(rows, 'legrand switch')[0].id).toBe('sw-legrand');
  });
});

describe('proxy dropSubsetLines', () => {
  it('passes non-arrays through untouched', () => {
    expect(dropSubsetLines('nope')).toBe('nope');
    expect(dropSubsetLines(null)).toBeNull();
  });

  it('keeps equal-token lines and empty input', () => {
    const lines = [
      { itemId: 'a', spokenText: 'anchor switch' },
      { itemId: 'b', spokenText: 'anchor switch' },
    ];
    expect(dropSubsetLines(lines)).toHaveLength(2);
    expect(dropSubsetLines([])).toEqual([]);
  });
});

describe('proxy agent answer (LLM reply from facts)', () => {
  it('system prompt: facts-only, no recomputation, plain short reply in the question language', () => {
    const hi = agentSystemPrompt('hi');
    expect(hi).toContain('NEVER recompute');
    expect(hi).toContain('ONLY the numbers');
    expect(hi.toLowerCase()).toContain('no markdown tables');
    expect(agentSystemPrompt('en')).toContain('Reply in English');
  });

  it('cleanAgentAnswer strips code fences, markdown tables, headings and bold', () => {
    const raw = '```\n## आज की बिक्री\n**₹200** रही।\n| item | qty |\n|---|---|\n• Anchor Switch बिके\n```';
    const clean = cleanAgentAnswer(raw);
    expect(clean).not.toContain('```');
    expect(clean).not.toContain('|');
    expect(clean).not.toContain('**');
    expect(clean).not.toContain('##');
    expect(clean).toContain('₹200');
    expect(clean).toContain('Anchor Switch');
  });

  it('tolerates empty/non-string input', () => {
    expect(cleanAgentAnswer('')).toBe('');
    expect(cleanAgentAnswer(null)).toBe('');
    expect(cleanAgentAnswer(undefined)).toBe('');
  });
});

describe('proxy static hosting (production dist serving)', () => {
  const dist = mkdtempSync(join(tmpdir(), 'eb-dist-'));
  writeFileSync(join(dist, 'index.html'), '<html>app</html>');
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(dist, 'assets', 'app.css'), 'body{}');

  it('serves real files with correct content types', () => {
    expect(resolveStaticPath('/assets/app.js', dist)).toBe(join(dist, 'assets', 'app.js'));
    expect(contentTypeFor('app.js')).toBe('text/javascript');
    expect(contentTypeFor('app.css')).toBe('text/css');
    expect(contentTypeFor('index.html')).toContain('text/html');
    expect(contentTypeFor('data.bin')).toBe('application/octet-stream');
  });

  it('SPA fallback: extension-less routes serve index.html; missing assets 404', () => {
    expect(resolveStaticPath('/', dist)).toBe(join(dist, 'index.html'));
    expect(resolveStaticPath('/khata', dist)).toBe(join(dist, 'index.html'));
    expect(resolveStaticPath('/assets/missing.js', dist)).toBeNull();
  });

  it('path traversal never escapes dist (falls back to index or 404)', () => {
    expect(resolveStaticPath('/../proxy.mjs', dist)).toBeNull();
    const escaped = resolveStaticPath('/%2e%2e/%2e%2e/etc/passwd', dist);
    expect(escaped === null || escaped.startsWith(dist)).toBe(true);
  });
});

describe('proxy HTTP surface', () => {
  let base = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    base = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/health reports ok + configured flag', async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(typeof body.configured).toBe('boolean');
    expect(typeof body.model).toBe('string');
  });

  it('POST /api/agent/answer with an empty question never reaches the LLM (400 when keyed, 503 when not)', async () => {
    const res = await fetch(`${base}/api/agent/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: '  ', facts: {} }),
    });
    expect([400, 503]).toContain(res.status);
    const body = await res.json();
    expect(typeof body.error).toBe('string');
    if (res.status === 400) expect(body.error).toMatch(/question/);
  });

  it('POST /api/voice/parse with an empty transcript never reaches the LLM (400 when keyed, 503 when not)', async () => {
    const res = await fetch(`${base}/api/voice/parse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transcript: '   ', items: [] }),
    });
    expect([400, 503]).toContain(res.status);
    const body = await res.json();
    expect(typeof body.error).toBe('string');
    if (res.status === 400) expect(body.error).toMatch(/transcript/);
  });

  it('POST /api/voice/parse with invalid JSON is a 400 (or 503 unkeyed)', async () => {
    const res = await fetch(`${base}/api/voice/parse`, { method: 'POST', body: '{oops' });
    expect([400, 503]).toContain(res.status);
  });

  it('unknown routes are 404 (or 503 when the proxy has no key configured)', async () => {
    const res = await fetch(`${base}/api/nope`);
    expect([404, 503]).toContain(res.status);
  });
});
