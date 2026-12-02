import test from 'node:test';
import assert from 'node:assert/strict';
import { getDataForSeoAuth, mergeDataForSeoResults } from '../providers/dataforseo.mjs';

test('DataForSEO auth is absent until both credentials are configured', () => {
  assert.equal(getDataForSeoAuth({ DATAFORSEO_LOGIN: 'login' }), null);
  assert.equal(getDataForSeoAuth({ DATAFORSEO_PASSWORD: 'password' }), null);
  assert.match(
    getDataForSeoAuth({ DATAFORSEO_LOGIN: 'login', DATAFORSEO_PASSWORD: 'password' }),
    /^Basic /,
  );
});

test('partial provider failures retain the saved values and report which source failed', () => {
  const fallback = {
    capturedAt: '2026-12-01',
    traffic: 1107,
    keywordCount: 80,
    backlinks: 2788,
    referringDomains: 258,
    keywords: [{ keyword: 'saved keyword', position: 4 }],
  };
  const results = [
    { status: 'fulfilled', value: { items: [{ metrics: { organic: { etv: 1200, count: 82 } } }] } },
    { status: 'rejected', reason: new Error('rank service unavailable') },
    { status: 'fulfilled', value: { backlinks: 2900, referring_domains: 260 } },
  ];

  const estimates = mergeDataForSeoResults(results, fallback, '2026-12-02T10:00:00.000Z');

  assert.equal(estimates.traffic, 1200);
  assert.equal(estimates.keywordCount, 82);
  assert.equal(estimates.backlinks, 2900);
  assert.equal(estimates.referringDomains, 260);
  assert.deepEqual(estimates.keywords, fallback.keywords);
  assert.match(estimates.errors[0], /ranked keywords: rank service unavailable/);
  assert.equal(estimates.freshness.rankings, fallback.capturedAt);
});

test('all provider failures keep every saved metric available', () => {
  const fallback = {
    capturedAt: '2026-12-01',
    traffic: 1107,
    keywordCount: 80,
    backlinks: 2788,
    referringDomains: 258,
    keywords: [{ keyword: 'saved keyword', position: 4 }],
  };
  const results = Array.from({ length: 3 }, () => ({
    status: 'rejected',
    reason: new Error('offline'),
  }));
  const estimates = mergeDataForSeoResults(results, fallback);

  assert.equal(estimates.traffic, fallback.traffic);
  assert.equal(estimates.keywordCount, fallback.keywordCount);
  assert.equal(estimates.backlinks, fallback.backlinks);
  assert.equal(estimates.referringDomains, fallback.referringDomains);
  assert.deepEqual(estimates.keywords, fallback.keywords);
  assert.equal(estimates.errors.length, 3);
});
