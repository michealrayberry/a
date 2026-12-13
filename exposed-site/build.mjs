// Static site generator for michealrayberryexposed.com. No dependencies.
// Usage: node build.mjs            (reads site.config.json, writes dist/)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const fmtDate = (iso) =>
  new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

// ---------- content loading ----------

function readJsonDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ slug: f.replace(/\.json$/, ''), ...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) }));
}

function parseFrontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const v = line.slice(i + 1).trim();
    data[line.slice(0, i).trim()] = v === 'true' ? true : v === 'false' ? false : v;
  }
  return { data, body: m[2] };
}

function readMarkdownDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const { data, body } = parseFrontMatter(fs.readFileSync(path.join(dir, f), 'utf8'));
      return { slug: f.replace(/\.md$/, ''), ...data, body };
    });
}

// Small Markdown subset: ## headings, paragraphs, - lists, **bold**, *em*, `code`, [text](https://url).
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)/g, '<a href="$2">$1</a>');
}

export function markdown(src) {
  return src
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n');
      const h = /^(#{2,4})\s+(.*)$/.exec(block);
      if (h && lines.length === 1) return `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`;
      if (lines.every((l) => /^[-*]\s+/.test(l)))
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-*]\s+/, ''))}</li>`).join('')}</ul>`;
      return `<p>${inline(lines.join(' '))}</p>`;
    })
    .join('\n');
}

// ---------- validation ----------

function validate(cfg, c) {
  const errors = [];
  const warnings = [];
  const collSlugs = new Set(c.collections.map((x) => x.slug));
  const linkOk = (url) => {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && cfg.allowedLinkHosts.includes(u.hostname);
    } catch {
      return false;
    }
  };
  const need = (item, kind, fields) => {
    for (const f of fields) if (!item[f]) errors.push(`${kind} "${item.slug}": missing "${f}"`);
    if (item.published && !/^\d{4}-\d{2}-\d{2}$/.test(item.published))
      errors.push(`${kind} "${item.slug}": published must be YYYY-MM-DD`);
    if (item.collection && !collSlugs.has(item.collection))
      errors.push(`${kind} "${item.slug}": unknown collection "${item.collection}"`);
  };
  for (const v of c.videos) {
    need(v, 'video', ['title', 'description', 'published', 'thumbnail']);
    if (v.duration && !/^PT(\d+H)?(\d+M)?(\d+S)?$/.test(v.duration))
      errors.push(`video "${v.slug}": duration must be ISO 8601, e.g. PT4M30S`);
    if (v.platformUrl && !linkOk(v.platformUrl))
      errors.push(`video "${v.slug}": platformUrl must be https on one of allowedLinkHosts (${cfg.allowedLinkHosts.join(', ')})`);
    if (v.embedUrl) {
      let host = null;
      try {
        const u = new URL(v.embedUrl);
        if (u.protocol === 'https:') host = u.hostname;
      } catch {}
      if (!host || !cfg.allowedEmbedHosts.includes(host))
        errors.push(`video "${v.slug}": embedUrl must be https on one of allowedEmbedHosts (${cfg.allowedEmbedHosts.join(', ')})`);
    } else if (!v.sample) {
      warnings.push(`video "${v.slug}": no embedUrl — the watch page will show only a thumbnail and link`);
    }
  }
  for (const g of c.galleries) {
    need(g, 'gallery', ['title', 'description', 'published']);
    if (!g.previews?.length) errors.push(`gallery "${g.slug}": no previews`);
    if (g.fullSetUrl) {
      if (!linkOk(g.fullSetUrl)) errors.push(`gallery "${g.slug}": fullSetUrl must be https on one of allowedLinkHosts (${cfg.allowedLinkHosts.join(', ')})`);
    } else if (!g.sample) {
      errors.push(`gallery "${g.slug}": missing "fullSetUrl" (galleries show previews and link out to the full set)`);
    }
    for (const [i, im] of (g.previews ?? []).entries()) {
      if (!im.src) errors.push(`gallery "${g.slug}" preview ${i + 1}: missing src`);
      if (!im.alt) errors.push(`gallery "${g.slug}" preview ${i + 1}: missing alt text`);
      if (!im.sample && /(^|\/)(img|dsc|image|photo)?[-_]?\d+\.\w+$/i.test(im.src ?? ''))
        warnings.push(`gallery "${g.slug}": "${im.src}" is not a descriptive filename`);
    }
  }
  for (const j of c.journal) need(j, 'journal entry', ['title', 'description', 'published']);
  for (const [i, e] of c.elsewhere.entries()) {
    const label = `elsewhere entry ${i + 1}`;
    for (const f of ['title', 'site', 'found']) if (!e[f]) errors.push(`${label}: missing "${f}"`);
    if (e.found && !/^\d{4}-\d{2}-\d{2}$/.test(e.found)) errors.push(`${label}: found must be YYYY-MM-DD`);
    let ok = false;
    try {
      ok = new URL(e.url).protocol === 'https:';
    } catch {}
    if (!ok && !(e.sample && !e.url)) errors.push(`${label}: url must be an https link`);
  }
  if (cfg.launched) {
    if (!cfg.records2257.custodian || !cfg.records2257.address)
      warnings.push('records2257 custodian/address are empty — the 2257 page is incomplete');
    if (!cfg.profiles.some((p) => p.url)) warnings.push('no profile URLs set in site.config.json');
  }
  return { errors, warnings };
}

