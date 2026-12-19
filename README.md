# OnlyPorn V2

OnlyPorn V2 is an independently maintained Stremio addon with separate catalog, metadata and stream providers for supported video sites. It builds on the original [OnlyPorn addon by Mast3rCh1ef](https://github.com/Mast3rCh1ef/onlyporn), with a revised provider layer and shared request infrastructure.

## Providers

The addon currently includes these catalogs:

- Eporner
- XHamster
- XVideos
- XNXX
- TNAFlix
- RedTube
- YouPorn
- Tube8
- Upornia
- Pornhub

Each provider handles its own catalog routes, metadata and stream extraction. Available feeds, search options and categories depend on the source site.

## Stream handling

Providers retain the formats and quality options exposed by their source where they can be validated. Supported source types include HLS, DASH and direct MP4, depending on the provider.

The addon resolves stream URLs, preserves distinct quality alternatives and supplies source-site request headers where playback requires them. Resolution labels are based on available source or playlist information; the addon does not upscale media or invent higher resolutions.

Playback ultimately depends on the source website, its CDN and the capabilities of the Stremio client and device. A stream working on one client does not guarantee compatibility with every other client.

## Requirements

- Node.js 24.x (>=24.0.0 <25.0.0)
- npm

## Run locally

Install dependencies:

```bash
npm ci
```

Start the addon server:

```bash
npm start
```

For the Stremio launch flow:

```bash
npm run app
```

For the web launch flow:

```bash
npm run web
```

## Development checks

Run ESLint:

```bash
npm run lint
```

Run the unit tests:

```bash
npm run test:unit
```

Run the general live provider checks:

```bash
npm run test:integration
```

Additional opt-in live checks are available for selected providers:

```bash
npm run test:integration:tube8
npm run test:integration:upornia
npm run test:integration:pornhub
```

Live checks contact external websites and may be affected by temporary site, CDN or network failures. They are separate from the offline unit tests.

## Project structure

| Path | Purpose |
|---|---|
| addon.js | Stremio manifest and request handlers |
| catalog/ | Catalog definitions and provider registration |
| provider/ | Site-specific catalog, metadata and stream logic |
| provider/provider.js | Shared provider functionality and media handling |
| model/ | Stremio metadata and stream models |
| utils/cache.js | Bounded response cache |
| utils/network-security.js | DNS and redirect validation |
| server.js | Addon server entry point |

## Notes

Supported websites are independently operated and can change their pages, APIs, domains or delivery infrastructure without notice. Catalog availability and stream playback can therefore vary over time.

OnlyPorn V2 is an independent project. It is not affiliated with Stremio or with the external websites supported by its providers.

## Acknowledgment

The original OnlyPorn project provided the initial Stremio addon and provider foundation. OnlyPorn V2 is an independently maintained continuation with subsequent changes to provider implementations, stream handling, request management, caching and network validation.

Original repository: [Mast3rCh1ef/onlyporn](https://github.com/Mast3rCh1ef/onlyporn).