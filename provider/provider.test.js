
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadProvider } = require('./index');
const { catalogs, catalogNames } = require('../catalog');
const Provider = require('../provider/provider');

test(
  'Verify all registered providers are assigned to a live integration suite',
  { skip: process.env.LIVE_PROVIDER_TESTS !== 'true' },
  async (t) => {
    const testedProviders = new Set();
    const providersWithDedicatedLiveTests = new Set([
      'tube8',
      'upornia',
      'pornhub',
    ]);

    for (const catalog of catalogs) {
      const provider = loadProvider(catalog.id);
      const providerName = provider.getName();

      // Test each provider only once, even if it has multiple catalogs.
      const providerKey = providerName.toLowerCase();
      if (testedProviders.has(providerKey)) continue;

      testedProviders.add(providerKey);

      // These providers have deeper live suites in *.live.test.js.
      if (providersWithDedicatedLiveTests.has(providerKey)) continue;

      await t.test(providerName, async () => {
        const catalogArgs = {
          type: Provider.TYPE,
          id: catalog.id,
          extra: {},
        };

        const catalogResult = await provider.handleCatalog(catalogArgs);
        assert.ok(Array.isArray(catalogResult.metas));
        assert.ok(catalogResult.metas.length > 0, providerName + ': catalog returned no videos');

        const preview = catalogResult.metas[0];
        assert.equal(preview.type, Provider.TYPE);
        assert.ok(preview.id);
        assert.ok(preview.name);

        const metaResult = await provider.handleMeta({
          ...catalogArgs,
          id: preview.id,
        });
        const meta = metaResult.meta;
        assert.ok(meta);
        assert.equal(meta.type, Provider.TYPE);
        assert.ok(meta.id);
        assert.ok(meta.name);

        const streamResult = await provider.handleStream({
          ...catalogArgs,
          id: preview.id,
        });
        assert.ok(Array.isArray(streamResult.streams));
        assert.ok(streamResult.streams.length > 0, providerName + ': no playable streams returned');

        for (const stream of streamResult.streams) {
          assert.equal(stream.type, Provider.TYPE);
          assert.ok(stream.name);
          const streamUrl = new URL(stream.url);
          assert.ok(['http:', 'https:'].includes(streamUrl.protocol));
        }

        const searchResult = await provider.handleCatalog({
          ...catalogArgs,
          extra: { search: 'wife' },
        });
        assert.ok(Array.isArray(searchResult.metas));

        const genreField = (catalog.extra || []).find(
          item => item.name === 'genre' && Array.isArray(item.options) && item.options.length > 0
        );
        if (genreField) {
          const genreResult = await provider.handleCatalog({
            ...catalogArgs,
            extra: { genre: genreField.options[0] },
          });
          assert.ok(Array.isArray(genreResult.metas));
        }

        const paginationResult = await provider.handleCatalog({
          ...catalogArgs,
          extra: { skip: 10 },
        });
        assert.ok(Array.isArray(paginationResult.metas));
      });
    }

    assert.deepEqual(
      [...testedProviders].sort(),
      [...catalogNames].sort(),
      'Every registered provider must be included in the combined live suite'
    );
  }
);
