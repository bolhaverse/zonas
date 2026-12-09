import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mastodonHost, mastodonShareUrl, buildPdf } from '../assets/zonas-share.js';

test('mastodonHost takes what people type', () => {
  for (const s of ['bolha.us', 'https://bolha.us/', ' Bolha.US ', '@guto@bolha.us', 'guto@bolha.us', 'http://bolha.us'])
    assert.equal(mastodonHost(s), 'bolha.us', s);
  assert.equal(mastodonHost('social.example.co.uk'), 'social.example.co.uk');
});

test('mastodonHost refuses anything that is not a bare host', () => {
  for (const s of ['', 'bolha', 'bolha.us/path', 'bolha.us:8443', 'javascript:alert(1)', 'a b.us', 'user:pw@x', '127.0.0.1', 'bolha.us?x=1', 'bolha.us#x', '-a.us'])
    assert.equal(mastodonHost(s), null, s);
});

test('mastodonShareUrl encodes the text', () => {
  assert.equal(mastodonShareUrl('bolha.us', 'LT2 5:36 /km & #corrida\nok'), 'https://bolha.us/share?text=LT2%205%3A36%20%2Fkm%20%26%20%23corrida%0Aok');
});

// The smallest valid baseline JPEG (1x1, grey), so the PDF can be checked by a real parser.
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=', 'base64');

test('buildPdf: byte offsets in the xref match the objects', () => {
  const pdf = buildPdf(JPEG, 1, 1);
  const s = Buffer.from(pdf).toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4\n'));
  assert.ok(s.endsWith('%%EOF\n'));
  const startxref = Number(s.match(/startxref\n(\d+)/)[1]);
  assert.ok(s.slice(startxref).startsWith('xref\n'));
  const offs = [...s.slice(startxref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  assert.equal(offs.length, 5);
  offs.forEach((o, i) => assert.ok(s.slice(o).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
});

test('buildPdf passes qpdf --check (when qpdf is installed)', (t) => {
  try { execFileSync('qpdf', ['--version'], { stdio: 'ignore' }); } catch { t.skip('no qpdf'); return; }
  const dir = mkdtempSync(join(tmpdir(), 'zonas-'));
  const f = join(dir, 'z.pdf');
  writeFileSync(f, buildPdf(JPEG, 1, 1));
  const out = execFileSync('qpdf', ['--check', f]).toString();
  assert.match(out, /No syntax or stream encoding errors/);
});
