# OnlyPorn V2

### A major independent rework of the original OnlyPorn Stremio addon

OnlyPorn V2 is an independently maintained continuation of the original [OnlyPorn addon by Mast3rCh1ef](https://github.com/Mast3rCh1ef/onlyporn).

I started V2 after the original repository had effectively been abandoned and was no longer receiving the maintenance needed to keep its website integrations working as those sites changed. The original addon provided a useful foundation, but outdated domains, inconsistent catalog loading, limited pagination and providers that no longer returned reliable results made an independently maintained continuation necessary.

The aim was not simply to patch the old code or add as many websites as possible. V2 is a substantial rework focused on maintaining working integrations, improving source extraction and playback compatibility, preserving genuine quality alternatives, reducing unnecessary network requests and making the codebase easier to maintain as upstream websites change. It remains an independent project, developed and maintained separately from the original repository.

**Current version:** `2.0.0`
**Runtime:** Node.js `>=24.0.0 <25.0.0`
**Platform:** Stremio Addon SDK

---

## 1. Project evolution: Original vs V2

The original implementation provided the foundation for the addon, including its provider abstraction, catalog handling, metadata extraction and Stremio integration.

V2 retains that overall purpose while substantially revisiting the underlying implementation.

| Component | Original implementation | OnlyPorn V2 |
|---|---|---|
| Version | 0.4.x | 2.0.0 |
| Provider architecture | Basic shared provider abstraction | Expanded provider infrastructure with safer request and response handling |
| HTTP requests | Basic Fetch-based provider requests | Axios-based shared HTTP client |
| Cookie management | No shared cookie-jar infrastructure | Cookie-aware requests using `tough-cookie` |
| Connection handling | Basic request handling | Reusable HTTP client and connection infrastructure |
| Request efficiency | Straightforward individual requests | Response caching and concurrent request deduplication |
| Caching | No comparable bounded shared cache | TTL/LRU caching with entry and memory limits |
| Network security | No dedicated DNS and redirect validation module | Dedicated network-security utilities |
| URL handling | Relatively simple URL construction | More defensive URL resolution and validation |
| Stream extraction | Basic provider-specific extraction | More detailed source discovery, validation and format handling |
| Quality presentation | Basic resolution extraction | Resolution-aware and format-aware stream labels |
| Error handling | Basic error handling and logging | More predictable handler fallbacks and structured logging |
| Automated testing | Basic Node.js test setup | Unit tests, provider tests, linting and optional live integration tests |
| Runtime | Older runtime assumptions | Explicit Node.js 24.x requirement |

The objective is to improve the entire pipeline, from catalog retrieval to the final stream URL returned to Stremio.

---

## 2. Provider evolution

The original repository's active provider loader included:

- SpankBang
- XHamster
- Eporner
- Porntrex
- MissAV

Although the original catalog definitions also contained some additional dormant catalog data, those were not part of the active provider loader.

V2 currently maintains ten active providers:

| Provider | Original status | V2 status |
|---|---|---|
| Eporner | Active | Active — expanded source extraction and fallback handling |
| XHamster | Active | Active — revised catalog feeds, filtering, pagination and request handling |
| XVideos | Not part of the original active provider loader | Active — retained and maintained |
| XNXX | Not part of the original active provider loader | Active — retained and maintained |
| TNAFlix | Not part of the original active provider loader | Active — integrated; user-confirmed working |
| RedTube | Not part of the original active provider loader | Active — integrated; playback headers addressed and user-confirmed working |
| YouPorn | Not part of the original active provider loader | Active — integrated; user-confirmed working |
| Tube8 | Not part of the original active provider loader | Active — integrated; Stremio playback confirmed on staging |
| Upornia | Not part of the original active provider loader | Active — live provider checks passed; Stremio playback confirmation pending |
| Pornhub | Not part of the original active provider loader | Active — live provider checks passed; Stremio playback confirmation pending |
| Porntrex | Active | Removed |
| MissAV | Active | Removed |
| SpankBang | Active | Removed |

The decision to reduce the number of active providers was intentional.

A larger provider list does not necessarily mean a better addon. A provider that frequently returns empty catalogs, broken metadata or unusable stream URLs adds maintenance overhead without providing meaningful functionality.

The current direction is to concentrate on integrations that can be maintained and tested more consistently.

---

## 3. Current provider improvements

### Eporner — expanded stream extraction

Eporner has received particularly substantial work.

Improvements include:

- Extraction of video identifiers and page metadata.
- Improved handling of the site's source information.
- Extraction of page-provided HLS sources.
- API-based source discovery.
- Support for collecting available HLS, DASH and direct MP4 alternatives.
- Preservation of multiple available resolutions and formats.
- Resolution-aware stream labels.
- Codec identification when reliable codec metadata is available.
- URL normalization and validation.
- Duplicate removal without discarding distinct formats.
- Fallback to page-provided HLS sources when API extraction fails.
- Better handling of malformed hashes and missing source information.

A particularly important improvement is the ability to combine page-provided HLS information with API-provided alternatives rather than relying entirely on one extraction method.

The goal is to expose the actual available sources and retain useful fallbacks instead of returning an incomplete or misleading quality list.

### XHamster — reliability and request handling

The XHamster provider has been revised to handle less predictable responses and network failures more defensively.

Improvements include:

- Bounded HTML and metadata caching.
- In-flight request deduplication.
- Retry handling for selected transient HTTP and network errors.
- Alternate hostname fallback.
- Validation of returned content before treating it as usable HTML or a media playlist.
- Improved catalog, genre and pagination handling.
- More controlled request timeouts.

These changes aim to reduce unnecessary repeated requests and improve resilience when the website or its CDN responds inconsistently.

### XVideos — provider integration and extraction improvements

XVideos is now an actively maintained provider in V2.

Improvements include:

- Revised video-page metadata extraction.
- HLS source extraction and handling.
- Handling of available high- and low-quality direct sources.
- More reliable URL resolution.
- Improved thumbnail URL normalization.
- Improved catalog parsing and duplicate prevention.
- Revised search and pagination logic.
- Bounded caching and in-flight request deduplication.

### TNAFlix — new provider integration

TNAFlix is the first provider added during the current expansion. Its initial integration follows the existing `Provider` base class and keeps catalog, metadata and stream handling isolated in `provider/tnaflix.js`.

The provider currently includes:

- Featured, most-recent (`/new`) and top-rated (`/toprated`) listings.
- A curated set of categories with the site's observed category and sorting URL patterns.
- Numeric page pagination and a search-form-aware URL resolver, with a legacy search-route fallback.
- Catalog previews built from canonical TNAFlix video-page URLs and available thumbnail/title markup.
- Metadata parsing from Open Graph tags, JSON-LD, page headings and visible tag links.
- Collection of publicly exposed HLS, DASH and MP4 URLs from video/source elements and inline page text.
- HLS variant expansion through the shared playlist parser, while retaining separate DASH and MP4 alternatives.
- Quality labels only when a resolution is actually present in source attributes, URLs or the HLS manifest.

**Validation status:** catalog routes, search handling, metadata and the available HLS/DASH/MP4 extraction paths have been implemented and tested. The user has confirmed that TNAFlix works in Stremio.

### XNXX — new active provider integration

XNXX is now part of the active provider lineup.

Improvements include:

- Dedicated video-page parsing.
- HLS source extraction.
- Handling of available high- and low-quality direct sources.
- Better thumbnail URL handling and quality selection.
- Improved metadata resolution.
- Search, genre and pagination support.
- Bounded caching and in-flight request deduplication.
- More defensive handling of missing or malformed page information.

### RedTube — new provider integration

RedTube was added with catalog, metadata and stream handling built on the shared provider layer.

The implementation includes:

- Catalog parsing, search and category pagination.
- Metadata extraction from the video page.
- HLS and MP4 source discovery from the site's player configuration.
- Preservation of available quality alternatives with best-first ordering.
- URL and CDN validation.
- Source-site playback headers for requests that require them.

A key playback correction was to attach the source site's User-Agent, video-page Referer and Origin through Stremio's request proxy headers, and mark the streams as not web-ready. The user confirmed that RedTube playback works in Stremio.

### YouPorn — new provider integration

YouPorn was added with dedicated catalog, metadata and stream handling.

The provider includes:

- Newest, search, genre and sort routes.
- Catalog parsing with duplicate prevention and pagination.
- Metadata extraction from the selected video page.
- HLS and MP4 endpoint discovery and validation.
- Preservation of available quality alternatives.
- Source-site playback headers and best-first stream ordering.

The user confirmed that YouPorn playback works in Stremio.

### Tube8 — new provider integration

Tube8 was added after live inspection confirmed public media-definition endpoints with multiple HLS and MP4 alternatives.

The provider includes:

- Localized domain handling for Tube8 video pages.
- Newest, recommended, top-rated, most-viewed, category and search catalogs.
- Catalog pagination and duplicate prevention.
- Metadata extraction and media-definition endpoint handling.
- HLS and MP4 quality alternatives, filtered to the expected media CDN.
- Source-page request headers for catalog, metadata and playback requests.

Live checks confirmed HLS variants at 1080p, 720p, 480p and 240p, with matching measured resolutions. The user installed the staging addon and confirmed Tube8 playback in Stremio.

### Upornia — new provider integration

Upornia uses the site's JSON endpoints rather than relying on its static HTML shell.

The provider includes:

- API-backed newest and search catalogs.
- Category metadata and catalog handling.
- Page-based pagination and duplicate prevention.
- Video metadata retrieval.
- The site's encoded media URL handling and direct MP4 stream extraction.
- Source-page playback headers and validation of returned media URLs.

The live integration test passed for newest catalog pages, search, category listings, metadata and stream extraction. Stremio playback confirmation has not yet been recorded.

### Pornhub — new provider integration

Pornhub was added with catalog, metadata and stream handling based on its current public listing and player endpoints.

The provider includes:

- A single catalog with the selected category and feed options.
- Newest, Hottest, Featured and Top Rated feeds, plus the retained route-based selections.
- Search, category handling and pagination based on the site's current result containers.
- Metadata and tag extraction.
- HLS and MP4 source discovery with CDN validation.
- Multiple quality alternatives, source-site playback headers and best-first ordering.

The live integration test passed for the catalog, pagination, search, category listings, metadata and eight stream alternatives across HLS and MP4. Stremio playback confirmation remains pending.

---

## 4. Provider removals and compatibility decisions

Website scraping depends heavily on the structure, availability and accessibility of upstream websites.

A provider that worked previously can become unreliable or unusable when its domain, page structure, API endpoints, CDN behavior or anti-bot protections change.

V2 has therefore removed integrations that could no longer be maintained to a satisfactory level.

### MissAV — removed following upstream compatibility problems

MissAV is one of the clearest examples of why legacy scraping integrations can become difficult to maintain.

The original integration targeted:

`missav.com`

The website subsequently underwent domain changes, including the transition reported from `missav.com` to `missav.ws`, with further alternative domains such as `missav.ai` also appearing.

These changes were accompanied by increasingly restrictive access protections.

During subsequent maintenance attempts, automated requests encountered more challenging Cloudflare anti-bot checks and browser-verification behavior. This made reliable automated access to catalog pages, metadata and underlying stream information increasingly difficult.

The problems were not limited to a simple hostname change.

Publicly documented user reports also show that the MissAV catalog was returning no results:

- July 2024: A user reported an empty MissAV catalog.
- January 2025: A user reported the domain migration and requested an update.
- January and February 2025: Further empty-catalog complaints appeared.
- March 2025: Another empty-catalog report was posted.

A community contributor even submitted a pull request to update the original `missav.js` integration for the new domain.

Unfortunately, changing the hostname alone was not enough to guarantee a reliable integration.

Rather than retaining a provider that could not consistently deliver usable results, MissAV was removed from the active V2 lineup.

References:
- [Original repository — update request](https://github.com/Mast3rCh1ef/onlyporn/issues/1)
- [Original repository — MissAV update pull request](https://github.com/Mast3rCh1ef/onlyporn/pull/2)
- [Stremio community addon listing — issue #341](https://github.com/Stremio-Community/stremio-addons-list/issues/341)
- [Stremio community addon listing — issue #784](https://github.com/stremio-community/stremio-addons-list/issues/784)

**This is a compatibility-driven removal, not a claim that the website is unavailable to ordinary visitors.**

### Porntrex — removed

Porntrex was removed after becoming persistently unreliable and no longer providing sufficiently dependable results.

Maintaining a provider that frequently fails to return usable catalog entries or playable streams adds complexity without delivering meaningful functionality.

### SpankBang — removed from the active lineup

SpankBang was part of the original active provider collection but was not retained in V2.

This was part of the broader provider consolidation, prioritizing integrations that could be maintained more reliably.

### Why fewer providers can be better

V2 prioritizes:

- Providers that return usable catalog results.
- Accurate metadata and stream extraction.
- Consistent URL resolution.
- Available playback-quality alternatives.
- Maintainable provider-specific logic.
- Predictable failure handling.

The intention is to add or restore providers when their integrations can be maintained reliably, rather than accumulating non-functional entries.

---

## 5. Core architectural and performance improvements

### Shared HTTP infrastructure

The shared provider layer has been substantially expanded.

The current implementation uses:

- Axios for HTTP requests.
- `axios-cookiejar-support` and `tough-cookie` for cookie-aware requests.
- A reusable HTTP client.
- Connection reuse through shared client infrastructure.
- Configurable timeouts.
- Redirect limits.
- Response-size limits.
- More consistent handling of request failures.

This provides a more controlled foundation for individual providers.

### Bounded caching

V2 introduces a reusable bounded cache implementation.

Unlike an unrestricted in-memory `Map`, the cache supports:

- Time-to-live expiration.
- Least-recently-used eviction.
- Maximum entry counts.
- Maximum memory usage.
- Expired-entry cleanup.
- Replacement and size accounting.

Provider responses can therefore be reused without allowing cached data to grow indefinitely.

### In-flight request deduplication

When multiple requests for the same resource arrive concurrently, the implementation can reuse an existing pending request rather than immediately issuing another identical network request.

This is especially useful when catalog, metadata and stream operations overlap.

### Network security and URL validation

A dedicated network-security module introduces additional safeguards.

These include:

- DNS resolution validation.
- Blocking non-public destination addresses.
- IPv4 and IPv6 address checks.
- Redirect destination validation.
- Rejection of unsupported redirect protocols.
- Rejection of redirects containing URL credentials.
- Protection against requests to local and internal destinations.

These measures are particularly important for an addon that retrieves URLs from external websites and follows redirects.

### Improved provider activation and URL handling

The shared provider class now uses more defensive provider identification, including catalog namespaces and hostname validation.

URL construction and request handling have also been improved to reduce malformed or incorrectly resolved requests.

---

## 6. Stream extraction and playback quality

Stream extraction is one of the central priorities of V2.

The goal is to identify the actual playable sources provided by each upstream website and expose the available alternatives to Stremio.

### Quality-aware source handling

Where source information is available, V2 aims to:

- Identify actual video resolution.
- Preserve distinct source formats.
- Retain available HLS variants.
- Support direct MP4 alternatives.
- Collect DASH alternatives where supported by the provider.
- Identify codecs when reliable metadata is available.
- Remove duplicate URLs without accidentally discarding distinct formats.
- Avoid advertising resolutions that the source does not actually provide.

### HLS, DASH and MP4

Different websites expose different delivery formats.

V2 handles these formats according to what each provider actually exposes, rather than assuming every video has the same source structure.

For example:

- HLS can expose multiple quality variants through a master playlist.
- DASH can expose alternative representations through a manifest.
- MP4 sources can provide direct, independently selectable files.

Where multiple formats are available, preserving those alternatives can improve compatibility across different Stremio clients and playback environments.

### Codec-aware presentation

Where reliable codec information is available, V2 can include it in stream labels.

This is useful because two streams with the same resolution can have substantially different playback compatibility depending on the codec and the capabilities of the playback device.

Codec labels should only be included when supported by actual source metadata.

### 4K playback compatibility — an important future direction

One of the planned areas of improvement is more comprehensive 4K playback support across compatible providers.

The original addon already advertised XHamster HD+ and 4K options, and V2 continues to prioritize the extraction and preservation of genuinely available high-resolution sources.

However, exposing a 2160p stream in Stremio is not the same as guaranteeing successful 4K playback.

There are several factors involved:

- Whether the source website actually provides a 2160p rendition.
- Whether the provider exposes that rendition through HLS, DASH or direct MP4.
- Whether the CDN delivers the playlist, manifest and media segments correctly.
- Whether the codec is supported by the playback device.
- Whether the Stremio client can handle the specific stream format.
- Whether required request headers and redirects are handled correctly.

The future objective is therefore not simply to display a `2160p` label.

It is to improve end-to-end 4K compatibility provider by provider, where the source website and its delivery infrastructure make it possible.

This includes investigating:

- Reliable 2160p rendition detection.
- HLS and DASH representation handling.
- H.264, H.265, AV1 and other source codec compatibility.
- Desktop, mobile, TV and web playback differences.
- Better selection and preservation of playable alternatives.
- Graceful fallback to lower resolutions when the highest-quality source is incompatible.

**4K support will remain source-dependent.** V2 does not manufacture higher-resolution video, upscale source files, increase the original bitrate or guarantee HDR where the source does not provide it.

The objective is to make the best genuinely available quality accessible and usable, not to artificially inflate quality labels.

---

## 7. Testing and code quality

Testing has also been expanded beyond the original basic test setup.

Current project commands include:

| Command | Purpose |
|---|---|
| `npm test` | Run the default automated test suite |
| `npm run test:unit` | Run utility and provider unit tests |
| `npm run test:integration` | Run the general live provider integration test |
| `npm run test:integration:tube8` | Run the Tube8 live integration test |
| `npm run test:integration:upornia` | Run the Upornia live integration test |
| `npm run test:integration:pornhub` | Run the Pornhub live integration test |
| `npm run lint` | Run ESLint |

The test coverage includes areas such as:

- Stream URL validation.
- HLS playlist handling.
- MP4 URL handling.
- Relative URL resolution.
- Unsupported protocol rejection.
- Cache expiration and LRU behavior.
- Cache memory limits.
- Provider-specific extraction logic.
- Multiple source formats.
- Duplicate stream prevention.
- Source fallback behavior.
- Eporner hash conversion and malformed hash rejection.
- DASH fallback when HLS extraction is unavailable.

Live integration tests are separated from the normal unit-test suite because they depend on the availability and behavior of external websites and CDNs. Provider-specific live checks are opt-in and should be run when validating a provider against its current site.

The release repositories contain the Stremio addon, its provider tests and these provider-specific live integration tests. Provider Lab reconnaissance scripts and their dedicated tests are maintained separately from the release addon code.

The optional live tests exercise catalog retrieval, metadata extraction, stream retrieval, search, genre handling and pagination.

This makes it easier to validate internal logic without requiring every upstream provider to be reachable during every local test run.

---

## 8. Dependencies and runtime modernization

V2 also revisits the dependency and runtime configuration.

Notable changes include:

- Updated Axios.
- Cookie-jar support.
- `tough-cookie` integration.
- Updated HTTP and parsing dependencies.
- Removal of the original Segment analytics dependency.
- Dedicated lint and testing scripts.
- Explicit Node.js 24.x runtime requirement.
- Dependency overrides for selected transitive packages.

The project continues to use the Stremio Addon SDK and the Node.js ecosystem.

---

## 9. Visual identity and installation artwork

The original addon used a simple purple background featuring the OnlyPorn logo.

V2 also introduces a visual branding change in the addon manifest.

The original generic background artwork has been replaced with a custom adult-themed photograph, giving the installation and addon-preview experience a more distinctive appearance.

This is a cosmetic change to the addon's manifest background artwork.

It does not change the video player, the source websites, stream extraction, catalog behavior or playback quality. As intended, the artwork is associated with the addon installation/preview presentation rather than being an in-video overlay.

The original addon identity and Stremio integration are otherwise retained.

---

## 10. Community feedback and lessons from the original addon

The original addon had features that users clearly appreciated.

A public community comment from April 2024 praised its quality filters, additional sources and search experience. The developer subsequently announced XHamster HD+ and 4K options.

However, later public discussions also reveal some maintenance problems.

The most recurring documented complaint concerned MissAV:

- Empty catalog reports.
- Requests to update the MissAV domain.
- Requests for the addon to be updated.
- A proposed community contribution to modify the MissAV provider.
- Continued reports that the catalog remained empty after the domain-change discussion.

The original repository also contains a historical request to include the Stremio manifest's `behaviorHints.adult` metadata. V2 retains this manifest declaration.

These reports should not be interpreted as proof that every original provider was broken or that every user experienced the same problems. They do, however, illustrate the maintenance challenges involved in keeping website-scraping integrations functional.

The main lesson is that a provider integration must be maintained beyond its initial implementation. Domain changes, access restrictions, CDN modifications and changes to source-page structures can all affect the actual user experience.

V2 is designed around that reality.

---

## 11. Known limitations

V2 is still dependent on third-party websites and their infrastructure.

Consequently:

- Provider availability can change without warning.
- Website redesigns can break page parsers.
- CDN and anti-bot policies can prevent automated retrieval.
- A stream that works in one Stremio client may not work in another.
- Some sources may take longer to initialize than others.
- Resolution and format availability depend on the upstream video.
- Some codecs and container formats may not be compatible with every device.
- Live provider tests can fail because of temporary website or CDN problems.

The addon is designed to handle these situations more defensively, but no scraper can guarantee permanent compatibility with independently operated websites.

---

## 12. Development philosophy and future direction

The ongoing development priorities are:

1. **Correct extraction first** — obtain valid stream URLs and preserve all genuinely usable source alternatives.
2. **Playback quality** — prioritize the highest-quality source that is actually available and playable.
3. **4K compatibility** — improve end-to-end 2160p playback where supported by the source website and client.
4. **Client compatibility** — consider Stremio desktop, mobile, TV and web playback behavior.
5. **Performance** — minimize unnecessary requests, use bounded caching and avoid redundant work.
6. **Reliability** — handle transient failures, changing endpoints and inconsistent upstream responses.
7. **Maintainability** — keep provider-specific logic isolated and testable.
8. **Responsible provider expansion** — add or restore integrations only when they can be maintained to a reasonable standard.

The goal is to continue improving the quality of the existing implementation before expanding the provider list indiscriminately.

---

## 13. Acknowledgment

This project is an independently maintained continuation and substantial rework of the original OnlyPorn addon.

Original repository: [Mast3rCh1ef/onlyporn](https://github.com/Mast3rCh1ef/onlyporn)

The original project provided the foundation for the Stremio addon architecture and initial provider integrations. V2 builds upon that foundation with extensive subsequent changes to provider implementations, stream extraction, request handling, caching, network security, testing and visual presentation.

OnlyPorn V2 is independently maintained and is not affiliated with Stremio or the external websites supported by its providers.

---

**OnlyPorn V2 — fewer unreliable integrations, more attention to extraction quality, playback compatibility and maintainable code.**