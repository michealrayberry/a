import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { makeHarness, type Harness } from './helpers.js';
import { ensureProjectDay } from '../src/engine.js';
import { setPublicStatus } from '../src/services/review.js';

/** Harness with two days: one PUBLIC (with requirements, a weight and links) and one UNLISTED. */
function seeded(): Harness & { publicDate: string; unlistedDate: string } {
  const h = makeHarness({ nowIso: '2026-07-27T15:00:00Z' });
  const publicDate = '2026-07-26';
  const unlistedDate = '2026-07-27';
  ensureProjectDay(h.db, h.projectId, publicDate, h.clock);
  ensureProjectDay(h.db, h.projectId, unlistedDate, h.clock);
  const dayId = (d: string) =>
    (h.db.prepare(`SELECT id FROM project_days WHERE projectId = ? AND localDate = ?`).get(h.projectId, d) as { id: string }).id;
  setPublicStatus(h.db, { table: 'project_days', id: dayId(publicDate), status: 'PUBLIC', apId: h.apId }, h.clock);
  setPublicStatus(h.db, { table: 'project_days', id: dayId(unlistedDate), status: 'UNLISTED', apId: h.apId }, h.clock);
  h.db.prepare(`UPDATE requirement_instances SET publicStatus = 'PUBLIC' WHERE projectDayId = ?`).run(dayId(publicDate));
  const req = h.db.prepare(`SELECT id FROM requirement_instances WHERE projectDayId = ? LIMIT 1`).get(dayId(publicDate)) as { id: string };
  h.db
    .prepare(
      `INSERT INTO weights (id, projectId, projectDayId, weight, unit, measuredAt, submittedAt, verificationStatus, publicStatus)
       VALUES ('w1', ?, ?, 301.4, 'lb', '2026-07-26T11:00:00Z', '2026-07-26T11:00:00Z', 'VERIFIED', 'PUBLIC')`,
    )
    .run(h.projectId, dayId(publicDate));
  const link = h.db.prepare(
    `INSERT INTO external_publications (id, projectDayId, requirementInstanceId, platform, url, submittedAt, publicStatus)
     VALUES (?, ?, ?, ?, ?, '2026-07-26T12:00:00Z', 'PUBLIC')`,
  );
  link.run('l1', dayId(publicDate), req.id, 'youtube', 'https://www.youtube.com/watch?v=abc');
  link.run('l2', dayId(publicDate), req.id, 'adult_platform', 'https://xhamster.com/videos/abc');
  const violation = h.db.prepare(
    `INSERT INTO violations (id, projectId, projectDayId, requirementInstanceId, violationNumber, ruleCitation, factualBasis,
       assessedBy, assessedAt, consequenceType, consequenceAmount, dueAt, state, paymentStatus, publicStatus)
     VALUES (?, ?, ?, ?, ?, '§4.2', ?, ?, '2026-07-26T20:00:00Z', 'CORRECTIVE_SESSION', 1, NULL, 'ASSESSED', 'NONE', ?)`,
  );
  violation.run('v1', h.projectId, dayId(publicDate), req.id, 1, 'Morning weigh-in <b>missed</b>.', h.apId, 'PUBLIC');
  violation.run('v2', h.projectId, dayId(publicDate), req.id, 2, 'Unlisted basis.', h.apId, 'UNLISTED');
  violation.run('v3', h.projectId, dayId(publicDate), req.id, 3, 'Private basis.', h.apId, 'PRIVATE');
  return Object.assign(h, { publicDate, unlistedDate });
}