// ---------- rendering ----------

const NAV = [
  ['/', 'Home'],
  ['/profiles/', 'My links'],
  ['/elsewhere/', 'Seen elsewhere'],
  ['/share/', 'Repost me'],
  ['/videos/', 'Videos'],
  ['/photography/', 'Photography'],
  ['/journal/', 'Journal'],
  ['/about/', 'About'],
];

function layout(cfg, p) {
  const url = cfg.baseUrl + p.path;
  const section = '/' + p.path.split('/')[1] + (p.path === '/' ? '' : '/');
  const title = p.path === '/' ? `${cfg.name} — ${cfg.tagline}` : `${p.title} — ${cfg.name}`;
  const robots = cfg.launched && !p.noindex ? '' : '\n<meta name="robots" content="noindex">';
  const ogImage = p.image ? `\n<meta property="og:image" content="${esc(cfg.baseUrl + p.image)}">` : '';
  const jsonld = (p.jsonld ?? [])
    .map((o) => `\n<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(p.description)}">
<meta name="rating" content="adult">
<meta name="rating" content="RTA-5042-1996-1400-1577-RTA">${robots}
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="${p.ogType ?? 'website'}">
<meta property="og:site_name" content="${esc(cfg.name)}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${esc(url)}">${ogImage}
<meta name="author" content="${esc(cfg.creator)}">
<meta name="twitter:card" content="${p.image ? 'summary_large_image' : 'summary'}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="${esc(cfg.name)}" href="/feed.xml">
<link rel="stylesheet" href="/assets/site.css">
<script>try{if(localStorage.getItem('mrbx-age-ok')==='1')document.documentElement.classList.add('age-ok')}catch(e){}</script>${jsonld}
</head>
<body>
<div id="age-gate" role="dialog" aria-modal="true" aria-labelledby="age-title">
  <div class="box">
    <h2 id="age-title">Adults only (18+)</h2>
    <p>This website contains sexually explicit material. By entering you confirm that you are at least 18 years old (or the age of majority where you live) and that viewing such material is legal in your location.</p>
    <div class="actions">
      <button id="age-yes" type="button">I am 18 or older — Enter</button>
      <a class="leave" href="${esc(cfg.leaveUrl)}" rel="nofollow">Leave</a>
    </div>
    <noscript><p>JavaScript is required to confirm your age and enter.</p></noscript>
  </div>
</div>
<header class="site"><div class="wrap">
  <a class="brand" href="/">${esc(cfg.name)}</a>
  <p class="tagline">${esc(cfg.tagline)}</p>
  <nav class="main" aria-label="Main">${NAV.map(
    ([href, label]) => `<a href="${href}"${href === section ? ' aria-current="page"' : ''}>${label}</a>`,
  ).join('')}</nav>
</div></header>
<main><div class="wrap">
${p.body}
</div></main>
<footer class="site"><div class="wrap">
  <p>© ${new Date().getUTCFullYear()} ${esc(cfg.creator)}. Published by me, about me, at my own request. All content is original and features only a consenting adult.</p>
  <p><a href="/consent/">Consent statement</a> · <a href="/legal/2257/">18 U.S.C. §2257 statement</a> · <a href="/about/">About</a> · <a href="/profiles/">My links</a> · <a href="/collections/">Collections</a> · <a href="/tags/">Tags</a> · <a href="/feed.xml">Feed</a></p>
</div></footer>
<script src="/assets/site.js" defer></script>
</body>
</html>
`;
}

const card = (href, title, sub, img, alt) => `<li class="card"><a href="${href}">${
  img ? `<img src="${esc(img)}" alt="${esc(alt ?? title)}" loading="lazy">` : ''
}<div class="body"><h3>${esc(title)}</h3><p>${esc(sub)}</p></div></a></li>`;

export const tagSlug = (t) => String(t).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const tags = (t) =>
  t?.length ? `<ul class="tags">${t.map((x) => `<li><a href="/tags/${tagSlug(x)}/">${esc(x)}</a></li>`).join('')}</ul>` : '';
const sampleNote = (x) => (x.sample ? '<p class="notice">Sample placeholder — not published once the site is launched.</p>' : '');
const videoCard = (v) => card(`/videos/${v.slug}/`, v.title, fmtDate(v.published), v.thumbnail, `Thumbnail: ${v.title}`);
const galleryCard = (g) =>
  card(`/photography/${g.slug}/`, g.title, `${g.previews.length} previews · ${fmtDate(g.published)}`, g.previews[0].src, g.previews[0].alt);
const platformName = (cfg, url) => {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const match = cfg.profiles.find((p) => p.url && new URL(p.url).hostname.replace(/^www\./, '') === host);
  return match ? match.name : host;
};
const empty = (what) => `<p class="lede">No ${what} published yet.</p>`;
const grid = (items, what) => (items.length ? `<ul class="grid">${items.join('')}</ul>` : empty(what));

const shareBlock = (cfg, p, title) => {
  const url = cfg.baseUrl + p;
  return `<div class="share" data-share-url="${esc(url)}" data-share-title="${esc(title)}">
<h2>Repost this</h2>
<p>Please share this page. Copy the link and post it wherever adults will see it, with my name on it. <a href="/share/">What I am asking for</a>.</p>
<p class="actions"><button type="button" data-copy>Copy link</button>
<a href="https://x.com/intent/post?text=${encodeURIComponent(title)}&amp;url=${encodeURIComponent(url)}" rel="noopener nofollow">Post on X</a>
<button type="button" data-native hidden>Share…</button></p>
<p class="share-url"><code>${esc(url)}</code></p></div>`;
};
const elsewhereList = (items) =>
  `<ul class="list">${items
    .map(
      (e) =>
        `<li>${e.url ? `<a href="${esc(e.url)}" rel="noopener">${esc(e.title)}</a>` : `<strong>${esc(e.title)}</strong>`}<div class="meta">${esc(
          e.site,
        )}${e.postedBy ? ` · posted by ${esc(e.postedBy)}` : ''} · found ${fmtDate(e.found)}${e.sample ? ' · sample placeholder' : ''}</div>${
          e.note ? `<div class="meta">${esc(e.note)}</div>` : ''
        }</li>`,
    )
    .join('')}</ul>`;

function buildPages(cfg, c) {
  const pages = [];
  const collOf = (x) => c.collections.find((k) => k.slug === x.collection);
  const collLink = (x) => (collOf(x) ? ` · Part of <a href="/collections/${collOf(x).slug}/">${esc(collOf(x).title)}</a>` : '');
  const sameAs = cfg.profiles.filter((p) => p.url).map((p) => p.url);
  const person = { '@type': 'Person', '@id': cfg.baseUrl + '/about/#person', name: cfg.creator, url: cfg.baseUrl + '/about/' };
  // Internal linking: other items sharing a collection or tag, most overlap first.
  const all = [
    ...c.videos.map((v) => ({ item: v, d: v.published, html: videoCard(v) })),
    ...c.galleries.map((g) => ({ item: g, d: g.published, html: galleryCard(g) })),
  ];
  const related = (x) => {
    const mine = new Set((x.tags ?? []).map(tagSlug));
    const scored = all
      .filter((o) => o.item !== x)
      .map((o) => ({
        ...o,
        score: (x.collection && o.item.collection === x.collection ? 2 : 0) + (o.item.tags ?? []).filter((t) => mine.has(tagSlug(t))).length,
      }))
      .filter((o) => o.score > 0)
      .sort((a, b) => b.score - a.score || b.d.localeCompare(a.d))
      .slice(0, 4);
    return scored.length ? `<h2>Related</h2><ul class="grid">${scored.map((o) => o.html).join('')}</ul>` : '';
  };
  const crumbs = (trail) => ({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: cfg.baseUrl + p })),
  });

  // Home
  const latest = [
    ...c.videos.map((v) => ({ d: v.published, html: videoCard(v) })),
    ...c.galleries.map((g) => ({ d: g.published, html: galleryCard(g) })),
  ]
    .sort((a, b) => b.d.localeCompare(a.d))
    .slice(0, 6)
    .map((x) => x.html);
  pages.push({
    path: '/',
    title: cfg.name,
    description: cfg.description,
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'WebSite', name: cfg.name, alternateName: [cfg.creator, cfg.baseUrl.replace(/^https?:\/\//, '')], url: cfg.baseUrl + '/', isFamilyFriendly: false, publisher: person },
      { '@context': 'https://schema.org', ...person, sameAs },
    ],
    body: `<h1>${esc(cfg.name)}</h1>
<p class="lede">${esc(cfg.description)}</p>
<p class="notice">Everything here is published by me, about me, at my own request. <a href="/consent/">Read my consent statement</a>.</p>
<h2>My links</h2>
${
  sameAs.length
    ? `<ul class="links">${cfg.profiles
        .filter((p) => p.url)
        .map((p) => `<li><a href="${esc(p.url)}" rel="me noopener"><strong>${esc(p.name)}</strong><span>${esc(p.note ?? '')}</span></a></li>`)
        .join('')}</ul>`
    : empty('links')
}
<div class="beg">
<h2>Repost me. Please.</h2>
<p>I am asking you to spread this. Share my links, repost my pictures and videos, and put my name on them. The more places I am listed, the more exposed I am, and that is what I want.</p>
<p><a class="cta" href="/share/">How to repost me</a></p>
</div>
<h2>Seen elsewhere</h2>
${
  c.elsewhere.length
    ? `${elsewhereList(c.elsewhere.slice(0, 5))}<p><a href="/elsewhere/">Every place I have been listed (${c.elsewhere.length})</a></p>`
    : `<p class="lede">Nobody has listed me yet. <a href="/share/">Be the first</a>.</p>`
}
<h2>Latest releases</h2>
${grid(latest, 'releases')}
${
  c.journal.length
    ? `<h2>From the journal</h2><ul class="list">${c.journal
        .slice(0, 3)
        .map((j) => `<li><a href="/journal/${j.slug}/">${esc(j.title)}</a><div class="meta">${fmtDate(j.published)}</div></li>`)
        .join('')}</ul>`
    : ''
}`,
  });

  // Videos
  pages.push({
    path: '/videos/',
    title: 'Videos',
    description: `Original adult videos by ${cfg.creator}, each with its own page, description and publication date.`,
    body: `<h1>Videos</h1><p class="lede">Original videos, newest first.</p>${grid(c.videos.map(videoCard), 'videos')}`,
  });
  for (const v of c.videos) {
    const p = `/videos/${v.slug}/`;
    const player = v.embedUrl
      ? `<iframe data-src="${esc(v.embedUrl)}" title="${esc(v.title)}" allowfullscreen referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-presentation"></iframe>`
      : `<img src="${esc(v.thumbnail)}" alt="Thumbnail: ${esc(v.title)}">`;
    pages.push({
      path: p,
      title: v.title,
      description: v.description,
      image: v.thumbnail,
      ogType: 'video.other',
      lastmod: v.published,
      video: v,
      jsonld: [
        {
          '@context': 'https://schema.org',
          '@type': 'VideoObject',
          name: v.title,
          description: v.description,
          thumbnailUrl: [cfg.baseUrl + v.thumbnail],
          uploadDate: v.published + 'T00:00:00Z',
          ...(v.duration ? { duration: v.duration } : {}),
          ...(v.embedUrl ? { embedUrl: v.embedUrl } : {}),
          isFamilyFriendly: false,
          creator: person,
        },
        crumbs([['Videos', '/videos/'], [v.title, p]]),
      ],
      body: `<p class="meta"><a href="/videos/">Videos</a></p>
<h1>${esc(v.title)}</h1>
<p class="meta">Published <time datetime="${v.published}">${fmtDate(v.published)}</time>${collLink(v)}</p>
${sampleNote(v)}
<div class="player">${player}</div>
<div class="prose"><p>${esc(v.description)}</p></div>
${v.platformUrl ? `<p><a href="${esc(v.platformUrl)}" rel="noopener">Watch on the hosting platform</a></p>` : ''}
${tags(v.tags)}
${shareBlock(cfg, p, `${v.title} — ${cfg.creator}`)}
${related(v)}`,
    });
  }

  // Photography
  pages.push({
    path: '/photography/',
    title: 'Photography',
    description: `Photography by ${cfg.creator}: preview galleries with links to each full set.`,
    body: `<h1>Photography</h1><p class="lede">Preview galleries, newest first. Each links to the full set on an official profile.</p>${grid(c.galleries.map(galleryCard), 'galleries')}`,
  });
  for (const g of c.galleries) {
    const p = `/photography/${g.slug}/`;
    pages.push({
      path: p,
      title: g.title,
      description: g.description,
      image: g.previews[0].src,
      ogType: 'article',
      lastmod: g.published,
      images: g.previews,
      jsonld: [
        {
          '@context': 'https://schema.org',
          '@type': 'ImageGallery',
          name: g.title,
          description: g.description,
          datePublished: g.published,
          isFamilyFriendly: false,
          creator: person,
          image: g.previews.map((im) => ({
            '@type': 'ImageObject',
            contentUrl: cfg.baseUrl + im.src,
            name: im.title ?? im.alt,
            description: im.alt,
            creator: person,
            creditText: cfg.creator,
            copyrightNotice: `© ${cfg.creator}`,
          })),
        },
        crumbs([['Photography', '/photography/'], [g.title, p]]),
      ],
      body: `<p class="meta"><a href="/photography/">Photography</a></p>
<h1>${esc(g.title)}</h1>
<p class="meta">Published <time datetime="${g.published}">${fmtDate(g.published)}</time> · ${g.previews.length} preview photos${collLink(g)}</p>
${sampleNote(g)}
<div class="prose"><p>${esc(g.description)}</p></div>
<div class="gallery">${g.previews
        .map(
          (im) =>
            `<figure><img src="${esc(im.src)}" alt="${esc(im.alt)}"${im.title ? ` title="${esc(im.title)}"` : ''}${
              im.width && im.height ? ` width="${im.width}" height="${im.height}"` : ''
            } loading="lazy">${im.title ? `<figcaption>${esc(im.title)}</figcaption>` : ''}</figure>`,
        )
        .join('')}</div>
${
  g.fullSetUrl
    ? `<p><a class="cta" href="${esc(g.fullSetUrl)}" rel="noopener">View the full set${
        g.fullSetCount ? ` (${g.fullSetCount} photos)` : ''
      } on ${esc(platformName(cfg, g.fullSetUrl))}</a></p>`
    : ''
}
${tags(g.tags)}
${shareBlock(cfg, p, `${g.title} — ${cfg.creator}`)}
${related(g)}`,
    });
  }

  // Collections
  pages.push({
    path: '/collections/',
    title: 'Collections',
    description: `Organized content series by ${cfg.creator}.`,
    body: `<h1>Collections</h1><p class="lede">Series that group related galleries and videos.</p>${
      c.collections.length
        ? `<ul class="list">${c.collections
            .map((k) => `<li><a href="/collections/${k.slug}/">${esc(k.title)}</a><div class="meta">${esc(k.description)}</div></li>`)
            .join('')}</ul>`
        : empty('collections')
    }`,
  });
  for (const k of c.collections) {
    const vs = c.videos.filter((v) => v.collection === k.slug);
    const gs = c.galleries.filter((g) => g.collection === k.slug);
    pages.push({
      path: `/collections/${k.slug}/`,
      title: k.title,
      description: k.description,
      jsonld: [crumbs([['Collections', '/collections/'], [k.title, `/collections/${k.slug}/`]])],
      body: `<p class="meta"><a href="/collections/">Collections</a></p><h1>${esc(k.title)}</h1>
<p class="lede">${esc(k.description)}</p>${sampleNote(k)}
${vs.length ? `<h2>Videos</h2>${grid(vs.map(videoCard))}` : ''}
${gs.length ? `<h2>Galleries</h2>${grid(gs.map(galleryCard))}` : ''}
${!vs.length && !gs.length ? empty('items in this collection') : ''}`,
    });
  }

  // Journal
  pages.push({
    path: '/journal/',
    title: 'Journal',
    description: `Original written updates from ${cfg.creator}.`,
    body: `<h1>Journal</h1>${
      c.journal.length
        ? `<ul class="list">${c.journal
            .map(
              (j) =>
                `<li><a href="/journal/${j.slug}/">${esc(j.title)}</a><div class="meta">${fmtDate(j.published)} — ${esc(j.description)}</div></li>`,
            )
            .join('')}</ul>`
        : empty('journal entries')
    }`,
  });
  for (const j of c.journal) {
    const p = `/journal/${j.slug}/`;
    pages.push({
      path: p,
      title: j.title,
      description: j.description,
      ogType: 'article',
      lastmod: j.published,
      jsonld: [
        {
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: j.title,
          description: j.description,
          datePublished: j.published,
          author: person,
          isFamilyFriendly: false,
          mainEntityOfPage: cfg.baseUrl + p,
        },
      ],
      body: `<p class="meta"><a href="/journal/">Journal</a></p><h1>${esc(j.title)}</h1>
<p class="meta"><time datetime="${j.published}">${fmtDate(j.published)}</time></p>${sampleNote(j)}
<div class="prose">${markdown(j.body)}</div>`,
    });
  }

  // About
  pages.push({
    path: '/about/',
    title: c.about.title ?? 'About',
    description: c.about.description ?? `About ${cfg.creator}.`,
    ogType: 'profile',
    jsonld: [
      {
        '@context': 'https://schema.org',
        '@type': 'ProfilePage',
        url: cfg.baseUrl + '/about/',
        mainEntity: { ...person, description: c.about.description ?? `About ${cfg.creator}.`, sameAs },
      },
    ],
    body: `<h1>About ${esc(cfg.creator)}</h1><div class="prose">${markdown(c.about.body)}
${cfg.relatedSite?.url ? `<p>Also by me: <a href="${esc(cfg.relatedSite.url)}">${esc(cfg.relatedSite.label)}</a>.</p>` : ''}</div>`,
  });

  // Consent statement: makes plain that this "exposure" site is self-published.
  pages.push({
    path: '/consent/',
    title: c.consent.title ?? 'Consent statement',
    description: c.consent.description ?? `${cfg.creator}'s consent statement.`,
    body: `<h1>${esc(c.consent.title ?? 'Consent statement')}</h1><div class="prose">${markdown(c.consent.body)}</div>`,
  });

  // Profiles
  const live = cfg.profiles.filter((p) => p.url);
  pages.push({
    path: '/profiles/',
    title: 'My links — official profiles',
    description: `Every official link for ${cfg.creator}: the only accounts that are really him.`,
    body: `<h1>My links</h1>
<p class="lede">These are my only official accounts. Follow them, share them, pass them on. Places where other people have posted me are listed under <a href="/elsewhere/">Seen elsewhere</a>.</p>
${
  live.length
    ? `<ul class="list">${live
        .map((p) => `<li><a href="${esc(p.url)}" rel="me noopener">${esc(p.name)}</a><div class="meta">${esc(p.note ?? '')}</div></li>`)
        .join('')}</ul>`
    : empty('profiles')
}`,
  });

  // Seen elsewhere: reposts and listings by other people.
  pages.push({
    path: '/elsewhere/',
    title: 'Seen elsewhere — where others have listed me',
    description: `Every place ${cfg.creator} has been reposted or listed by someone else, with links.`,
    lastmod: c.elsewhere[0]?.found,
    body: `<h1>Seen elsewhere</h1>
<p class="lede">Places where other people have reposted or listed me. I did not post these; I am grateful for every one of them.</p>
${c.elsewhere.length ? elsewhereList(c.elsewhere) : `<p class="lede">Nobody has listed me yet.</p>`}
<div class="beg"><h2>Posted me somewhere?</h2>
<p>Tell me through any of <a href="/profiles/">my official links</a> and I will add it here with credit. Not posted me yet? <a href="/share/">Please do</a>.</p></div>`,
  });

  // Repost me: the request and the terms of the permission.
  pages.push({
    path: '/share/',
    title: c.share.title ?? 'Repost me',
    description: c.share.description ?? `${cfg.creator} asks you to repost and share him.`,
    body: `<h1>${esc(c.share.title ?? 'Repost me')}</h1><div class="prose">${markdown(c.share.body)}</div>
${shareBlock(cfg, '/', cfg.name)}
<h2>Links worth sharing</h2>
<ul class="list">${[
      ...cfg.profiles.filter((p) => p.url).map((p) => `<li><a href="${esc(p.url)}" rel="me noopener">${esc(p.name)}</a><div class="meta"><code>${esc(p.url)}</code></div></li>`),
      ...all.slice(0, 10).map((o) => {
        const path = (o.item.previews ? '/photography/' : '/videos/') + o.item.slug + '/';
        return `<li><a href="${path}">${esc(o.item.title)}</a><div class="meta"><code>${esc(cfg.baseUrl + path)}</code></div></li>`;
      }),
    ].join('')}</ul>`,
  });

  // Tags: one landing page per tag. Tags with a single item are too thin to index.
  const tagMap = new Map();
  for (const o of all)
    for (const t of o.item.tags ?? []) {
      const k = tagSlug(t);
      if (!k) continue;
      if (!tagMap.has(k)) tagMap.set(k, { name: t, items: [] });
      tagMap.get(k).items.push(o);
    }
  const tagList = [...tagMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  pages.push({
    path: '/tags/',
    title: 'Tags',
    description: `Browse ${cfg.creator}'s videos and galleries by tag.`,
    noindex: !tagList.length,
    body: `<h1>Tags</h1>${
      tagList.length
        ? `<ul class="tags">${tagList.map(([k, t]) => `<li><a href="/tags/${k}/">${esc(t.name)} (${t.items.length})</a></li>`).join('')}</ul>`
        : empty('tags')
    }`,
  });
  for (const [k, t] of tagList) {
    const items = t.items.sort((a, b) => b.d.localeCompare(a.d));
    pages.push({
      path: `/tags/${k}/`,
      title: `${t.name} — videos and galleries`,
      description: `${items.length} ${items.length === 1 ? 'release' : 'releases'} by ${cfg.creator} tagged “${t.name}”.`,
      noindex: items.length < 2,
      lastmod: items[0].d,
      jsonld: [crumbs([['Tags', '/tags/'], [t.name, `/tags/${k}/`]])],
      body: `<p class="meta"><a href="/tags/">Tags</a></p><h1>${esc(t.name)}</h1>
<p class="lede">Videos and galleries by ${esc(cfg.creator)} tagged “${esc(t.name)}”.</p>
<ul class="grid">${items.map((o) => o.html).join('')}</ul>`,
    });
  }

  // Legal
  const r = cfg.records2257;
  pages.push({
    path: '/legal/2257/',
    title: '18 U.S.C. §2257 statement',
    description: 'Record-keeping compliance statement.',
    body: `<h1>18 U.S.C. §2257 record-keeping statement</h1><div class="prose">
<p>All persons who appear in any visual depiction of actual or simulated sexually explicit conduct on this website were at least 18 years of age at the time the depiction was created.</p>
<p>${esc(cfg.creator)} is the producer of the original content on this website. Records required by 18 U.S.C. §2257 and 28 C.F.R. Part 75 are kept by the custodian of records:</p>
<p>${r.custodian && r.address ? `${esc(r.custodian)}<br>${esc(r.address)}` : '<strong>[Custodian of records name and address not yet provided.]</strong>'}</p>
<p>Videos embedded from third-party platforms are hosted by those platforms, which maintain their own compliance statements.</p></div>`,
  });

  pages.push({
    path: '/404.html',
    title: 'Page not found',
    description: 'Page not found.',
    noindex: true,
    body: `<h1>Page not found</h1><p><a href="/">Return to the home page</a>.</p>`,
  });
  return pages;
}

function feed(cfg, c) {
  const entries = [
    ...c.videos.map((v) => ({ p: `/videos/${v.slug}/`, t: v.title, s: v.description, d: v.published })),
    ...c.galleries.map((g) => ({ p: `/photography/${g.slug}/`, t: g.title, s: g.description, d: g.published })),
    ...c.journal.map((j) => ({ p: `/journal/${j.slug}/`, t: j.title, s: j.description, d: j.published })),
  ]
    .sort((a, b) => b.d.localeCompare(a.d))
    .slice(0, 30);
  const updated = (entries[0]?.d ?? '1970-01-01') + 'T00:00:00Z';
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${esc(cfg.name)}</title>
  <subtitle>${esc(cfg.tagline)}</subtitle>
  <id>${esc(cfg.baseUrl)}/</id>
  <link href="${esc(cfg.baseUrl)}/"/>
  <link rel="self" href="${esc(cfg.baseUrl)}/feed.xml"/>
  <updated>${updated}</updated>
  <author><name>${esc(cfg.creator)}</name></author>
${entries
  .map(
    (e) => `  <entry><title>${esc(e.t)}</title><id>${esc(cfg.baseUrl + e.p)}</id><link href="${esc(cfg.baseUrl + e.p)}"/><updated>${e.d}T00:00:00Z</updated><summary>${esc(e.s)}</summary></entry>`,
  )
  .join('\n')}
</feed>
`;
}

function sitemap(cfg, pages) {
  const urls = pages
    .filter((p) => !p.noindex)
    .map((p) => {
      const images = (p.images ?? [])
        .map((im) => `\n    <image:image><image:loc>${esc(cfg.baseUrl + im.src)}</image:loc></image:image>`)
        .join('');
      const v = p.video;
      const video = v
        ? `\n    <video:video><video:thumbnail_loc>${esc(cfg.baseUrl + v.thumbnail)}</video:thumbnail_loc><video:title>${esc(
            v.title,
          )}</video:title><video:description>${esc(v.description)}</video:description>${
            v.embedUrl ? `<video:player_loc>${esc(v.embedUrl)}</video:player_loc>` : ''
          }<video:publication_date>${v.published}T00:00:00+00:00</video:publication_date><video:family_friendly>no</video:family_friendly></video:video>`
        : '';
      return `  <url>\n    <loc>${esc(cfg.baseUrl + p.path)}</loc>${p.lastmod ? `\n    <lastmod>${p.lastmod}</lastmod>` : ''}${images}${video}\n  </url>`;
    });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${urls.join('\n')}
</urlset>
`;
}

// ---------- build ----------

export function build({ outDir = path.join(ROOT, 'dist'), overrides = {} } = {}) {
  const cfg = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8')), ...overrides };
  cfg.baseUrl = cfg.baseUrl.replace(/\/$/, '');

  // Sample placeholders exist only before launch.
  const keep = (x) => !(cfg.launched && x.sample);
  const byDate = (a, b) => String(b.published).localeCompare(String(a.published));
  const about = parseFrontMatter(fs.readFileSync(path.join(ROOT, 'content/about.md'), 'utf8'));
  const content = {
    collections: JSON.parse(fs.readFileSync(path.join(ROOT, 'content/collections.json'), 'utf8')).filter(keep),
    videos: readJsonDir(path.join(ROOT, 'content/videos')).filter(keep).sort(byDate),
    galleries: readJsonDir(path.join(ROOT, 'content/galleries')).filter(keep).sort(byDate),
    journal: readMarkdownDir(path.join(ROOT, 'content/journal')).filter(keep).sort(byDate),
    about: { ...about.data, body: about.body },
    share: (() => {
      const x = parseFrontMatter(fs.readFileSync(path.join(ROOT, 'content/share.md'), 'utf8'));
      return { ...x.data, body: x.body };
    })(),
    elsewhere: JSON.parse(fs.readFileSync(path.join(ROOT, 'content/elsewhere.json'), 'utf8'))
      .filter(keep)
      .sort((a, b) => String(b.found).localeCompare(String(a.found))),
    consent: (() => {
      const x = parseFrontMatter(fs.readFileSync(path.join(ROOT, 'content/consent.md'), 'utf8'));
      return { ...x.data, body: x.body };
    })(),
  };

  const { errors, warnings } = validate(cfg, content);
  if (errors.length) throw new Error('Content errors:\n  ' + errors.join('\n  '));

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, 'static'), outDir, { recursive: true });

  const pages = buildPages(cfg, content);
  for (const p of pages) {
    const file = p.path.endsWith('/') ? path.join(outDir, p.path, 'index.html') : path.join(outDir, p.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, layout(cfg, p));
  }
  fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemap(cfg, pages));
  fs.writeFileSync(path.join(outDir, 'feed.xml'), feed(cfg, content));
  fs.writeFileSync(path.join(outDir, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${cfg.baseUrl}/sitemap.xml\n`);
  // Response headers for hosts that read a _headers file (Cloudflare Pages, Netlify).
  fs.writeFileSync(
    path.join(outDir, '_headers'),
    `/*\n  Rating: RTA-5042-1996-1400-1577-RTA\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n${
      cfg.launched ? '' : '  X-Robots-Tag: noindex\n'
    }`,
  );
  return { pages: pages.map((p) => p.path), warnings, launched: !!cfg.launched, outDir };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const r = build();
    for (const w of r.warnings) console.warn('warning: ' + w);
    console.log(`Built ${r.pages.length} pages to ${path.relative(process.cwd(), r.outDir) || '.'} (${r.launched ? 'LAUNCHED — indexable' : 'pre-launch — noindex'})`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
