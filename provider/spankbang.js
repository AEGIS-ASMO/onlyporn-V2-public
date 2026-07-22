const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

// ❌ REMOVED: const { gotScraping } = require('got-scraping');

// 🚀 SIMPLE MEMORY CACHE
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
    logger.info({ url }, 'fetching url');

    try {
      // 🚀 DYNAMIC IMPORT: Works in CommonJS to load ESM packages
      const { gotScraping } = await import('got-scraping');

      const response = await gotScraping({
        url,
        headerGeneratorOptions: {
          browsers: ['chrome'],
          operatingSystems: ['windows', 'macos'],
        },
        headers: {
          'referer': 'https://spankbang.com/',
          'cookie': 'sb=1; age_verified=1; hasVisited=1;'
        }
      });

      const html = response.body;
      
      if (html.includes('cf-chl') || html.includes('Just a moment')) {
        console.log('🚫 CLOUDFLARE BLOCK (IP might be flagged)');
      }

      return html;
    } catch (error) {
      logger.error({ err: error.message }, 'fetchHtml error');
      return '';
    }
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

      if (is4k) {
        u.searchParams.set('q', 'uhd');
      }

      url = u.toString();
    } else if (keyword === '4k') {
      url = this.baseUrl + pathMappings.trending;
      const u = new URL(url);
      u.searchParams.set('q', 'uhd');

      if (order && order !== 'trending') {
        u.searchParams.set('o', order);
      }

      url = u.toString();
    } else {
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

      if (index < 8 && currentUrl.includes('trending')) return;    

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
      const is4kCategory = currentUrl.includes('q=uhd');    

      if (is4kCategory) {    
        const text = $e.text().toLowerCase();    
        const titleCheck = (title || '').toLowerCase();    

        const looks4k =    
          /4k|2160/.test(text) ||    
          /4k|2160/.test(titleCheck) ||    
          /uhd/.test(text);    

        if (!looks4k) return;    
      }    

      const uniqueId = `${currentUrl}::${link}::${is4kCategory ? '4k' : 'std'}::${index}`;    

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

    const { id } = args;
    const parts = id.split('::');
    const link = parts[1]; 
    const is4kCategory = parts[2] === '4k'; 

    const videoPageUrl = link.startsWith('http') ? link : `${this.baseUrl}${link}`;

    return this.fetchHtml(videoPageUrl)
      .then(html => this.parseVideoPage({ id: videoPageUrl, html, is4kCategory }))
      .catch((error) => {
        logger.error({ error, args }, 'getMetadata error');
        throw error;
      });
  }

  async parseVideoPage({ html, is4kCategory }) {
    const $ = load(html);

    const url = $('meta[property="og:url"]').attr('content');
    const title = $('meta[property="og:title"]').attr('content');
    const poster = $('meta[property="og:image"]').attr('content');
    const description = $('meta[property="og:description"]').attr('content') || title;

    const scripts = $('script')
      .toArray()
      .map(el => el.children?.[0]?.data || '')
      .join('\n');

    let streams = [];

    const regex = /stream_data\s*=\s*(\{[\s\S]*?\});/;
    const match = scripts.match(regex);

    if (match) {
      try {
        console.log('⚡ Using stream_data');
        const rawData = match[1];
        
        const urlMatches = [...rawData.matchAll(/['"]?(\d+p|4k|720p|1080p)['"]?\s*:\s*['"](https?:[^'"]+)['"]/ig)];

        streams = urlMatches.map(([, quality, streamUrl]) => ({
          name: quality,
          url: streamUrl.replace(/\\/g, ''),
          type: Provider.TYPE,
        }));
      } catch (e) {
        console.log('❌ stream_data parse failed', e);
      }
    }

    if (streams.length) {
      console.log('✅ stream_data success');

      if (is4kCategory) {
        const has4k = streams.some(s => /2160|4k/i.test(s.name) || /2160|4k/i.test(s.url));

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

    const masterUrl = m3u8Match[0].replace(/\\/g, '');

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
        'cookie': 'sb=1; age_verified=1;', 
      };

      // 🚀 DYNAMIC IMPORT: Works in CommonJS
      const { gotScraping } = await import('got-scraping');

      const [playlistRes, fourkRes] = await Promise.all([
        gotScraping({ url: masterUrl, headers }),
        forced4kUrl
          ? gotScraping({ url: forced4kUrl, method: 'HEAD', headers, throwHttpErrors: false }).catch(() => null)
          : Promise.resolve(null),
      ]);

      console.log('📡 Playlist fetched');

      if (fourkRes && fourkRes.statusCode === 200) {
        console.log('🔥 4K FOUND');
        forced4kStream = {
          name: '2160p 4K',
          url: forced4kUrl,
          type: Provider.TYPE,
          headers,
        };
      }

      const text = playlistRes.body;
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

    if (is4kCategory) {
      const has4k = streams.some(s => /2160|4k/i.test(s.name) || /2160|4k/i.test(s.url));

      if (!has4k) {
        console.log('🚫 Skipping non-4K video');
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
}

module.exports = SpankbangProvider.create;