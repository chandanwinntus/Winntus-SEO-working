const CACHE_TTL = 6 * 60 * 60 * 1000;

export function createPageSpeedProvider({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const cache = { value: null, expiresAt: 0 };
  let pending = null;

  async function getPageSpeed() {
    if (cache.value && Date.now() < cache.expiresAt) return { ...cache.value, cached: true };
    if (pending) return pending;

    const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
    endpoint.searchParams.set('url', 'https://www.winntus.com/');
    endpoint.searchParams.set('strategy', 'mobile');
    endpoint.searchParams.append('category', 'performance');
    if (env.PAGESPEED_API_KEY) endpoint.searchParams.set('key', env.PAGESPEED_API_KEY);

    pending = fetchImpl(endpoint, { signal: AbortSignal.timeout(35_000) })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error?.message ?? `PageSpeed HTTP ${response.status}`);
        const audits = data.lighthouseResult?.audits ?? {};
        const performance = data.lighthouseResult?.categories?.performance;
        const value = {
          score: performance?.score == null ? null : Math.round(performance.score * 100),
          checkedAt: new Date().toISOString(),
          lcp: audits['largest-contentful-paint']?.displayValue ?? null,
          cls: audits['cumulative-layout-shift']?.displayValue ?? null,
          blocking: audits['render-blocking-resources']?.displayValue ?? null,
          unusedJs: audits['unused-javascript']?.displayValue ?? null,
          unusedImages: audits['modern-image-formats']?.displayValue ?? null,
        };
        cache.value = value;
        cache.expiresAt = Date.now() + CACHE_TTL;
        return value;
      })
      .finally(() => {
        pending = null;
      });

    return pending;
  }

  return { getPageSpeed };
}
