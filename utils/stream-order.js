'use strict';

const QUALITY_HEIGHTS =
  '4320|2160|1440|1080|960|720|576|540|480|360|240|144';

const FORMAT_PRIORITY = {
  hls: 0,
  dash: 1,
  mp4: 2,
  webm: 3,
  other: 4,
};

function parseHeight(value) {
  if (value == null) return 0;

  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }

  const text = String(value).trim();
  if (!text) return 0;

  const dimensions = text.match(/\b\d{3,4}\s*[x×]\s*(\d{3,4})\b/i);
  if (dimensions) return Number(dimensions[1]) || 0;

  const match = text.match(
    new RegExp('(?:^|[^0-9])(' + QUALITY_HEIGHTS + ')p(?:$|[^a-z0-9])', 'i')
  );
  if (match) return Number(match[1]) || 0;

  if (/\b8k\b/i.test(text)) return 4320;
  if (/\b4k\b/i.test(text)) return 2160;

  return 0;
}

function getStreamHeight(stream) {
  const declared = parseHeight(stream?.height);
  if (declared) return declared;

  for (const value of [stream?.resolution, stream?.quality, stream?.name]) {
    const height = parseHeight(value);
    if (height) return height;
  }

  // Parse only the URL path, which may contain an explicit p-suffixed
  // quality token or declared pixel dimensions such as 1920x1080.
  try {
    return parseHeight(new URL(String(stream?.url || '')).pathname);
  } catch {
    return 0;
  }
}

function getStreamFormat(stream) {
  const declared = String(stream?.format || '').toLowerCase();
  const name = String(stream?.name || '').toLowerCase();
  const text = declared + ' ' + name;

  if (/\bhls\b/.test(text)) return 'hls';
  if (/\bdash\b/.test(text)) return 'dash';
  if (/\bmp4\b/.test(text)) return 'mp4';
  if (/\bwebm\b/.test(text)) return 'webm';

  try {
    const pathname = new URL(stream?.url).pathname.toLowerCase().replace(/\/+$/, '');
    if (pathname.endsWith('.m3u8')) return 'hls';
    if (pathname.endsWith('.mpd')) return 'dash';
    if (pathname.endsWith('.mp4') || pathname.endsWith('.m4v')) return 'mp4';
    if (pathname.endsWith('.webm')) return 'webm';
  } catch {
    // Invalid URLs are handled by the provider-specific stream transformer.
  }

  return 'other';
}

function getStreamBandwidth(stream) {
  const average = Number(stream?.averageBandwidth);
  if (Number.isFinite(average) && average > 0) return average;

  const bandwidth = Number(stream?.bandwidth);
  return Number.isFinite(bandwidth) && bandwidth > 0 ? bandwidth : 0;
}

function orderStreams(streams) {
  if (!Array.isArray(streams)) return [];

  return streams
    .map((stream, index) => ({
      stream,
      index,
      height: getStreamHeight(stream),
      format: getStreamFormat(stream),
      bandwidth: getStreamBandwidth(stream),
    }))
    .sort((a, b) => {
      const resolutionOrder = b.height - a.height;
      if (resolutionOrder) return resolutionOrder;

      // Compare measured bitrates before format only when both are known.
      // Unknown bandwidth is not treated as zero-quality or as proof of
      // superiority; format remains the deterministic fallback.
      if (a.bandwidth && b.bandwidth && a.bandwidth !== b.bandwidth) {
        return b.bandwidth - a.bandwidth;
      }

      return (
        FORMAT_PRIORITY[a.format] - FORMAT_PRIORITY[b.format] ||
        b.bandwidth - a.bandwidth ||
        a.index - b.index
      );
    })
    .map(item => item.stream);
}

module.exports = {
  getStreamFormat,
  getStreamHeight,
  orderStreams,
};