describe('server-rendered public record (SEO)', () => {
  it('home page is server-rendered with title, description, canonical and structured data', async () => {
    const h = seeded();
    const res = await request(h.app).get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<link rel="canonical" href="https://michealrayberry.com/">');
    expect(res.text).toMatch(/<meta name="description" content="[^"]*301\.4 lb/);
    expect(res.text).toContain('href="/days/2026-07-26/"');
    expect(res.text).not.toContain('noindex');
    const ld = [...res.text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]!));
    expect(ld.map((o) => o['@type'])).toEqual(['WebSite', 'Person']);
  });

  it('a public day has its own indexable page with requirements and weight', async () => {
    const h = seeded();
    const res = await request(h.app).get(`/days/${h.publicDate}/`);
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/<title>Day \d+ — July 26, 2026 — /);
    expect(res.text).toContain('<link rel="canonical" href="https://michealrayberry.com/days/2026-07-26/">');
    expect(res.text).toContain('301.4 lb');
    expect(res.text).toContain('BreadcrumbList');
    expect(res.text).not.toContain('noindex');
    expect(res.headers['x-robots-tag']).toBeUndefined();
  });

  it('links to hosts off the allowlist are never rendered', async () => {
    const h = seeded();
    const res = await request(h.app).get(`/days/${h.publicDate}/`);
    expect(res.text).toContain('href="https://www.youtube.com/watch?v=abc"');
    expect(res.text).not.toContain('xhamster');
    expect(res.text).toContain('link not shown on this site');
  });

  it('unlisted records render at their URL but are noindex and absent from lists and the sitemap', async () => {
    const h = seeded();
    const day = await request(h.app).get(`/days/${h.unlistedDate}/`);
    expect(day.status).toBe(200);
    expect(day.text).toContain('<meta name="robots" content="noindex">');
    expect(day.headers['x-robots-tag']).toBe('noindex');
    const v2 = await request(h.app).get('/violations/2/');
    expect(v2.text).toContain('<meta name="robots" content="noindex">');
    for (const p of ['/', '/days/', '/violations/', '/sitemap.xml']) {
      const res = await request(h.app).get(p);
      expect(res.text).not.toContain(`/days/${h.unlistedDate}/`);
      expect(res.text).not.toContain('/violations/2/');
    }
  });

  it('private and missing records return a noindex 404', async () => {
    const h = seeded();
    for (const p of ['/violations/3/', '/days/2026-01-01/', '/days/not-a-date/', '/violations/abc/']) {
      const res = await request(h.app).get(p);
      expect(res.status).toBe(404);
      expect(res.text).toContain('noindex');
      expect(res.text).not.toContain('Private basis');
    }
  });

  it('violation page escapes record text', async () => {
    const h = seeded();
    const res = await request(h.app).get('/violations/1/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Morning weigh-in &lt;b&gt;missed&lt;/b&gt;.');
    expect(res.text).not.toContain('<b>missed</b>');
  });

  it('sitemap lists public pages; robots.txt points to it and blocks private surfaces', async () => {
    const h = seeded();
    const sm = await request(h.app).get('/sitemap.xml');
    expect(sm.headers['content-type']).toContain('xml');
    expect(sm.text).toContain('<loc>https://michealrayberry.com/days/2026-07-26/</loc>');
    expect(sm.text).toContain('<loc>https://michealrayberry.com/violations/1/</loc>');
    expect(sm.text).not.toContain('/violations/3/');
    const robots = await request(h.app).get('/robots.txt');
    expect(robots.text).toContain('Sitemap: https://michealrayberry.com/sitemap.xml');
    expect(robots.text).toContain('Disallow: /portal/');
  });

  it('API and private surfaces are marked noindex', async () => {
    const h = seeded();
    const api = await request(h.app).get('/public/status?slug=test');
    expect(api.headers['x-robots-tag']).toBe('noindex, nofollow');
    const portal = await request(h.app).get('/portal/');
    expect(portal.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('about page, feed and profile links: only allowlisted, non-adult profiles are declared', async () => {
    const h = seeded();
    process.env.PUBLIC_SITE_SAME_AS = 'https://www.youtube.com/@michealrayberry, https://xhamster.com/users/michealrayberry';
    try {
      const about = await request(h.app).get('/about/');
      expect(about.status).toBe(200);
      expect(about.text).toContain('"@type":"ProfilePage"');
      expect(about.text).toContain('https://www.youtube.com/@michealrayberry');
      expect(about.text).not.toContain('xhamster');
    } finally {
      delete process.env.PUBLIC_SITE_SAME_AS;
    }
    const feed = await request(h.app).get('/feed.xml');
    expect(feed.headers['content-type']).toContain('atom');
    expect(feed.text).toContain('<id>https://michealrayberry.com/days/2026-07-26/</id>');
    expect(feed.text).toContain('Violation notice #1');
    expect(feed.text).not.toContain('Unlisted basis');
    const sm = await request(h.app).get('/sitemap.xml');
    expect(sm.text).toContain('<loc>https://michealrayberry.com/about/</loc>');
  });
});
