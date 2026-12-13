# michealrayberryexposed.com

Static site generator for the official adult creator website (18+). It is
deliberately **separate** from the accountability project in the rest of this
repository: it shares no code, navigation, API or publishing path with the
server, AP portal or public record, and nothing on MichealRayBerry.com links
here. Publication on this site is manual and under the creator's control only.

```bash
npm run build    # writes dist/
npm test         # 8 tests
npm run serve    # build, then preview locally
```

No dependencies; Node 20+.

## Purpose

This site exposes and humiliates its creator **at his own request**. Because a
site that "exposes" a named person looks like harassment to hosts, platforms
and search engines, the consent statement at `/consent/` is linked from every
page. Only the creator is depicted, and no private information about anyone
else (or contact details, addresses or workplaces) belongs here.

## Adding content

| What | Where | Notes |
|---|---|---|
| Video | `content/videos/<slug>.json` | One watch page each. `embedUrl` must be https on a host in `allowedEmbedHosts`. `duration` is ISO 8601 (`PT4M30S`). Write a description unique to this site. |
| Gallery | `content/galleries/<slug>.json` | **Previews only.** `previews` are non-explicit photos hosted here (files in `static/media/`); `fullSetUrl` links to the full explicit set on a platform and is required (https, host in `allowedLinkHosts`). Optional `fullSetCount`. Every preview needs `alt`; use descriptive filenames (the build warns on `IMG_1234.jpg`). |
| Collection | `content/collections.json` | Videos and galleries join one via `"collection": "<slug>"`. |
| Journal | `content/journal/<slug>.md` | Front matter `title`, `description`, `published`; Markdown body. |
| Seen elsewhere | `content/elsewhere.json` | Reposts and listings by other people: `title`, `site`, `url` (https), `found` (date), optional `postedBy` and `note`. |
| Repost request | `content/share.md` | The request to repost and the limits of the permission. Shown at `/share/`. |
| About | `content/about.md` | Creator biography, first person. |
| Consent statement | `content/consent.md` | States that the site is self-published exposure. Linked from every page; keep it accurate. |
| Profiles, 2257 custodian | `site.config.json` | Profiles with an empty `url` are not shown. |

The file name is the URL slug, so name files descriptively.

## No explicit media is hosted here

Explicit videos are embedded from the hosting platform and explicit photo sets
stay on the platforms; this site hosts only non-explicit previews, thumbnails
and text. That keeps age verification and hosting obligations with the
platforms as far as possible. The build cannot judge a photo, so keeping
previews and video thumbnails non-explicit is a manual rule.

## Launching

`site.config.json` has `"launched": false`. In that state every page carries
`noindex`, and the sample placeholders are shown. Setting it to `true`:

- removes every item marked `"sample": true`,
- removes `noindex` so search engines can index the site,
- warns if the §2257 custodian details or profile URLs are still empty.

Before setting it to `true`:

1. Replace the samples with real content and fill in `profiles` and `records2257`.
2. Choose a host that permits adult content. Deploy `dist/` as-is; `_headers`
   is read by Cloudflare Pages and Netlify.
3. Decide on age verification. The built-in gate is a self-declaration
   click-through. Several US states and the UK require real age verification
   for sites with substantial explicit content; that needs a third-party
   provider and is not implemented here.
4. Add the domain to Search Console as its own property and submit
   `/sitemap.xml`. Keep it separate from the MichealRayBerry.com property.

## What the build does for search

- Every page: `rating` adult meta tags (plus the RTA label as a response
  header), canonical URL, description, Open Graph tags.
- Video pages: `VideoObject` structured data; third-party players load only
  after the visitor confirms 18+.
- Gallery pages: `ImageGallery` / `ImageObject` structured data with alt text
  and credit.
- `sitemap.xml` with image and video entries, `robots.txt`, and an Atom feed
  at `/feed.xml`.
- A landing page per tag (indexable once a tag has two or more items) and a
  "Related" block on every video and gallery for internal linking.
- `Person` / `ProfilePage` structured data whose `sameAs` lists the official
  profiles, so search engines can tie the accounts to this site.
- Page content stays in the HTML behind the age gate overlay, so crawlers can
  read it.
