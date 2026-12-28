'use strict';

// Keep live test output focused on assertions; provider request logs can contain noisy diagnostics.
process.env.LOG_ENABLED = 'false';
process.env.LOG_LEVEL = 'silent';

const { test } = require('node:test');
const Provider = require('./provider');
const { catalogs, catalogNames } = require('../catalog');
const { loadProvider } = require('./index');
const { orderStreams } = require('../utils/stream-order');

const DEFAULT_XNXX_POSTER = 'https://thumb-cdn77.xnxx-cdn.com/default.jpg';

const LIVE_PROFILES = {
  pornhub: {
    sampleVideoUrl: 'https://www.pornhub.org/view_video.php?viewkey=6b19cf6a1960e',
    pageSkip: 36,
    genre: 'Anal',
    extraFeed: 'Hottest',
    requiredFormats: ['HLS', 'MP4'],
    minimumHeight: 1080,
    expectedOrigin: 'https://www.pornhub.org',
    requireNotWebReady: true,
  },
  tube8: {
    sampleVideoUrl: 'https://www.tube8.es/porn-video/318448501/',
    pageSkip: 36,
    sort: 'Newest',
    genre: 'Double Penetration',
    requiredFormats: ['HLS', 'MP4'],
    minimumHeight: 1080,
    expectedOrigin: 'https://www.tube8.es',
  },
  upornia: {
    sampleVideoUrl: 'https://www.upornia.com/videos/6292023/shameless-whore-mind-blowing-porn/',
    pageSkip: 36,
    sort: 'Newest',
    genre: 'HD',
    expectedOrigin: 'https://www.upornia.com',
    signedSameSiteMp4Only: true,
  },
  xvideos: { pageSkip: 48, posterRatio: 1, artwork: 'xvideos' },
  xnxx: { pageSkip: 48, posterRatio: 1, sourcePosterRatio: 0.9, artwork: 'xnxx' },
};

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

const SENSITIVE_QUERY_KEY =
  /(?:token|auth|secret|signature|^sig$|api[_-]?key|password|passwd|session|cookie|jwt|hmac|x-amz)/i;

function safeDiagnosticUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '(URL unavailable)';

  try {
    const url = new URL(value);
    url.username = '';
    url.password = '';

    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        url.searchParams.set(key, '[redacted]');
      }
    }

    url.hash = '';
    return url.href;
  } catch {
    return value.replace(/\s+/g, ' ').slice(0, 240);
  }
}

