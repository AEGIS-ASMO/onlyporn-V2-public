
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadProvider } = require('./index');
const { catalogs } = require('../catalog');
const Provider = require('../provider/provider');

test(
  'Verify all providers (live integration)',
  { skip: process.env.LIVE_PROVIDER_TESTS !== 'true' },
  async (t) => {
    const testedProviders = new Set();

    for (const catalog of catalogs) {
      const provider = loadProvider(catalog.id);
      const providerName = provider.getName();

      // Test each provider only once, even if it has multiple catalogs.
      if (testedProviders.has(providerName)) continue;

      testedProviders.add(providerName);

      await t.test(providerName, async () => {
        const catalogArgs = {
          type: Provider.TYPE,
          id: catalog.id,
          extra: {},
        };

        // 1. Catalog
        const catalogResult =
          await provider.handleCatalog(catalogArgs);

        assert.ok(Array.isArray(catalogResult.metas));
        assert.ok(
          catalogResult.metas.length > 0,
          `${providerName}: catalog returned no videos`
        );

        const preview = catalogResult.metas[0];

        assert.equal(preview.type, Provider.TYPE);
        assert.ok(preview.id);
        assert.ok(preview.name);

        // 2. Metadata
        const metaResult = await provider.handleMeta({
          ...catalogArgs,
          id: preview.id,
        });

        const meta = metaResult.meta;

        assert.ok(meta);
        assert.equal(meta.type, Provider.TYPE);
        assert.ok(meta.id);
        assert.ok(meta.name);

        // 3. Streams
        const streamResult = await provider.handleStream({
          ...catalogArgs,
          id: preview.id,
        });

        assert.ok(Array.isArray(streamResult.streams));
        assert.ok(
          streamResult.streams.length > 0,
          `${providerName}: no playable streams returned`
        );

        for (const stream of streamResult.streams) {
          assert.equal(stream.type, Provider.TYPE);
          assert.ok(stream.name);

          const streamUrl = new URL(stream.url);

          assert.ok(
            ['http:', 'https:'].includes(streamUrl.protocol)
          );
        }

        // 4. Search
        const searchResult = await provider.handleCatalog({
          ...catalogArgs,
          extra: { search: 'wife' },
        });

        assert.ok(Array.isArray(searchResult.metas));

        // 5. Genre (only where configured)
        const genreField = (catalog.extra || []).find(
          item =>
            item.name === 'genre' &&
            Array.isArray(item.options) &&
            item.options.length > 0
        );

        if (genreField) {
          const genreResult = await provider.handleCatalog({
            ...catalogArgs,
            extra: {
              genre: genreField.options[0],
            },
          });

          assert.ok(Array.isArray(genreResult.metas));
        }

        // 6. Pagination
        const paginationResult = await provider.handleCatalog({
          ...catalogArgs,
          extra: { skip: 10 },
        });

        assert.ok(Array.isArray(paginationResult.metas));
      });
    }
  }
);
