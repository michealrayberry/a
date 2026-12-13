/**
 * Server-rendered public record (blueprint §14) — the pages search engines index.
 *
 * Every page is built from the same public projection as the JSON API, so it
 * structurally cannot show a private row. Each published day and violation has
 * its own URL, title, description, canonical link and structured data.
 *
 * Search rules:
 *  - PUBLIC records are listed, indexable and in the sitemap.
 *  - UNLISTED records render at their direct URL only, marked noindex.
 *  - Outbound links are rendered only for hosts on the allowlist
 *    (PUBLIC_SITE_LINK_HOSTS); this keeps adult-platform links off the
 *    general-audience domain. Other publications are named without a link.
 */
import { Router, type Response } from 'express';
import { DateTime } from 'luxon';
import type { DB } from '../db.js';
import * as pub from '../services/publicRecord.js';

interface DayRow { localDate: string; dayNumber: number; overallStatus: string; publicPublishedAt: string | null }
interface ViolationRow {
  violationNumber: number; ruleCitation: string | null; factualBasis: string; consequenceType: string | null;
  consequenceAmount: number | null; dueAt: string | null; state: string; assessedAt: string;
}
interface RequirementRow { name: string; evidenceType: string; status: string; timeliness: string | null }
interface LinkRow { platform: string; url: string; visibility: string | null }
type Project = NonNullable<ReturnType<typeof pub.publicProject>>;

