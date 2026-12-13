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

test('galleries: non-sample gallery must link out to an allowed platform', () => {
  const dir = new URL('../content/galleries/', import.meta.url).pathname;
  const file = path.join(dir, 'zz-test-gallery.json');
  const g = { title: 'T', description: 'D', published: '2026-12-02', previews: [{ src: '/media/placeholder.svg', alt: 'a' }] };
  try {
    fs.writeFileSync(file, JSON.stringify(g));
    assert.throws(() => build({ outDir: tmp() }), /missing "fullSetUrl"/);
    fs.writeFileSync(file, JSON.stringify({ ...g, fullSetUrl: 'https://evil.example/set' }));
    assert.throws(() => build({ outDir: tmp() }), /allowedLinkHosts/);
    fs.writeFileSync(file, JSON.stringify({ ...g, fullSetUrl: 'https://xhamster.com/photos/gallery/x', fullSetCount: 30 }));
    const out = tmp();
    build({ outDir: out, overrides: { launched: true } });
    const html = fs.readFileSync(path.join(out, 'photography/zz-test-gallery/index.html'), 'utf8');
    assert.match(html, /href="https:\/\/xhamster\.com\/photos\/gallery\/x"[^>]*>View the full set \(30 photos\) on xHamster/);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('discovery extras: feed, favicon, profile links, tag pages', () => {
  const out = tmp();
  build({ outDir: out, overrides: { launched: false } });
  assert.match(fs.readFileSync(path.join(out, 'feed.xml'), 'utf8'), /<entry><title>Sample video title<\/title>/);
  assert.ok(fs.existsSync(path.join(out, 'favicon.svg')));
  const profiles = fs.readFileSync(path.join(out, 'profiles/index.html'), 'utf8');
  assert.match(profiles, /href="https:\/\/xhamster\.com\/users\/michealrayberry" rel="me noopener"/);
  const tag = fs.readFileSync(path.join(out, 'tags/sample/index.html'), 'utf8');
  assert.match(tag, /\/videos\/sample-video\//);
  assert.match(tag, /\/photography\/sample-gallery\//);
  const video = fs.readFileSync(path.join(out, 'videos/sample-video/index.html'), 'utf8');
  assert.match(video, /<h2>Related<\/h2>/);
  const about = fs.readFileSync(path.join(out, 'about/index.html'), 'utf8');
  assert.match(about, /"@type":"ProfilePage"/);
});

test('self-exposure framing: consent statement exists and is linked from every page', () => {
  const out = tmp();
  build({ outDir: out, overrides: { launched: true } });
  assert.match(fs.readFileSync(path.join(out, 'consent/index.html'), 'utf8'), /voluntarily and at my own request/);
  assert.match(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8'), /\/consent\//);
  for (const f of htmlFiles(out)) assert.match(fs.readFileSync(f, 'utf8'), /href="\/consent\/"/, f);
});

test('link hub: home lists links, elsewhere and the repost request; share page states limits', () => {
  const out = tmp();
  build({ outDir: out, overrides: { launched: false } });
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(home, /<h2>My links<\/h2>/);
  assert.match(home, /href="https:\/\/x\.com\/michealrayberry"/);
  assert.match(home, /Seen elsewhere/);
  assert.match(home, /href="\/share\/"/);
  const share = fs.readFileSync(path.join(out, 'share/index.html'), 'utf8');
  assert.match(share, /Adults only/);
  assert.match(share, /Do not add an address/);
  assert.match(share, /data-copy/);
  const video = fs.readFileSync(path.join(out, 'videos/sample-video/index.html'), 'utf8');
  assert.match(video, /data-share-url="https:\/\/michealrayberryexposed\.com\/videos\/sample-video\/"/);
  const launched = tmp();
  build({ outDir: launched, overrides: { launched: true } });
  assert.match(fs.readFileSync(path.join(launched, 'elsewhere/index.html'), 'utf8'), /Nobody has listed me yet/);
});