function compactDiagnosticText(value, maxLength = 180) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function safeDiagnosticText(value, maxLength = 180) {
  return compactDiagnosticText(value, maxLength)
    .replace(/https?:\/\/[^\s"'<>]+/g, url => safeDiagnosticUrl(url));
}

function summarizeHtmlResponseForDiagnostics(html) {
  // Keep per-request observation cheap: use bounded string scans, not a second DOM parse.
  const byteLength = Buffer.byteLength(html, 'utf8');
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? compactDiagnosticText(titleMatch[1], 100) : '';
  const cardCount = (html.match(/\bclass\s*=\s*(["'])[^"']*\bthumb-block\b[^"']*\1/gi) || []).length;
  const lowered = html.toLowerCase();
  const challenges = [
    ['cloudflare', /cloudflare|cf-chl|just a moment/i],
    ['captcha', /captcha|hcaptcha|recaptcha/i],
    ['access-denied', /access denied|request blocked|request rejected/i],
    ['bot-check', /verify you are human|unusual traffic|automated request/i],
  ].filter(([, pattern]) => pattern.test(lowered)).map(([name]) => name);
  const playerMarkers = [
    ['html5player', /html5player/i],
    ['jwplayer', /jwplayer/i],
    ['videojs', /videojs|video-js/i],
    ['video-element', /<video\b/i],
  ].filter(([, pattern]) => pattern.test(lowered)).map(([name]) => name);

  return [
    'HTML ' + byteLength + ' bytes',
    title ? 'title=' + JSON.stringify(title) : '',
    'thumb-blocks~=' + cardCount,
    playerMarkers.length ? 'player-markers=' + playerMarkers.join(',') : 'player-markers=none',
    challenges.length ? 'block-signals=' + challenges.join(',') : '',
  ].filter(Boolean).join('; ');
}

function summarizeResponseBody(event) {
  const data = event.data;
  if (data === undefined || data === null) {
    return event.outcome === 'response' ? 'body=empty' : 'response-body=unavailable';
  }
  if (typeof data === 'string' && !data.trim()) return 'body=empty';

  const contentType = String(event.contentType || '').toLowerCase();
  if (typeof data === 'string') {
    const looksHtml = contentType.includes('html') ||
      /<\s*(?:!doctype|html|head|body)\b/i.test(data);

    if (looksHtml) return summarizeHtmlResponseForDiagnostics(data);

    const looksJson = contentType.includes('json') || /^[\s]*[[{]/.test(data);
    if (looksJson && data.length <= 524288) {
      try {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) return 'JSON array length=' + parsed.length;
        if (parsed && typeof parsed === 'object') {
          const keys = Object.keys(parsed).slice(0, 16);
          const errorText = parsed.error || parsed.message || parsed.detail;
          return 'JSON object keys=' + (keys.join(',') || '(none)') +
            (errorText ? '; message=' + JSON.stringify(safeDiagnosticText(errorText, 160)) : '');
        }
      } catch {
        return 'text ' + Buffer.byteLength(data, 'utf8') + ' bytes; preview=' +
          JSON.stringify(safeDiagnosticText(data, 160));
      }
    }

    if (looksJson) return 'JSON/text payload ' + Buffer.byteLength(data, 'utf8') + ' bytes';
    return 'text ' + Buffer.byteLength(data, 'utf8') + ' bytes; preview=' +
      JSON.stringify(safeDiagnosticText(data, 160));
  }

  if (Array.isArray(data)) return 'JSON array length=' + data.length;
  if (typeof data === 'object') {
    const keys = Object.keys(data).slice(0, 16);
    const errorText = data.error || data.message || data.detail;
    return 'JSON object keys=' + (keys.join(',') || '(none)') +
      (errorText ? '; message=' + JSON.stringify(safeDiagnosticText(errorText, 160)) : '');
  }

  return 'body type=' + typeof data;
}

function formatRequestDiagnostic(event) {
  const method = String(event.method || 'GET').toUpperCase();
  const status = event.status
    ? 'HTTP ' + event.status + (event.statusText ? ' ' + event.statusText : '')
    : (event.outcome || 'request');
  const requestedUrl = safeDiagnosticUrl(event.url);
  const finalUrl = event.finalUrl && safeDiagnosticUrl(String(event.finalUrl));
  const parts = [method + ' ' + status + ' ' + requestedUrl];

  if (finalUrl && finalUrl !== requestedUrl) parts.push('redirected-to=' + finalUrl);
  if (event.code) parts.push('code=' + event.code);
  if (event.contentType) parts.push('content-type=' + event.contentType);
  if (event.reason) parts.push('reason=' + safeDiagnosticText(event.reason, 120));
  if (event.error) parts.push('error=' + safeDiagnosticText(event.error, 180));
  const body = summarizeResponseBody(event);
  if (body) parts.push(body);

  return parts.join(' | ');
}

function createRequestDiagnostics(provider) {
  let sequence = 0;
  const entries = [];

  provider.requestDiagnosticObserver = event => {
    entries.push({
      id: ++sequence,
      summary: formatRequestDiagnostic(event),
    });
    if (entries.length > 100) entries.shift();
  };

  return {
    mark: () => sequence,
    since: marker => entries
      .filter(entry => entry.id > marker)
      .slice(-8)
      .map(entry => entry.summary),
  };
}

function safeErrorMessage(error) {
  const rawMessage = String(error?.message || error || 'Unknown error').trim();
  if (/<(?:!doctype|html|body)\b/i.test(rawMessage) ||
      (rawMessage.length > 1200 && /<[^>]+>/.test(rawMessage))) {
    return 'HTML/markup-heavy error text suppressed; inspect the request/response summary below';
  }

  return safeDiagnosticText(rawMessage, 420);
}

async function runStep(providerName, operation, action, diagnostics) {
  const marker = diagnostics?.mark() ?? 0;

  try {
    return await action();
  } catch (error) {
    const lines = [
      providerName + ' / ' + operation + ' failed',
      'Cause: ' + (error?.name || 'Error') + ': ' + safeErrorMessage(error),
    ];

    if (error?.code) lines.push('Cause code: ' + error.code);
    if (error?.response?.status) lines.push('Cause HTTP status: ' + error.response.status);
    const frames = String(error?.stack || '').split('\n').slice(1, 4)
      .map(frame => compactDiagnosticText(frame, 200));
    if (frames.length) lines.push('Original stack: ' + frames.join(' | '));

    const requests = diagnostics?.since(marker) || [];
    if (requests.length) {
      lines.push('Recent request/response diagnostics (latest 8 for this operation):');
      for (const request of requests) lines.push('  - ' + request);
    } else {
      lines.push('No base HTTP request was observed during this step; it may have failed before I/O or used a provider-local cache.');
    }

    throw new Error(lines.join('\n'), { cause: error });
  }
}

function safeHttpUrl(value, label, requireHttps = false) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(label + ': URL is missing or malformed');
  }
  ensure(
    (parsed.protocol === 'https:' || (!requireHttps && parsed.protocol === 'http:')) &&
      !parsed.username && !parsed.password,
    label + ': URL must use ' + (requireHttps ? 'HTTPS' : 'HTTP(S)') + ' without credentials'
  );
  return parsed;
}

function validateMetaArray(provider, items, label, requireItems = true) {
  ensure(
    Array.isArray(items),
    label + ': expected a metas array; received ' +
      (items === null ? 'null' : typeof items)
  );
  if (requireItems) ensure(items.length > 0,
    label + ': expected at least 1 video but received 0; upstream may be unavailable, blocked, or its page structure may have changed');

  const seen = new Set();
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    ensure(item && typeof item === 'object', label + ': item ' + (index + 1) + ' is not an object');
    ensure(item.type === Provider.TYPE, label + ': item ' + (index + 1) + ' has an unexpected type');
    ensure(typeof item.id === 'string' && item.id.trim(), label + ': item ' + (index + 1) + ' has no video ID');
    ensure(typeof item.name === 'string' && item.name.trim(), label + ': item ' + (index + 1) + ' has no title');
    safeHttpUrl(item.id, label + ': item ' + (index + 1) + ' video ID');
    ensure(!seen.has(item.id), label + ': duplicate video ID at item ' + (index + 1));
    seen.add(item.id);
    ensure(provider.activate(item.id),
      label + ': item ' + (index + 1) + ' resolves outside its provider origin');
    if (item.poster) safeHttpUrl(item.poster, label + ': item ' + (index + 1) + ' poster', true);
  }
  return items;
}

function validateXvideosArtwork(item, label) {
  ensure(typeof item.poster === 'string' && item.poster, label + ': poster is missing');
  const url = safeHttpUrl(item.poster, label + ': poster', true);
  const hosts = new Set(['thumb-cdn77.xvideos-cdn.com', 'thumbs-gcore.xvideos-cdn.com']);
  ensure(hosts.has(url.hostname), label + ': poster host is not an approved XVideos thumbnail CDN');
  ensure(/\/xv_\d+_[tp]\.(?:avif|jpe?g)$/i.test(url.pathname),
    label + ': poster is not a declared XVideos frame image');
  ensure(item.posterShape === 'landscape', label + ': poster shape is not landscape');
  ensure(item.landscapePoster === item.poster, label + ': landscapePoster differs from poster');
  ensure(item.background === item.poster, label + ': background differs from poster');

  if (item._rawPosterUrl) {
    const fallback = safeHttpUrl(item._rawPosterUrl, label + ': JPEG retry', true);
    ensure(fallback.hostname === url.hostname, label + ': retry host differs from the primary poster');
    ensure(fallback.pathname.replace(/\.jpe?g$/i, '') === url.pathname.replace(/\.avif$/i, ''),
      label + ': JPEG retry does not identify the exact same frame');
    ensure(/^xv_\d+_[tp]\.jpe?g$/i.test(fallback.pathname.split('/').pop() || ''),
      label + ': JPEG retry is not a declared XVideos frame');
  }
}

function validateXnxxArtwork(item, label) {
  ensure(typeof item.poster === 'string' && item.poster, label + ': poster is missing');
  const url = safeHttpUrl(item.poster, label + ': poster', true);
  ensure(item.posterShape === 'landscape', label + ': poster shape is not landscape');
  ensure(item.landscapePoster === item.poster, label + ': landscapePoster differs from poster');
  ensure(item.background === item.poster, label + ': background differs from poster');

  if (item.poster !== DEFAULT_XNXX_POSTER) {
    const modernHosts = new Set(['thumb-cdn77.xnxx-cdn.com', 'thumbs-gcore.xnxx-cdn.com']);
    const legacyHosts = new Set(['cdn77-pic.xnxx-cdn.com', 'gcore-pic.xnxx-cdn.com']);
    if (modernHosts.has(url.hostname)) {
      ensure(/^\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/\d+\/(?:xn|xv)_\d+_[tp]\.(?:avif|jpe?g)$/i.test(url.pathname),
        label + ': modern poster path is not a declared XNXX frame');
    } else if (legacyHosts.has(url.hostname)) {
      ensure(/^\/videos\/thumbs169xnxx(?:ll|poster)?\/(?:[a-f0-9]{2}\/){3}([a-f0-9]{32})\/\1\.\d+\.jpe?g$/i.test(url.pathname),
        label + ': legacy poster path does not match the known picture-CDN form');
    } else {
      throw new Error(label + ': poster host is not an approved XNXX thumbnail CDN');
    }
  }

  if (item._rawPosterUrl) {
    const fallback = safeHttpUrl(item._rawPosterUrl, label + ': JPEG retry', true);
    ensure(fallback.hostname === url.hostname, label + ': retry host differs from the primary poster');
    ensure(fallback.pathname.replace(/\.jpe?g$/i, '') === url.pathname.replace(/\.avif$/i, ''),
      label + ': JPEG retry does not identify the exact same frame');
    ensure(/^(?:xn|xv)_\d+_[tp]\.jpe?g$/i.test(fallback.pathname.split('/').pop() || ''),
      label + ': JPEG retry is not a declared XNXX frame');
  }
}

function validateCatalogArtwork(providerName, items, profile) {
  let posterCount = 0;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item.poster) posterCount++;
    if (profile.artwork === 'xvideos') {
      validateXvideosArtwork(item, providerName + ' catalog item ' + (index + 1));
    } else if (profile.artwork === 'xnxx') {
      validateXnxxArtwork(item, providerName + ' catalog item ' + (index + 1));
    }
  }

  const ratio = profile.posterRatio === undefined ? 0.75 : profile.posterRatio;
  const minimum = Math.ceil(items.length * ratio);
  ensure(posterCount >= minimum,
    providerName + ' artwork coverage is ' + posterCount + '/' + items.length +
      '; expected at least ' + Math.round(ratio * 100) + '%');

  if (profile.sourcePosterRatio !== undefined) {
    const sourceBackedCount = items.filter(item =>
      item.poster && item.poster !== DEFAULT_XNXX_POSTER
    ).length;
    const sourceBackedMinimum = Math.ceil(items.length * profile.sourcePosterRatio);
    ensure(sourceBackedCount >= sourceBackedMinimum,
      providerName + ' source-backed artwork coverage is ' +
        sourceBackedCount + '/' + items.length +
        '; expected at least ' + Math.round(profile.sourcePosterRatio * 100) +
        '% non-default posters');
  }
}

