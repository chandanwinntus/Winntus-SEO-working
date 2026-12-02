const CACHE_TTL = 12 * 60 * 60 * 1000;

export function getDataForSeoAuth(env = process.env) {
  const { DATAFORSEO_LOGIN: login, DATAFORSEO_PASSWORD: password } = env;
  return login && password
    ? `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`
    : null;
}

function organicMetrics(overview) {
  return overview?.items?.[0]?.metrics?.organic ?? overview?.metrics?.organic ?? {};
}

export function mergeDataForSeoResults(
  results,
  fallback = {},
  checkedAt = new Date().toISOString(),
) {
  const overview = results[0].status === 'fulfilled' ? results[0].value : null;
  const ranked = results[1].status === 'fulfilled' ? results[1].value : null;
  const backlinks = results[2].status === 'fulfilled' ? results[2].value : null;
  const organic = organicMetrics(overview);
  const rankItems = ranked?.items ?? [];
  const errors = results
    .map((result, index) =>
      result.status === 'rejected'
        ? `${['rank overview', 'ranked keywords', 'backlinks'][index]}: ${result.reason.message}`
        : null,
    )
    .filter(Boolean);

  return {
    configured: true,
    checkedAt,
    location: 'India',
    language: 'English',
    traffic: organic.etv ?? fallback.traffic ?? null,
    keywordCount: organic.count ?? fallback.keywordCount ?? null,
    backlinks:
      backlinks?.items?.[0]?.backlinks ?? backlinks?.backlinks ?? fallback.backlinks ?? null,
    referringDomains:
      backlinks?.items?.[0]?.referring_domains ??
      backlinks?.referring_domains ??
      fallback.referringDomains ??
      null,
    keywords: ranked
      ? rankItems.slice(0, 20).map((item) => ({
          keyword: item.keyword_data?.keyword ?? item.keyword,
          position: item.rank_group ?? item.ranked_serp_element?.serp_item?.rank_group ?? null,
          volume: item.keyword_data?.keyword_info?.search_volume ?? null,
          traffic: item.ranked_serp_element?.serp_item?.etv ?? item.etv ?? null,
          url: item.ranked_serp_element?.serp_item?.url ?? null,
        }))
      : (fallback.keywords ?? []),
    errors,
    freshness: {
      overview: results[0].status === 'fulfilled' ? checkedAt : (fallback.capturedAt ?? null),
      rankings: results[1].status === 'fulfilled' ? checkedAt : (fallback.capturedAt ?? null),
      backlinks: results[2].status === 'fulfilled' ? checkedAt : (fallback.capturedAt ?? null),
    },
  };
}

export function createDataForSeoProvider({
  env = process.env,
  fetchImpl = globalThis.fetch,
  snapshot = {},
} = {}) {
  const cache = { value: null, expiresAt: 0 };
  let pending = null;

  async function request(path, task, authorization) {
    const response = await fetchImpl(`https://api.dataforseo.com/v3/${path}`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify([task]),
      signal: AbortSignal.timeout(25_000),
    });
    const data = await response.json();
    if (!response.ok || data.status_code >= 40_000 || data.tasks?.[0]?.status_code >= 40_000) {
      throw new Error(
        data.tasks?.[0]?.status_message ??
          data.status_message ??
          `DataForSEO HTTP ${response.status}`,
      );
    }
    return data.tasks?.[0]?.result?.[0] ?? {};
  }

  async function getEstimates() {
    const authorization = getDataForSeoAuth(env);
    if (!authorization) {
      return {
        configured: false,
        message: 'DataForSEO is not configured. Add your API login and password to .env.',
        checkedAt: new Date().toISOString(),
      };
    }
    if (cache.value && Date.now() < cache.expiresAt) return { ...cache.value, cached: true };
    if (pending) return pending;

    const tasks = [
      [
        'dataforseo_labs/google/domain_rank_overview/live',
        { target: 'winntus.com', location_code: 2356, language_code: 'en' },
      ],
      [
        'dataforseo_labs/google/ranked_keywords/live',
        {
          target: 'winntus.com',
          location_code: 2356,
          language_code: 'en',
          limit: 20,
          order_by: ['keyword_data.keyword_info.search_volume,desc'],
        },
      ],
      [
        'backlinks/summary/live',
        { target: 'winntus.com', include_subdomains: true, backlinks_status_type: 'live' },
      ],
    ];

    pending = Promise.allSettled(tasks.map(([path, task]) => request(path, task, authorization)))
      .then((results) => {
        const value = mergeDataForSeoResults(results, snapshot);
        cache.value = value;
        cache.expiresAt = Date.now() + CACHE_TTL;
        return value;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }

  return { getEstimates };
}
