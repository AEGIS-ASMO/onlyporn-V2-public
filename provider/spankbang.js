const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

// 🚀 ROBUST HLS STREAM DETAILS CACHE
const hlsCache = new Map();
const CACHE_TTL = 1000 * 60 * 10; // 10 minutes

const pathMappings = {
  'trending': '/trending_videos/',
  'new': '/new_videos/',
  'popular': '/most_popular/',
  'upcoming': '/upcoming/',
};

class SpankbangProvider extends Provider {

  constructor() {
    // 🌟 FIX: Updated default destination port context to 443 for stateful TLS handshakes
    super('https://spankbang.com', 'spankbang', 443);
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

  // 💡 REMOVED: Custom fetchHtml block has been removed entirely. 
  // It now safely utilizes the parent class's 'fetchHtml' which has tough-cookie 
  // jar support, concurrent request deduplication, and memory cache systems built-in.

  handleGenre({ extra }) {
    const { genre } = extra;

    if (!genre) return this.getInitialUrl();

    let keyword = '';
    let order = '';
    let is4k = false;

    // ✅ Extract parts safely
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

    // =========================
    // ✅ CASE 1: BASE CATEGORY
    // =========================
    if (isBaseCategory) {
      url = this.baseUrl + pathMappings[keyword];

      const u = new URL(url);

      if (keyword !== 'upcoming') {
        if (order && order !== 'trending' && order !== 'featured') {
          u.searchParams.set('o', order);
        }
      }

      if (is4k) {
        u.searchParams.set('q', 'uhd');
      }

      url = u.toString();
    }

    // =========================
    // ✅ CASE 2: PURE 4K (no keyword)
    // =========================
    else if (keyword === '4k') {
      url = this.baseUrl + pathMappings.trending;

      const u = new URL(url);
      u.searchParams.set('q', 'uhd');

      if (order && order !== 'trending') {
        u.searchParams.set('o', order);
      }

      url = u.toString();
    }

    // =========================
    // ✅ CASE 3: SEARCH KEYWORD
    // =========================
    else {
      url = `${this.baseUrl}/s/${encodeURIComponent(keyword)}/`;

      const u = new URL(url);

      if (order && order !== 'trending') {
        u.searchParams.set('o', order);
      }

      if (is4k) {
        u.searchParams.set('q', 'uhd');
      }

      url = u.toString();
    }

    console.log({ finalUrl: url }, 'catalog URL');
    return url;
  }

  handlePagination(url, { extra: { skip } }) {
    const page = this.page(skip);
    if (!page) return url;

    const u = new URL(url);

    // SpankBang uses /{page}/ AFTER path, BEFORE query
    let base = u.origin + u.pathname.replace(/\/$/, '');
    let final = `${base}/${page}/`;

    if (u.search) {
      final += u.search;
    }

    return final;
  }

  getCatalogMetas(html, currentUrl) {    
    const metadataList = [];    
    const $ = load(html);    
    
    const items = $('a.thumb, a.video-item, .video-item a, a[href*="/video"]');    
    
    const seen = new Set();    
    
    items.each((index, element) => {    
      const $e = $(element);    
        
      const link = $e.attr('href');    
        
      if (!link) return;    
        
      // 🔥 1. Skip pinned/top repeated videos    
      if (index < 8 && currentUrl && currentUrl.includes('trending')) return;    
        
      // 🔥 2. Local dedupe (same page)    
      if (seen.has(link)) return;    
      seen.add(link);    
        
      const img = $e.find('img');    
        
      let poster =    
        img.attr('data-src') ||    
        img.attr('data-original') ||    
        img.attr('src') ||    
        img.attr('data-preview');    
        
      if (poster) {    
        poster = poster    
          .replace('/small/', '/large/')    
          .replace('/medium/', '/large/')    
          .replace('/thumbs/', '/thumbs/large/');    
        
        if (/\/large\//.test(poster)) {    
          poster = poster.replace('/large/', '/large_hd/');    
        }    
      }    
        
      const title =    
        img.attr('alt') ||    
        $e.attr('title') ||    
        $e.find('.n').text() ||    
        $e.text().trim();    
        
      if (!link || !title) return;    
        
      const videoPageUrl = this.baseUrl + link;    
        
      const is4kCategory = currentUrl ? currentUrl.includes('q=uhd') : false;    
        
      // 🚫 Skip pinned fake entries EARLY for 4K pages    
      if (is4kCategory) {    
        const text = $e.text().toLowerCase();    
        const titleCheck = (title || '').toLowerCase();    
          
        const looks4k =    
          /4k|2160/.test(text) ||    
          /4k|2160/.test(titleCheck) ||    
          /uhd/.test(text);    
          
        if (!looks4k) {    
          return; // ❌ skip immediately    
        }    
      }    
        
      // 🔥 STREMIO FIXED UNIQUE STATIC IDs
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

    let targetLink = '';
    if (id.includes('::')) {
      const parts = id.split('::');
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
      .then(html => this.parseVideoPage({ id: videoPageUrl, html, is4kCategory: extra?.is4kCategory }))
      .catch((error) => {
        logger.error({ error: error.message, args }, 'getMetadata error');
        throw error;
      });
  }

  async parseVideoPage({ html, is4kCategory }) {
    if (!html) return {};
    const $ = load(html);

    const url = $('meta[property="og:url"]').attr('content');
    const title = $('meta[property="og:title"]').attr('content');
    const poster = $('meta[property="og:image"]').attr('content');

    const description =
      $('meta[property="og:description"]').attr('content') || title;

    const scripts = $('script')
      .toArray()
      .map(el => el.children?.[0]?.data || '')
      .join('\n');

    const regex = /stream_data\s*=\s*(\{[^;]+\})/;
    const match = scripts.match(regex);

    let streams = [];

    if (match) {
      try {
        console.log('⚡ Using stream_data');

        let jsonString = match[1];
        jsonString = jsonString
          .replace(/([{,])\s*([a-zA-Z0-9_]+)\s*:/g, '$1"$2":') // quote keys
          .replace(/'/g, '"'); // single → double quotes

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
      console.log('✅ stream_data success');

      // ✅ STRICT 4K FILTER (ADD HERE ALSO)
      if (is4kCategory) {
        const has4k = streams.some(s =>
          /2160|4k/i.test(s.name) || /2160|4k/i.test(s.url)
        );

        if (!has4k) {
          console.log('🚫 Skipping non-4K video (stream_data)');
          return {};
        }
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

    if (!m3u8Match) {
      console.log('❌ No m3u8 found');
      return {};
    }

    const masterUrl = m3u8Match[0];

    if (hlsCache.has(masterUrl)) {
      const cached = hlsCache.get(masterUrl);

      if (Date.now() - cached.time < CACHE_TTL) {
        console.log('⚡ CACHE HIT');
        return new meta.MetaResponse(url, 'movie', title, {
          streams: cached.streams,
          poster,
          background: poster,
          description,
          posterShape: 'landscape'
        });
      }
    }

    console.log('🌐 HLS parsing started');

    try {
      // 🌟 FIX: Route playlist requests through inherited cookie-supported parent provider client
      const playlistHtml = await this.fetchHtml(masterUrl);
      if (!playlistHtml) {
        console.log('❌ Failed to fetch playlist manifest source content');
        return {};
      }

      console.log('📡 Playlist fetched via parent client pipeline');

      const lines = playlistHtml.split('\n');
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

      hlsCache.set(masterUrl, {
        streams,
        time: Date.now(),
      });

      console.log('✅ STREAMS READY');

    } catch (err) {
      console.log('❌ HLS parsing failed', err.message);
    }

    if (!streams.length) {
      console.log('❌ No streams found after parsing');
      return {};
    }

    // ✅ STRICT 4K FILTER
    if (is4kCategory) {
      const has4k = streams.some(s =>
        /2160|4k/i.test(s.name) || /2160|4k/i.test(s.url)
      );

      if (!has4k) {
        console.log('🚫 Skipping non-4K video');
        return {}; // ❌ REMOVE from catalog
      }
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
