class MetaResponse {
  constructor(id, type, name, options = {}) {
    this.id = id;
    this.type = type;
    this.name = name;
    this.genres = options.genres || [];
    this.poster = options.poster;
    this.posterShape = options.posterShape || 'poster';
    this.landscapePoster = options.landscapePoster ||
      (this.posterShape === 'landscape' ? options.poster : undefined);
    this.background = options.background || this.landscapePoster || options.poster;
    this.logo = options.logo;
    this.description = options.description;
    this.links = options.links || [];
    this.videoPageUrl = options.videoPageUrl;
    this.extra = options.extra || {};
    // Preserve the optional fallback artwork field used by Nuvio clients.
    this._rawPosterUrl = options.rawPosterUrl;
  }
}

class MetaLink {
  constructor(name, category, url) {
    this.name = name;
    this.category = category;
    this.url = url;
  }
}

class MetaPreview {
  constructor(id, type, name, poster, options = {}) {
    this.id = id;
    this.type = type;
    this.name = name;
    this.poster = poster;
    this.posterShape = options.posterShape || 'poster';
    this.landscapePoster = options.landscapePoster ||
      (this.posterShape === 'landscape' ? poster : undefined);
    this.background = options.background || this.landscapePoster;
    if (options.genres) {
      this.genres = options.genres;
    }
    if (options.links) {
      this.links = options.links;
    }
    this.description = options.description;
    this.videoPageUrl = options.videoPageUrl;
    this.picId = options.picId;
    // Nuvio recognizes this extension and retries it if the primary artwork fails.
    this._rawPosterUrl = options.rawPosterUrl;
  }
}


class MetaConverter {
  static metaResponseToPreview(metaResponse) {
    const {
      id,
      type,
      name,
      poster,
      background,
      landscapePoster,
      genres,
      links,
      description,
      _rawPosterUrl: rawPosterUrl,
    } = metaResponse;

    const posterShape = metaResponse.posterShape || 'poster';

    return new MetaPreview(id, type, name, poster, {
      posterShape,
      background,
      landscapePoster,
      genres,
      links,
      description,
      rawPosterUrl,
    });
  }

  static metaPreviewToResponse(metaPreview) {
    const {
      id,
      type,
      name,
      poster,
      posterShape,
      background,
      landscapePoster,
      genres,
      links,
      description,
      videoPageUrl,
      picId,
      _rawPosterUrl: rawPosterUrl,
    } = metaPreview;

    return new MetaResponse(id, type, name, {
      poster,
      posterShape,
      background,
      landscapePoster,
      genres,
      links,
      description,
      videoPageUrl,
      picId,
      rawPosterUrl,
    });
  }
}

module.exports = { MetaLink, MetaPreview, MetaResponse, MetaConverter };