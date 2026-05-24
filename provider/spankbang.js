const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

// 🚀 ROBUST MEMORY CACHES
const hlsCache = new Map();
const catalogCache = new Map(); // 🌟 NEW: Stops rate limits when switching genres
const inFlightRequests = new Map(); // 🌟 NEW: Stops duplicate concurrent fetch spams

const HLS_TTL = 1000 * 60 * 10;     // 10 minutes
const CATALOG_TTL = 1000 * 60 * 5;  // 5 minutes (Keeps previous genres alive)

const pathMappings = {
  'trending': '/trending_videos/',
  'new': '/new_videos/',
  'popular': '/most_popular/',
  'upcoming': '/upcoming/',
};

class SpankbangProvider extends Provider {

  constructor() {
    super('https://spankbang.com', 'spankbang', 80);
  }

  static create() {
    return new SpankbangProvider();
  }

  getInitialUrl() {
    return this.baseUrl + pathMappings.trending;
  }

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/s/${encodeURIComponent(keyword)}/`;
  }

  async fetchHtml(url) {
    // 1. Check local catalog cache memory first
    const cachedItem = catalogCache.get(url);
    if (cachedItem && (Date.now() - cachedItem.time < CATALOG_TTL)) {
      logger.info({ url }, '⚡ Catalog cache hit! Serving instantly.');
      return cachedItem.html;
    }

    // 2. Deduplicate simultaneous active requests (Stremio background spam protection)
    if (inFlightRequests.has(url)) {
      logger.info({ url }, '⏳ Request in-flight. Merging streams.');
      return inFlightRequests.get(url);
    }

    const networkPromise = (async () => {
      logger.info({ url }, '🌐 Fetching live catalog path from destination');
      try {
        const response = await fetch(url, {
          headers: {
            'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'accept-language': 'en-US,en;q=0.9',
            'cache-control': 'no-cache',
            'pragma': 'no-cache',
            'upgrade-insecure-requests': '1',
            'referer': 'https://spankbang.com/',
            'origin': 'https://spankbang.com',
            'cookie': 'sb=1; age_verified=1; hasVisited=1;',
            'sec-fetch-site': 'same-origin',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-user': '?1',
            'sec-fetch-dest': 'document',
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
          }
        });

        if (!response.ok) {
          throw new Error(`HTTP Error status returned: ${response.status}`);
        }

        const html = await response.text();
        if (html.includes('cf-chl') || html.includes('Just a moment')) {
          logger.warn({ url }, '🚫 CLOUDFLARE BLOCK/CHALLENGE TRIGGERED');
        }

        // Save valid results to cache
        if (html && html.length > 2000) {
          catalogCache.set(url, { html, time: Date.now() });
          
          // Housekeeping: Prevent cache memory leaks
          if (catalogCache.size > 100) {
            const oldestKey = catalogCache.keys().next().value;
            catalogCache.delete(oldestKey);
          }
        }

        return html;
      } catch (error) {
        logger.error({ error, url }, 'Error fetching HTML stream source');
        return '';
      } finally {
        inFlightRequests.delete(url);
      }
    })();

    inFlightRequests.set(url, networkPromise);
    return networkPromise;
  }

  handleGenre({ extra }) {
    const { genre } = extra;
    if (!genre) return this.getInitialUrl();

    let keyword = '';
    let order = '';
    let is4k = false;

    if (genre.includes('(')) {
      const [base, inside] = genre.split('(');
      keyword = base.trim();
      const parts = inside.replace(')', '').split(' ');
      parts.forEach(p => {
        const val = p.toLowerCase();
        if (val === '4k') is4k = true;
        else order = val;
      });
    } else {
      keyword = genre.trim();
    }
    keyword = keyword.toLowerCase();

    let url;
    const isBaseCategory = pathMappings[keyword];

    if (isBaseCategory) {
      url = this.baseUrl + pathMappings[keyword];
      const u = new URL(url);
      if (keyword !== 'upcoming') {
        if (order && order !== 'trending' && order !== 'featured') {
          u.searchParams.set('o', order);
        }
      }
      if (is4k) u.searchParams.set('q', 'uhd');
      url = u.toString();
    } 
    else if (keyword === '4k') {
      url = this.baseUrl + pathMappings.trending;
      const u = new URL(url);
      u.searchParams.set('q', 'uhd');
      if (order && order !== 'trending') {
        u.searchParams.set('o', order);
      }
      url = u.toString();
    } 
    else {
      url = `${this.baseUrl}/s/${encodeURIComponent(keyword)}/`;
      const u = new URL(url);
      if (order && order !== 'trending') {
        u.searchParams.set('o', order);
      }
      if (is4k) u.searchParams.set('q', 'uhd');
      url = u.toString();
    }

    console.log({ finalUrl: url }, 'catalog URL');
    return url;
  }

  handlePagination(url, { extra: { skip } }) {
    const page = this.page(skip);
    if (!page) return url;

    const u = new URL(url);
    let base = u.origin + u.pathname.replace(/\/$/, '');
    let final = `${base}/${page}/`;
    if (u.search) final += u.search;

    return final;
  }

  getCatalogMetas(html, currentUrl) {    
    const metadataList = [];    
    const $ = load(html);    
    const items = $('a.thumb, a.video-item, .video-item a, a[href*="/video"]');    
    const seen = new Set();    
    
    items.each((index, element) => {    
      const $e = $(element);    
      let link = $e.attr('href');    
      if (!link) return;    
      
      if (index < 8 && currentUrl.includes('trending')) return;    
      if (seen.has(link)) return;    
      seen.add(link);    
    
      const img = $e.find('img');    
      let poster = img.attr('data-src') || img.attr('data-original') || img.attr('src') || img.attr('data-preview');    
    
      if (poster) {    
        poster = poster
          .replace('/small/', '/large/')    
          .replace('/medium/', '/large/')    
          .replace('/thumbs/', '/thumbs/large/');    
        if (/\/large\//.test(poster)) {
          poster = poster.replace('/large/', '/large_hd/');    
        }    
      }    
    
      const title = img.attr('alt') || $e.attr('title') || $e.find('.n').text() || $e.text().trim();    
      if (!title) return;    
    
      const videoPageUrl = this.baseUrl + link;    
      const is4kCategory = currentUrl.includes('q=uhd');    
    
      if (is4kCategory) {    
        const text = $e.text().toLowerCase();    
        const titleCheck = title.toLowerCase();    
        const looks4k = /4k|2160/.test(text) || /4k|2160/.test(titleCheck) || /uhd/.test(text);    
        if (!looks4k) return; 
      }    
    
      // 🌟 STREMIOD ID FIX: Keep metadata structures safe during back-navigation routes
      // Strip dynamic runtime mutations like execution indexing out of your unique ID key fields
      const cleanVideoId = link.replace(/\/$/, '').split('/').pop();
      const uniqueId = `spankbang::video::${cleanVideoId}`;    
    
      metadataList.push(
        new meta.MetaPreview(
          uniqueId,
          'movie',
          title,
          poster,
          {
            videoPageUrl,
            is4kCategory,
            posterShape: 'landscape'
          }
        )
      );    
    });    
    
    logger.debug({ count: metadataList.length }, 'catalog items parsed');    
    return metadataList;    
  }

  async getMetadata(args) {
    logger.debug({ args }, 'getMetadata');
    const { id, extra } = args;

    // Gracefully handle internal routing conversions 
    let targetLink = '';
    if (id.includes('::')) {
      const parts = id.split('::');
      // If our fixed ID template matches, map it back cleanly
      if (parts[1] === 'video') {
        targetLink = `/video/${parts[2]}`;
      } else {
        targetLink = parts[1];
      }
    } else {
      targetLink = id;
    }

    const cleanLink = targetLink.split('/').slice(0, 3).join('/');
    const videoPageUrl = this.baseUrl + cleanLink + '/';

    return this.fetchHtml(videoPageUrl)
      .then(html => this.parseVideoPage({ html, is4kCategory: extra?.is4kCategory }))
      .catch((error) => {
        logger.error({ error, args }, 'getMetadata error');
        throw error;
      });
  }

  async parseVideoPage({ html, is4kCategory }) {
    if (!html) return {};
    const $ = load(html);

    const url = $('meta[property="og:url"]').attr('content') || '';
    const title = $('meta[property="og:title"]').attr('content') || 'Video File';
    const poster = $('meta[property="og:image"]').attr('content') || '';
    const description = $('meta[property="og:description"]').attr('content') || title;

    const scripts = $('script')
      .toArray()
      .map(el => el.children?.[0]?.data || '')
      .join('\n');

    const regex = /stream_data\s*=\s*(\{[^;]+\})/;
    const match = scripts.match(regex);
    let streams = [];

    if (match) {
      try {
        let jsonString = match[1];
        jsonString = jsonString
          .replace(/([{,])\s*([a-zA-Z0-9_]+)\s*:/g, '$1"$2":') 
          .replace(/'/g, '"'); 

        const streamsData = JSON.parse(jsonString);
        streams = Object.entries(streamsData).map(([quality, url]) => ({
          name: quality,
          url,
          type: Provider.TYPE,
        }));
      } catch (e) {
        console.log('❌ stream_data parse failed', e);
      }
    }

    if (streams.length) {
      if (is4kCategory) {
        const has4k = streams.some(s => /2160|4k/i.test(s.name) || /2160|4k/i.test(s.url));
        if (!has4k) return {};
      }

      return new meta.MetaResponse(url, 'movie', title, {
        streams,
        poster,
        background: poster,
        description,
        posterShape: 'landscape'
      });
    }

    const m3u8Match = scripts.match(/https?:\/\/[^"' ]+\.m3u8[^"' ]*/);
    if (!m3u8Match) return {};

    const masterUrl = m3u8Match[0];
    if (hlsCache.has(masterUrl)) {
      const cached = hlsCache.get(masterUrl);
      if (Date.now() - cached.time < HLS_TTL) {
        return new meta.MetaResponse(url, 'movie', title, {
          streams: cached.streams,
          poster,
          background: poster,
          description,
          posterShape: 'landscape'
        });
      }
    }

    const has4k = masterUrl.includes(',4k,');
    let forced4kStream = null;
    let forced4kUrl;

    if (!has4k) {
      const idMatch = masterUrl.match(/\/(\d+)-/);
      if (idMatch) {
        const videoId = idMatch[1];
        const base = masterUrl.split('/hls/')[0] + '/hls/';
        const pathParts = masterUrl.split('/hls/')[1].split('/');
        const folderPath = pathParts.slice(0, 2).join('/');
        forced4kUrl = `${base}${folderPath}/${videoId}-4k.mp4/index-v1-a1.m3u8`;
      }
    }

    try {
      const headers = {
        referer: 'https://spankbang.com/',
        origin: 'https://spankbang.com',
        'cookie': 'sb=1; age_verified=1;',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
      };

      const [playlistRes, fourkRes] = await Promise.all([
        fetch(masterUrl, { headers }),
        forced4kUrl ? fetch(forced4kUrl, { method: 'HEAD', headers }).catch(() => null) : Promise.resolve(null),
      ]);

      if (fourkRes && fourkRes.ok) {
        forced4kStream = {
          name: '2160p 4K',
          url: forced4kUrl,
          type: Provider.TYPE,
          headers,
        };
      }

      const text = await playlistRes.text();
      const lines = text.split('\n');
      const variants = [];

      for (let i = 0; i < lines.length; i++) {
        if (variants.length >= 12) break;
        const line = lines[i];

        if (line.includes('#EXT-X-STREAM-INF')) {
          const height = parseInt(line.match(/RESOLUTION=\d+x(\d+)/)?.[1] || 0);
          const bitrate = parseInt(line.match(/BANDWIDTH=(\d+)/)?.[1] || 0);
          const nextLine = lines[i + 1];
          if (!nextLine) continue;

          const streamUrl = new URL(nextLine, masterUrl).toString();
          let realHeight = height;
          if ((bitrate > 12000000 && height === 1080) || /4k|2160/i.test(streamUrl)) {
            realHeight = 2160;
          }

          variants.push({
            name: `${realHeight}p`,
            url: streamUrl,
            type: Provider.TYPE,
            height: realHeight,
            bitrate,
          });
        }
      }

      variants.sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
      streams = variants.map(({ height, bitrate, ...rest }) => rest);

      if (forced4kStream) {
        streams.unshift(forced4kStream);
      }

      hlsCache.set(masterUrl, { streams, time: Date.now() });
    } catch (err) {
      console.log('❌ HLS parsing failed', err);
    }

    if (!streams.length) return {};

    if (is4kCategory) {
      const has4k = streams.some(s => /2160|4k/i.test(s.name) || /2160|4k/i.test(s.url));
      if (!has4k) return {};
    }

    return new meta.MetaResponse(url, 'movie', title, {
      streams,
      poster,
      background: poster,
      description,
      posterShape: 'landscape'
    });
  }
}

module.exports = SpankbangProvider.create;
