'use strict';

function getLargestSrcsetUrl(...srcsets) {
  const candidates = [];

  for (const srcset of srcsets.flat()) {
    if (typeof srcset !== 'string' || !srcset.trim() || /^\s*data:/i.test(srcset)) {
      continue;
    }

    for (const entry of srcset.split(',')) {
      const parts = entry.trim().split(/\s+/).filter(Boolean);
      const url = parts[0];
      if (!url || /^data:/i.test(url)) continue;

      const descriptor = parts.slice(1).find(part => /^\d+(?:\.\d+)?[wx]$/i.test(part));
      const match = descriptor?.match(/^(\d+(?:\.\d+)?)(w|x)$/i);
      candidates.push({
        url,
        unit: match ? match[2].toLowerCase() : 'x',
        size: match ? Number(match[1]) : 1,
      });
    }
  }

  if (!candidates.length) return null;

  const widthCandidates = candidates.filter(candidate => candidate.unit === 'w');
  const comparable = widthCandidates.length ? widthCandidates : candidates;
  comparable.sort((a, b) => b.size - a.size);

  return comparable[0].url;
}

function getCssBackgroundUrl(style) {
  if (typeof style !== 'string' || !style.trim()) return null;

  const matches = style.matchAll(
    /(?:^|;)\s*background(?:-image)?\s*:[^;]*?url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*?))\s*\)/gi
  );

  for (const match of matches) {
    const value = (match[1] || match[2] || match[3] || '').trim();
    if (value && !/^data:/i.test(value)) return value;
  }

  return null;
}

function decodeImageConfigValue(value) {
  return String(value || '')
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/&amp;/gi, '&')
    .trim();
}

function getMainRollPoster(html) {
  const source = String(html || '');

  const assigned = source.match(
    /(?:page_params\.)?generalVideoConfig\.mainRoll\.poster\s*=\s*(["'])(.*?)\1/is
  );
  if (assigned?.[2]) return decodeImageConfigValue(assigned[2]);

  const marker = /(?:["']?mainRoll["']?)\s*:\s*\{/i.exec(source);
  if (!marker) return null;

  const openBrace = marker.index + marker[0].lastIndexOf('{');
  let depth = 0;
  let quote = null;
  let escaped = false;
  let closeBrace = -1;

  for (let index = openBrace; index < source.length; index += 1) {
    const character = source[index];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }

    if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '{') {
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) {
        closeBrace = index;
        break;
      }
    }
  }

  if (closeBrace < 0) return null;

  const objectSource = source.slice(openBrace + 1, closeBrace);
  const poster = objectSource.match(
    /(?:^|,)\s*(?:["']?poster["']?)\s*:\s*(["'])(.*?)\1/is
  );

  return poster?.[2] ? decodeImageConfigValue(poster[2]) : null;
}

module.exports = {
  getLargestSrcsetUrl,
  getCssBackgroundUrl,
  getMainRollPoster,
};
