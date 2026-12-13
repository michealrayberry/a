# michealrayberryexposed.com

Static site generator for the official adult creator website (18+). It is
deliberately **separate** from the accountability project in the rest of this
repository: it shares no code, navigation, API or publishing path with the
server, AP portal or public record, and nothing on MichealRayBerry.com links
here. Publication on this site is manual and under the creator's control only.

```bash
npm run build    # writes dist/
npm test         # 4 tests
npm run serve    # build, then preview locally
```

No dependencies; Node 20+.

## Adding content

| What | Where | Notes |
|---|---|---|
| Video | `content/videos/<slug>.json` | One watch page each. `embedUrl` must be https on a host in `allowedEmbedHosts`. `duration` is ISO 8601 (`PT4M30S`). Write a description unique to this site. |
| Gallery | `content/galleries/<slug>.json` | Every image needs `alt`. Use descriptive filenames (the build warns on `IMG_1234.jpg`). Put files in `static/media/`. |
| Collection | `content/collections.json` | Videos and galleries join one via `"collection": "<slug>"`. |
| Journal | `content/journal/<slug>.md` | Front matter `title`, `description`, `published`; Markdown body. |
| About | `content/about.md` | Creator biography. |
| Profiles, 2257 custodian | `site.config.json` | Profiles with an empty `url` are not shown. |

The file name is the URL slug, so name files descriptively.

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
- `sitemap.xml` with image and video entries, and `robots.txt`.
- Page content stays in the HTML behind the age gate overlay, so crawlers can
  read it.