function summarizeStreamCandidates(streams) {
  if (!Array.isArray(streams) || !streams.length) return 'no stream candidates';
  return streams.slice(0, 10).map((stream, index) => {
    const label = String(stream?.name || '(unnamed)');
    const height = Number(stream?.height) > 0 ? Number(stream.height) + 'p' : 'unknown height';
    const url = safeDiagnosticUrl(stream?.url);
    return (index + 1) + '. ' + label + ' [' + height + '] ' + url;
  }).join(' ; ');
}

function validateStreams(providerName, streams, profile, videoUrl) {
  ensure(Array.isArray(streams),
    providerName + ': expected a streams array; received ' +
      (streams === null ? 'null' : typeof streams));
  ensure(streams.length > 0,
    providerName + ': expected at least 1 playable stream but received 0; source extraction may have changed');

  const urls = new Set();
  for (let index = 0; index < streams.length; index++) {
    const stream = streams[index];
    ensure(stream && typeof stream === 'object', providerName + ': stream ' + (index + 1) + ' is invalid');
    ensure(stream.type === Provider.TYPE, providerName + ': stream ' + (index + 1) + ' has an unexpected type');
    ensure(typeof stream.name === 'string' && stream.name.trim(),
      providerName + ': stream ' + (index + 1) + ' has no display label');
    const url = safeHttpUrl(stream.url, providerName + ': stream ' + (index + 1) + ' URL');
    ensure(!urls.has(url.href), providerName + ': duplicate stream URL returned');
    urls.add(url.href);

    if (Number.isFinite(Number(stream.height)) && Number(stream.height) > 0 && stream.resolution) {
      const labelHeight = String(stream.resolution).match(/(\d{3,4})p/i);
      if (labelHeight) ensure(Number(labelHeight[1]) === Number(stream.height),
        providerName + ': stream dimensions conflict with its declared resolution');
    }

    if (profile.expectedOrigin) {
      const request = stream.behaviorHints && stream.behaviorHints.proxyHeaders &&
        stream.behaviorHints.proxyHeaders.request;
      ensure(request && request.Referer === videoUrl,
        providerName + ': stream ' + (index + 1) + ' Referer mismatch; expected=' +
          safeDiagnosticUrl(videoUrl) + '; actual=' + safeDiagnosticUrl(request?.Referer));
      ensure(request.Origin === profile.expectedOrigin,
        providerName + ': stream ' + (index + 1) + ' Origin mismatch; expected=' +
          profile.expectedOrigin + '; actual=' + String(request.Origin || '(missing)'));
    }
    if (profile.requireNotWebReady || profile.signedSameSiteMp4Only) {
      ensure(stream.behaviorHints && stream.behaviorHints.notWebReady === true,
        providerName + ': stream ' + (index + 1) + ' is missing notWebReady');
    }
    if (profile.signedSameSiteMp4Only) {
      ensure(url.hostname === 'www.upornia.com',
        providerName + ': stream ' + (index + 1) + ' is not hosted on the expected site');
      ensure(/\.mp4\/?$/i.test(url.pathname),
        providerName + ': stream ' + (index + 1) + ' is not an MP4 file');
      ensure(Boolean(url.search), providerName + ': signed MP4 query is missing');
    }
  }

  const ordered = orderStreams(streams);
  ensure(ordered.length === streams.length, providerName + ': stream ordering dropped candidates');
  for (let index = 0; index < streams.length; index++) {
    ensure(ordered[index].url === streams[index].url,
      providerName + ': streams are not ordered best-first at position ' + (index + 1));
  }

  const labelsAndUrls = streams.map(stream => stream.name + ' ' + stream.url).join(' ').toLowerCase();
  const missingFormats = (profile.requiredFormats || []).filter(format =>
    !labelsAndUrls.includes(format.toLowerCase())
  );
  ensure(missingFormats.length === 0,
    providerName + ': missing required format alternatives: ' + missingFormats.join(', ') +
      '; returned candidates: ' + summarizeStreamCandidates(streams));

  if (profile.minimumHeight) {
    const maxHeight = Math.max(...streams.map(stream => Number(stream.height) || 0));
    ensure(maxHeight >= profile.minimumHeight,
      providerName + ': expected a best stream of at least ' + profile.minimumHeight +
        'p but highest returned height was ' + (maxHeight || 'unknown') +
        '; returned candidates: ' + summarizeStreamCandidates(streams));
  }
}

