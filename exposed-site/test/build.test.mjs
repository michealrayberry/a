import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, markdown } from '../build.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mrbx-'));
const htmlFiles = (dir) =>
  fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.html')).map((f) => path.join(dir, f));

test('pre-launch build: every page is labeled adult, gated, canonical and noindex', () => {
  const out = tmp();
  const r = build({ outDir: out, overrides: { launched: false } });
  const files = htmlFiles(out);
  assert.equal(files.length, r.pages.length);
  for (const f of files) {
    const html = fs.readFileSync(f, 'utf8');
    assert.match(html, /<meta name="rating" content="adult">/, f);
    assert.match(html, /id="age-gate"/, f);
    assert.match(html, /<link rel="canonical" href="https:\/\/michealrayberryexposed\.com\//, f);
    assert.match(html, /<meta name="robots" content="noindex">/, f);
  }
  assert.match(fs.readFileSync(path.join(out, '_headers'), 'utf8'), /X-Robots-Tag: noindex/);
});

test('pre-launch build: video watch page has valid VideoObject data and no eager player', () => {
  const out = tmp();
  build({ outDir: out, overrides: { launched: false } });
  const html = fs.readFileSync(path.join(out, 'videos/sample-video/index.html'), 'utf8');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]));
  const video = blocks.find((b) => b['@type'] === 'VideoObject');
  assert.ok(video);
  assert.equal(video.isFamilyFriendly, false);
  assert.ok(video.uploadDate && video.thumbnailUrl.length);
  assert.doesNotMatch(html, /<iframe[^>]*\ssrc=/);
});

test('launched build: samples are dropped, pages are indexable, sitemap lists only real pages', () => {
  const out = tmp();
  const r = build({ outDir: out, overrides: { launched: true } });
  assert.ok(!r.pages.some((p) => p.includes('sample')));
  assert.ok(!fs.existsSync(path.join(out, 'videos/sample-video')));
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.doesNotMatch(home, /noindex/);
  assert.match(home, /<meta name="rating" content="adult">/);
  const sm = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8');
  assert.doesNotMatch(sm, /sample|404/);
  assert.match(sm, /<loc>https:\/\/michealrayberryexposed\.com\/videos\/<\/loc>/);
  assert.doesNotMatch(fs.readFileSync(path.join(out, '_headers'), 'utf8'), /noindex/);
  assert.match(fs.readFileSync(path.join(out, '404.html'), 'utf8'), /noindex/);
});

test('markdown escapes HTML and only links http(s) or site-relative URLs', () => {
  const html = markdown('Hi <script>x</script> [a](javascript:alert(1)) [b](https://example.com/)');
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /href="javascript/);
  assert.match(html, /<a href="https:\/\/example\.com\/">b<\/a>/);
});