interface Page {
  path: string;
  title: string;
  description: string;
  body: string;
  noindex?: boolean;
  jsonld?: object[];
  status?: number;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const xml = esc;
const human = (s: string | null | undefined) => {
  const t = String(s ?? '').replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const ICON: Record<string, string> = { COMPLETE: '✓', PENDING_REVIEW: '…', OPEN: '○', DEFICIENT: '!', MISSED: '✕', LATE: '▲' };
const badge = (s: string) => `<span class="badge b-${esc(s)}" data-icon="${ICON[s] ?? '•'}">${esc(human(s))}</span>`;
const longDate = (isoDate: string) => DateTime.fromISO(isoDate, { zone: 'utc' }).toFormat('MMMM d, yyyy');
const stamp = (iso: string | null | undefined, zone: string) =>
  iso ? DateTime.fromISO(iso, { zone: 'utc' }).setZone(zone).toFormat("MMMM d, yyyy 'at' h:mm a ZZZZ") : '—';
const isoDay = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : undefined);

function defaultSlug(db: DB): string {
  const row = db.prepare(`SELECT publicSlug FROM projects ORDER BY createdAt ASC LIMIT 1`).get() as
    | { publicSlug: string }
    | undefined;
  return row?.publicSlug ?? '';
}

export function publicSiteRouter(db: DB): Router {
  const r = Router();

  const ctx = () => {
    const slug = defaultSlug(db);
    const project = pub.publicProject(db, slug);
    if (!project) return null;
    const baseUrl = (process.env.PUBLIC_BASE_URL ?? `https://${project.domain}`).replace(/\/+$/, '');
    const linkHosts = new Set(
      (process.env.PUBLIC_SITE_LINK_HOSTS ?? `youtube.com,www.youtube.com,youtu.be,${project.domain},www.${project.domain}`)
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    );
    // Non-adult profiles only (e.g. YouTube). Declared in structured data so
    // search engines can tie those accounts to this site.
    const sameAs = (process.env.PUBLIC_SITE_SAME_AS ?? '')
      .split(',')
      .map((u) => u.trim())
      .filter((u) => {
        try {
          const h = new URL(u);
          return h.protocol === 'https:' && linkHosts.has(h.hostname.toLowerCase());
        } catch {
          return false;
        }
      });
    return { slug, project, baseUrl, linkHosts, sameAs };
  };
  type Ctx = NonNullable<ReturnType<typeof ctx>>;

  const layout = (c: Ctx, p: Page) => {
    const url = c.baseUrl + p.path;
    const fullTitle = p.path === '/' ? p.title : `${p.title} | ${c.project.name}`;
    const section = '/' + (p.path.split('/')[1] ?? '');
    const nav = [['/', 'Current status'], ['/days/', 'Daily archive'], ['/violations/', 'Violation notices'], ['/about/', 'About']] as const;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(p.description)}">
${p.noindex ? '<meta name="robots" content="noindex">\n' : ''}<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(c.project.name)}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${esc(url)}">
<meta name="twitter:card" content="summary">
<meta name="author" content="${esc(c.project.participant)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="${esc(c.project.name)}" href="/feed.xml">
<link rel="stylesheet" href="/site.css">${(p.jsonld ?? [])
      .map((o) => `\n<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`)
      .join('')}
</head>
<body>
<header><div class="wrap">
  <div class="eyebrow">Public Accountability Record</div>
  <a class="home" href="/"><div style="font-size:20px;font-weight:650;margin:4px 0 2px">${esc(c.project.name)}</div></a>
  <div class="domain">${esc(c.project.domain)}</div>
  <nav class="site" aria-label="Main">${nav
    .map(([href, label]) => `<a href="${href}"${section === '/' + (href.split('/')[1] ?? '') ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('')}</nav>
</div></header>
<main class="wrap">
${p.body}
  <div class="foot">
    Read-only public record of ${esc(c.project.participant)}. Private evidence and administrative notes are not published here.
  </div>
</main>
</body>
</html>
`;
  };

  const send = (res: Response, c: Ctx, p: Page) => {
    if (p.noindex) res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(p.status ?? 200).type('html').send(layout(c, p));
  };

  const notFound = (res: Response, c: Ctx | null, path: string) => {
    if (!c) return res.status(404).type('text').send('No public record has been published.');
    return send(res, c, {
      path, status: 404, noindex: true, title: 'Page not found', description: 'This page is not part of the public record.',
      body: `<h1 class="page">Page not found</h1><p class="lede">This record does not exist or has not been published. <a href="/">Return to the current status</a>.</p>`,
    });
  };

  const crumbs = (c: Ctx, trail: [string, string][]) => ({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: c.baseUrl + p })),
  });

  const dayTable = (days: DayRow[]) =>
    days.length
      ? `<table><thead><tr><th>Date</th><th class="num">Day</th><th>Status</th></tr></thead><tbody>${days
          .map(
            (d) =>
              `<tr><td><a href="/days/${d.localDate}/">${longDate(d.localDate)}</a></td><td class="num">${d.dayNumber}</td><td>${badge(d.overallStatus)}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<div class="empty">No published daily records yet.</div>';

  const violationTable = (v: ViolationRow[]) =>
    v.length
      ? `<table><thead><tr><th class="num">#</th><th>Basis</th><th class="num">Amount</th><th>State</th></tr></thead><tbody>${v
          .map(
            (x) =>
              `<tr><td class="num"><a href="/violations/${x.violationNumber}/">${x.violationNumber}</a></td><td>${esc(x.factualBasis)}</td><td class="num">${esc(x.consequenceAmount ?? '—')}</td><td>${badge(x.state)}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<div class="empty">No violations have been published.</div>';

  // ---- Home: current status ----
  r.get('/', (_req, res) => {
    const c = ctx();
    if (!c) return notFound(res, c, '/');
    const s = pub.publicStatus(db, c.slug)!;
    const weights = pub.publicWeights(db, c.slug) as { weight: number; unit: string; measuredAt: string }[];
    const days = pub.publicProjectDays(db, c.slug, { listedOnly: true }) as DayRow[];
    const violations = pub.publicViolations(db, c.slug, { listedOnly: true }) as ViolationRow[];
    const stat = (label: string, num: unknown, sub = '') =>
      `<div class="stat"><div class="label">${label}</div><div class="num">${esc(num ?? '—')}</div><div class="sub">${esc(sub)}</div></div>`;
    const description =
      `The public accountability record of ${c.project.participant}: verified weigh-ins, daily requirement results and published violation notices.` +
      (s.currentVerifiedWeight != null ? ` Current verified weight ${s.currentVerifiedWeight} ${s.unit}; goal ${s.goalWeight} ${s.unit}.` : '');
    send(res, c, {
      path: '/',
      title: `${c.project.name} — Public Record`,
      description,
      jsonld: [
        { '@context': 'https://schema.org', '@type': 'WebSite', name: c.project.name, alternateName: [c.project.participant, c.project.domain], url: c.baseUrl + '/' },
        { '@context': 'https://schema.org', '@type': 'Person', '@id': c.baseUrl + '/about/#person', name: c.project.participant, url: c.baseUrl + '/about/', ...(c.sameAs.length ? { sameAs: c.sameAs } : {}) },
      ],
      body: `  <h1 class="page">${esc(c.project.name)}</h1>
  <p class="lede">The official public record of ${esc(c.project.participant)}'s accountability project. Every entry here was reviewed and published by the Accountability Partner.</p>
  <section id="status">
    <h2>Current Status</h2>
    <div class="grid">${
      stat('Current verified', s.currentVerifiedWeight, s.unit) +
      stat('Start', s.startWeight, s.unit) +
      stat('Goal', s.goalWeight, s.unit) +
      stat('Total change', s.totalVerifiedChange, s.unit) +
      stat('Project day', s.currentProjectDay) +
      `<div class="stat"><div class="label">Latest day</div><div>${s.latestDayStatus ? badge(s.latestDayStatus) : '—'}</div></div>`
    }</div>
    <div class="note">Last updated: ${esc(stamp(s.lastUpdated, c.project.timeZone))}</div>
  </section>
  <section>
    <h2>Verified Weight History</h2>
    ${
      weights.length
        ? `<table><thead><tr><th>Measured</th><th class="num">Weight</th></tr></thead><tbody>${weights
            .map((w) => `<tr><td>${esc(stamp(w.measuredAt, c.project.timeZone))}</td><td class="num">${esc(w.weight)} ${esc(w.unit)}</td></tr>`)
            .join('')}</tbody></table>`
        : '<div class="empty">No verified weights have been published yet.</div>'
    }
  </section>
  <section>
    <h2>Recent Days</h2>
    ${dayTable(days.slice(0, 14))}
    ${days.length > 14 ? `<p class="note"><a href="/days/">View all ${days.length} published days</a></p>` : ''}
  </section>
  <section>
    <h2>Published Violation Notices</h2>
    ${violationTable(violations)}
  </section>`,
    });
  });

  // ---- Daily archive ----
  r.get('/days/', (_req, res) => {
    const c = ctx();
    if (!c) return notFound(res, c, '/days/');
    const days = pub.publicProjectDays(db, c.slug, { listedOnly: true }) as DayRow[];
    send(res, c, {
      path: '/days/',
      title: 'Daily archive',
      description: `Every published day of ${c.project.participant}'s accountability project, with the reviewed result for each day.`,
      jsonld: [crumbs(c, [['Daily archive', '/days/']])],
      body: `  <h1 class="page">Daily archive</h1>
  <p class="lede">${days.length} published ${days.length === 1 ? 'day' : 'days'}, newest first.</p>
  <section>${dayTable(days)}</section>`,
    });
  });

  r.get('/days/:date/', (req, res) => {
    const c = ctx();
    const date = req.params.date!;
    const path = `/days/${date}/`;
    const day = c && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? (pub.publicProjectDay(db, c.slug, date) as
          | (DayRow & { requirements: RequirementRow[]; publishedLinks: LinkRow[] })
          | null)
      : null;
    if (!c || !day) return notFound(res, c, path);
    const listed = pub.publicProjectDays(db, c.slug, { listedOnly: true }) as DayRow[];
    const idx = listed.findIndex((d) => d.localDate === date);
    const newer = idx > 0 ? listed[idx - 1] : undefined;
    const older = idx >= 0 ? listed[idx + 1] : undefined;
    const weight = pub.publicDayWeight(db, c.slug, date);
    const done = day.requirements.filter((q) => ['VERIFIED', 'COMPLETE'].includes(q.status)).length;
    const title = `Day ${day.dayNumber} — ${longDate(date)} — ${human(day.overallStatus)}`;
    const description =
      `Day ${day.dayNumber} of ${c.project.participant}'s accountability project (${longDate(date)}): ${human(day.overallStatus).toLowerCase()}.` +
      (day.requirements.length ? ` ${done} of ${day.requirements.length} published requirements verified.` : '') +
      (weight ? ` Verified weight ${weight.weight} ${weight.unit}.` : '');
    const links = day.publishedLinks.map((l) => {
      let host = '';
      try {
        const u = new URL(l.url);
        if (u.protocol === 'https:') host = u.hostname.toLowerCase();
      } catch { /* not a URL: named without a link */ }
      return c.linkHosts.has(host)
        ? `<li><a href="${esc(l.url)}" rel="noopener">${esc(human(l.platform))}</a></li>`
        : `<li>${esc(human(l.platform))} <span class="note">(published; link not shown on this site)</span></li>`;
    });
    send(res, c, {
      path,
      title,
      description,
      noindex: idx < 0,
      jsonld: [
        {
          '@context': 'https://schema.org', '@type': 'WebPage', name: title, description, url: c.baseUrl + path,
          ...(day.publicPublishedAt ? { datePublished: day.publicPublishedAt } : {}),
          isPartOf: { '@type': 'WebSite', name: c.project.name, url: c.baseUrl + '/' },
          about: { '@type': 'Person', name: c.project.participant },
        },
        crumbs(c, [['Daily archive', '/days/'], [`Day ${day.dayNumber}`, path]]),
      ],
      body: `  <p class="crumbs"><a href="/days/">Daily archive</a></p>
  <h1 class="page">Day ${day.dayNumber} — <time datetime="${esc(date)}">${longDate(date)}</time></h1>
  <p class="lede">Overall result: ${badge(day.overallStatus)}</p>
  <section>
    <h2>Summary</h2>
    <dl class="facts">
      <dt>Project day</dt><dd>${day.dayNumber}</dd>
      <dt>Date</dt><dd>${longDate(date)}</dd>
      <dt>Verified weight</dt><dd>${weight ? `${esc(weight.weight)} ${esc(weight.unit)}` : 'Not published'}</dd>
      <dt>Published</dt><dd>${esc(stamp(day.publicPublishedAt, c.project.timeZone))}</dd>
    </dl>
  </section>
  <section>
    <h2>Requirements</h2>
    ${
      day.requirements.length
        ? `<table><thead><tr><th>Requirement</th><th>Evidence</th><th>Status</th><th>Timeliness</th></tr></thead><tbody>${day.requirements
            .map(
              (q) =>
                `<tr><td>${esc(q.name)}</td><td>${esc(human(q.evidenceType))}</td><td>${badge(q.status)}</td><td>${q.timeliness ? esc(human(q.timeliness)) : '—'}</td></tr>`,
            )
            .join('')}</tbody></table>`
        : '<div class="empty">No requirement results have been published for this day.</div>'
    }
  </section>
  ${links.length ? `<section><h2>Published Documentation</h2><ul>${links.join('')}</ul></section>` : ''}
  <nav class="pager" aria-label="Adjacent days">
    <span>${older ? `<a href="/days/${older.localDate}/" rel="prev">← Day ${older.dayNumber}</a>` : ''}</span>
    <span>${newer ? `<a href="/days/${newer.localDate}/" rel="next">Day ${newer.dayNumber} →</a>` : ''}</span>
  </nav>`,
    });
  });

  // ---- Violations ----
  r.get('/violations/', (_req, res) => {
    const c = ctx();
    if (!c) return notFound(res, c, '/violations/');
    const v = pub.publicViolations(db, c.slug, { listedOnly: true }) as ViolationRow[];
    send(res, c, {
      path: '/violations/',
      title: 'Violation notices',
      description: `Published violation notices in ${c.project.participant}'s accountability project: the rule, the factual basis, the consequence and its current state.`,
      jsonld: [crumbs(c, [['Violation notices', '/violations/']])],
      body: `  <h1 class="page">Violation notices</h1>
  <p class="lede">${v.length} published ${v.length === 1 ? 'notice' : 'notices'}. Failures are documented here, not concealed.</p>
  <section>${violationTable(v)}</section>`,
    });
  });

  r.get('/violations/:number/', (req, res) => {
    const c = ctx();
    const n = Number(req.params.number);
    const path = `/violations/${req.params.number}/`;
    const all = c ? (pub.publicViolations(db, c.slug) as ViolationRow[]) : [];
    const v = Number.isInteger(n) ? all.find((x) => x.violationNumber === n) : undefined;
    if (!c || !v) return notFound(res, c, path);
    const listed = (pub.publicViolations(db, c.slug, { listedOnly: true }) as ViolationRow[]).some((x) => x.violationNumber === n);
    const title = `Violation notice #${v.violationNumber} — ${human(v.state)}`;
    const basis = v.factualBasis.length > 150 ? v.factualBasis.slice(0, 147) + '…' : v.factualBasis;
    const description = `Violation notice #${v.violationNumber}, assessed ${longDate(v.assessedAt.slice(0, 10))}: ${basis}`;
    send(res, c, {
      path,
      title,
      description,
      noindex: !listed,
      jsonld: [
        {
          '@context': 'https://schema.org', '@type': 'WebPage', name: title, description, url: c.baseUrl + path,
          datePublished: v.assessedAt,
          isPartOf: { '@type': 'WebSite', name: c.project.name, url: c.baseUrl + '/' },
          about: { '@type': 'Person', name: c.project.participant },
        },
        crumbs(c, [['Violation notices', '/violations/'], [`Notice #${v.violationNumber}`, path]]),
      ],
      body: `  <p class="crumbs"><a href="/violations/">Violation notices</a></p>
  <h1 class="page">Violation notice #${v.violationNumber}</h1>
  <p class="lede">Current state: ${badge(v.state)}</p>
  <section>
    <h2>Notice</h2>
    <dl class="facts">
      <dt>Assessed</dt><dd><time datetime="${esc(v.assessedAt)}">${esc(stamp(v.assessedAt, c.project.timeZone))}</time></dd>
      <dt>Rule</dt><dd>${esc(v.ruleCitation ?? '—')}</dd>
      <dt>Factual basis</dt><dd>${esc(v.factualBasis)}</dd>
      <dt>Consequence</dt><dd>${v.consequenceType ? esc(human(v.consequenceType)) : '—'}${v.consequenceAmount != null ? ` — ${esc(v.consequenceAmount)}` : ''}</dd>
      <dt>Due</dt><dd>${esc(stamp(v.dueAt, c.project.timeZone))}</dd>
    </dl>
  </section>`,
    });
  });

  // ---- About ----
  r.get('/about/', (_req, res) => {
    const c = ctx();
    if (!c) return notFound(res, c, '/about/');
    const p = c.project;
    const description = `About ${p.participant} and the ${p.name}: what is recorded each day, who reviews it, and how results and violations are published.`;
    send(res, c, {
      path: '/about/',
      title: `About ${p.participant}`,
      description,
      jsonld: [
        {
          '@context': 'https://schema.org', '@type': 'ProfilePage', url: c.baseUrl + '/about/',
          mainEntity: {
            '@type': 'Person', '@id': c.baseUrl + '/about/#person', name: p.participant, url: c.baseUrl + '/about/', description,
            ...(c.sameAs.length ? { sameAs: c.sameAs } : {}),
          },
        },
        crumbs(c, [['About', '/about/']]),
      ],
      body: `  <h1 class="page">About ${esc(p.participant)}</h1>
  <p class="lede">${esc(p.name)} is ${esc(p.participant)}'s voluntary, publicly documented accountability project.</p>
  <section>
    <h2>The Project</h2>
    <dl class="facts">
      <dt>Participant</dt><dd>${esc(p.participant)}</dd>
      <dt>Started</dt><dd>${p.startDate ? `<time datetime="${esc(p.startDate)}">${longDate(p.startDate)}</time>` : '—'}</dd>
      <dt>Starting weight</dt><dd>${esc(p.startWeight)} ${esc(p.unit)}</dd>
      <dt>Goal weight</dt><dd>${esc(p.goalWeight)} ${esc(p.unit)}</dd>
      <dt>Project time zone</dt><dd>${esc(p.timeZone)}</dd>
    </dl>
  </section>
  <section>
    <h2>How This Record Works</h2>
    <p>Each project day has a fixed set of requirements with deadlines. ${esc(p.participant)} submits evidence for each one; the time it arrives is recorded by the server, not by the device.</p>
    <p>An Accountability Partner reviews every submission and either verifies it or records a deficiency. Missed or deficient requirements can result in a violation notice with a stated consequence.</p>
    <p>Nothing appears here until the Accountability Partner publishes it. Published results are not quietly edited: corrections keep the original entry, and failures stay on the record.</p>
    <p>See the <a href="/">current status</a>, the <a href="/days/">daily archive</a> and the <a href="/violations/">violation notices</a>.</p>
  </section>${
    c.sameAs.length
      ? `\n  <section><h2>Elsewhere</h2><ul>${c.sameAs.map((u) => `<li><a href="${esc(u)}" rel="me noopener">${esc(new URL(u).hostname.replace(/^www\\./, ''))}</a></li>`).join('')}</ul></section>`
      : ''
  }`,
    });
  });

  // ---- Feed ----
  r.get('/feed.xml', (_req, res) => {
    const c = ctx();
    if (!c) return res.status(404).type('text').send('Not found');
    const days = (pub.publicProjectDays(db, c.slug, { listedOnly: true }) as DayRow[]).map((d) => ({
      path: `/days/${d.localDate}/`,
      title: `Day ${d.dayNumber} — ${longDate(d.localDate)} — ${human(d.overallStatus)}`,
      updated: d.publicPublishedAt ?? `${d.localDate}T00:00:00Z`,
      summary: `Result for project day ${d.dayNumber}: ${human(d.overallStatus).toLowerCase()}.`,
    }));
    const violations = (pub.publicViolations(db, c.slug, { listedOnly: true }) as ViolationRow[]).map((v) => ({
      path: `/violations/${v.violationNumber}/`,
      title: `Violation notice #${v.violationNumber}`,
      updated: v.assessedAt,
      summary: v.factualBasis,
    }));
    const entries = [...days, ...violations].sort((a, b) => (a.updated < b.updated ? 1 : -1)).slice(0, 50);
    res.type('application/atom+xml').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">\n  <title>${xml(c.project.name)}</title>\n  <id>${xml(c.baseUrl)}/</id>\n  <link href="${xml(c.baseUrl)}/"/>\n  <link rel="self" href="${xml(c.baseUrl)}/feed.xml"/>\n  <updated>${xml(entries[0]?.updated ?? '1970-01-01T00:00:00Z')}</updated>\n  <author><name>${xml(c.project.participant)}</name></author>\n${entries
        .map(
          (e) =>
            `  <entry><title>${xml(e.title)}</title><id>${xml(c.baseUrl + e.path)}</id><link href="${xml(c.baseUrl + e.path)}"/><updated>${xml(e.updated)}</updated><summary>${xml(e.summary)}</summary></entry>`,
        )
        .join('\n')}\n</feed>\n`,
    );
  });

  // ---- Crawler files ----
  r.get('/robots.txt', (_req, res) => {
    const c = ctx();
    const base = c?.baseUrl ?? '';
    res.type('text/plain').send(
      `User-agent: *\nAllow: /\nDisallow: /portal/\nDisallow: /app/\nDisallow: /auth/\nDisallow: /participant/\nDisallow: /ap/\n` +
        (base ? `\nSitemap: ${base}/sitemap.xml\n` : ''),
    );
  });

  r.get('/sitemap.xml', (_req, res) => {
    const c = ctx();
    if (!c) return res.status(404).type('text').send('Not found');
    const days = pub.publicProjectDays(db, c.slug, { listedOnly: true }) as DayRow[];
    const violations = pub.publicViolations(db, c.slug, { listedOnly: true }) as ViolationRow[];
    const latest = isoDay(days.map((d) => d.publicPublishedAt).filter(Boolean).sort().pop());
    const urls: [string, string | undefined][] = [
      ['/', latest],
      ['/days/', latest],
      ['/violations/', isoDay(violations.map((v) => v.assessedAt).sort().pop())],
      ['/about/', undefined],
      ...days.map((d): [string, string | undefined] => [`/days/${d.localDate}/`, isoDay(d.publicPublishedAt)]),
      ...violations.map((v): [string, string | undefined] => [`/violations/${v.violationNumber}/`, isoDay(v.assessedAt)]),
    ];
    res.type('application/xml').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map(([p, mod]) => `  <url><loc>${xml(c.baseUrl + p)}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ''}</url>`)
        .join('\n')}\n</urlset>\n`,
    );
  });

  return r;
}