for (const providerName of catalogNames) {
  test(providerName + ' live provider contract', {
    skip: process.env.LIVE_PROVIDER_TESTS !== 'true',
  }, async t => {
    const catalog = catalogs.find(item => String(item.id).split('.')[0] === providerName);
    ensure(Boolean(catalog), providerName + ': catalog registration is missing');
    const provider = loadProvider(catalog.id);
    const requestDiagnostics = createRequestDiagnostics(provider);
    const profile = LIVE_PROFILES[providerName] || {};
    const type = catalog.type || Provider.TYPE;
    const baseExtra = profile.sort ? {sort:profile.sort} : {};
    let catalogMetas = [];
    let sampleVideoUrl = profile.sampleVideoUrl || '';

    await t.test('newest catalog cards and artwork', async () => {
      catalogMetas = await runStep(providerName, 'newest catalog', async () => {
        const result = await provider.handleCatalog({type,id:catalog.id,extra:baseExtra});
        const metas = validateMetaArray(provider,result && result.metas,providerName + ' newest catalog');
        validateCatalogArtwork(providerName,metas,profile);
        if (!sampleVideoUrl) sampleVideoUrl = metas[0].id;
        return metas;
      }, requestDiagnostics);
    });

    await t.test('pagination advances without repeating the first item', async nested => {
      if (!catalogMetas.length) {
        nested.skip('First-page catalog was unavailable; see the preceding newest-catalog failure.');
        return;
      }

      const skip = profile.pageSkip || provider.limit;
      await runStep(providerName, 'pagination skip=' + skip, async () => {
        const result = await provider.handleCatalog({type,id:catalog.id,extra:Object.assign({},baseExtra,{skip})});
        const next = validateMetaArray(provider,result && result.metas,providerName + ' pagination');
        ensure(next[0].id !== catalogMetas[0].id,
          providerName + ': skip=' + skip + ' repeated the first catalog video; first=' +
          catalogMetas[0].id + '; next=' + next[0].id);
      }, requestDiagnostics);
    });

    await t.test('search and category routes return valid catalog results', async () => {
      await runStep(providerName,'search catalog',async () => {
        const result = await provider.handleCatalog({type,id:catalog.id,extra:{search:'amateur'}});
        validateMetaArray(provider,result && result.metas,providerName + ' search results');
      }, requestDiagnostics);

      const genreField = (catalog.extra || []).find(field =>
        field.name === 'genre' && Array.isArray(field.options) && field.options.length
      );
      const genre = profile.genre || (genreField && genreField.options[0]);
      ensure(Boolean(genre),providerName + ': no advertised category is available for live verification');

      await runStep(providerName,'category catalog',async () => {
        const result = await provider.handleCatalog({type,id:catalog.id,extra:{genre}});
        validateMetaArray(provider,result && result.metas,providerName + ' category results');
      }, requestDiagnostics);

      if (profile.extraFeed) {
        await runStep(providerName,profile.extraFeed + ' feed',async () => {
          const result = await provider.handleCatalog({type,id:catalog.id,extra:{genre:profile.extraFeed}});
          validateMetaArray(provider,result && result.metas,providerName + ' ' + profile.extraFeed + ' feed');
        }, requestDiagnostics);
      }
    });

    await t.test('detail metadata resolves for a selected catalog video', async nested => {
      if (!sampleVideoUrl) {
        nested.skip('No catalog video ID was available after the catalog check');
        return;
      }
      await runStep(providerName,'detail metadata',async () => {
        const response = await provider.handleMeta({type,id:sampleVideoUrl,extra:{}});
        const meta = response && response.meta;
        ensure(meta && typeof meta === 'object',providerName + ': metadata response is empty');
        ensure(meta.type === type,providerName + ': metadata type does not match the catalog');
        ensure(typeof meta.id === 'string' && meta.id,providerName + ': metadata ID is missing');
        ensure(typeof meta.name === 'string' && meta.name.trim(),providerName + ': metadata title is missing');
        if (meta.poster) safeHttpUrl(meta.poster,providerName + ': detail poster',true);
      }, requestDiagnostics);
    });

    await t.test('playable streams are safe, ordered and match provider capabilities', async nested => {
      if (!sampleVideoUrl) {
        nested.skip('No playable video ID was available after the catalog check');
        return;
      }
      await runStep(providerName,'stream extraction',async () => {
        const response = await provider.handleStream({type,id:sampleVideoUrl,extra:{}});
        validateStreams(providerName,response && response.streams,profile,sampleVideoUrl);
      }, requestDiagnostics);
    });
  });
}
