import { readFile, writeFile } from 'node:fs/promises';

export const MAX_CRAWL_PAGES = 100;
const DEFAULT_CACHE_TTL = 12 * 60 * 60 * 1000;
const USER_AGENT = 'WinntusPublicSEOMonitor/1.0 (+https://www.winntus.com/)';
const MAX_PAGE_BYTES = 1_500_000;

function decodeEntities(value = '') {
  return value
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));
}

export function cleanText(value = '') {
  return decodeEntities(value)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAttributes(tag) {
  const source = tag.replace(/^<\s*[^\s/>]+/, '').replace(/\/?\s*>$/, '');
  const attributes = {};
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;

  while ((match = pattern.exec(source))) {
    const name = match[1].toLowerCase();
    attributes[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }

  return attributes;
}

function textInside(html, tagName) {
  const match = html.match(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}\\s*>`, 'i'));
  return match ? cleanText(match[1]) : '';
}

function getInternalLinks(html, sourceUrl, allowedHost) {
  const links = [];
  const pattern = /<a\b[^>]*>/gi;
  let match;

  while ((match = pattern.exec(html))) {
    const href = parseAttributes(match[0]).href;
    if (!href) continue;

    try {
      const target = new URL(href, sourceUrl);
      if (target.hostname !== allowedHost || !['http:', 'https:'].includes(target.protocol))
        continue;
      target.hash = '';
      links.push(target.href);
    } catch {
      // Ignore malformed link targets; the page itself remains auditable.
    }
  }

  return links;
}

export function parsePage(html, url, status, { allowedHost = new URL(url).hostname } = {}) {
  const title = textInside(html, 'title');
  const metaDescription = [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map(([tag]) => parseAttributes(tag))
    .find((attributes) => attributes.name?.toLowerCase() === 'description');
  const description = cleanText(metaDescription?.content ?? '');
  const h1Count = [...html.matchAll(/<h1\b[^>]*>[\s\S]*?<\/h1\s*>/gi)].length;
  const imageTags = [...html.matchAll(/<img\b[^>]*>/gi)].map(([tag]) => parseAttributes(tag));
  const hasCanonical = [...html.matchAll(/<link\b[^>]*>/gi)].some(([tag]) => {
    const attributes = parseAttributes(tag);
    return (
      (attributes.rel ?? '').toLowerCase().split(/\s+/).includes('canonical') && attributes.href
    );
  });
  const issues = [];
  const add = (code, label, detail) => issues.push({ code, label, detail, url });

  if (status >= 400) add('http', 'Page returned an error', `HTTP ${status}`);
  if (!title)
    add('title_missing', 'Missing title tag', 'Add a unique title that describes this page.');
  else if (title.length < 30)
    add(
      'title_short',
      'Title may be too short',
      `${title.length} characters; review whether it describes the page clearly.`,
    );
  else if (title.length > 60)
    add(
      'title_long',
      'Title may be too long',
      `${title.length} characters; search engines may truncate it.`,
    );

  if (!description)
    add(
      'description_missing',
      'Missing meta description',
      'Add a useful summary for search snippets.',
    );
  else if (description.length < 70)
    add('description_short', 'Description may be too short', `${description.length} characters.`);
  else if (description.length > 160)
    add(
      'description_long',
      'Description may be too long',
      `${description.length} characters; it may be truncated.`,
    );

  if (h1Count === 0) add('h1_missing', 'Missing H1 heading', 'Use one descriptive main heading.');
  else if (h1Count > 1)
    add(
      'h1_multiple',
      'Multiple H1 headings',
      `${h1Count} H1 headings found; review the page outline.`,
    );
  if (!hasCanonical)
    add(
      'canonical_missing',
      'Missing canonical URL',
      'Check whether this page needs an explicit canonical link.',
    );

  const missingAlt = imageTags.filter((attributes) => !Object.hasOwn(attributes, 'alt')).length;
  if (missingAlt)
    add(
      'image_alt',
      'Images missing alt attributes',
      `${missingAlt} of ${imageTags.length} images have no alt attribute.`,
    );

  return {
    url,
    status,
    title,
    titleLength: title.length,
    description,
    descriptionLength: description.length,
    h1: h1Count,
    images: imageTags.length,
    internalLinks: getInternalLinks(html, url, allowedHost),
    issues,
  };
}

export function parseRobotsTxt(contents, userAgent = 'WinntusPublicSEOMonitor') {
  const groups = [];
  let group = null;

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.split('#', 1)[0].trim();
    if (!line) continue;

    const agentMatch = line.match(/^user-agent\s*:\s*(.+)$/i);
    if (agentMatch) {
      if (!group || group.rules.length) {
        group = { agents: [], rules: [] };
        groups.push(group);
      }
      group.agents.push(agentMatch[1].trim().toLowerCase());
      continue;
    }

    const ruleMatch = line.match(/^(allow|disallow)\s*:\s*(.*)$/i);
    if (ruleMatch && group) {
      const value = ruleMatch[2].trim();
      if (value) group.rules.push({ allow: ruleMatch[1].toLowerCase() === 'allow', value });
    }
  }

  const agent = userAgent.toLowerCase();
  const matchingGroups = groups
    .map((candidate) => ({
      ...candidate,
      specificity: Math.max(
        -1,
        ...candidate.agents.map((name) =>
          name === '*' ? 0 : agent.includes(name) ? name.length : -1,
        ),
      ),
    }))
    .filter((candidate) => candidate.specificity >= 0);

  const bestSpecificity = Math.max(-1, ...matchingGroups.map((candidate) => candidate.specificity));
  return matchingGroups
    .filter((candidate) => candidate.specificity === bestSpecificity)
    .flatMap((candidate) => candidate.rules);
}

function matchesRobotsRule(path, pattern) {
  const anchored = pattern.endsWith('$');
  const source = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = source.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}${anchored ? '$' : ''}`).test(path);
}

export function isPathDisallowed(path, rules) {
  const matching = rules
    .filter((rule) => matchesRobotsRule(path, rule.value))
    .sort((left, right) => {
      const leftSpecificity = left.value.replace(/[*$]/g, '').length;
      const rightSpecificity = right.value.replace(/[*$]/g, '').length;
      return rightSpecificity - leftSpecificity || Number(right.allow) - Number(left.allow);
    });

  return matching.length > 0 && !matching[0].allow;
}

async function readResponse(response, maxBytes) {
  const declaredLength = Number(response.headers.get('content-length'));
  if (declaredLength > maxBytes) throw new Error(`Response exceeds ${maxBytes} bytes.`);
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error(`Response exceeds ${maxBytes} bytes.`);
    }
    chunks.push(value);
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

async function fetchText(url, { fetchImpl, timeoutMs = 12_000, maxBytes = MAX_PAGE_BYTES }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT },
      redirect: 'follow',
    });
    const text = await readResponse(response, maxBytes);
    return { response, text };
  } finally {
    clearTimeout(timer);
  }
}

async function discoverPages({ baseUrl, host, fetchImpl }) {
  let robotsText = '';
  let robotsStatus = 0;

  try {
    const result = await fetchText(new URL('/robots.txt', baseUrl), {
      fetchImpl,
      maxBytes: 256_000,
    });
    robotsStatus = result.response.status;
    if (result.response.ok) robotsText = result.text;
  } catch {
    // If robots.txt cannot be fetched, continue as public crawlers generally do for network errors.
  }

  const robotsRules = parseRobotsTxt(robotsText);
  if (robotsStatus >= 500) robotsRules.push({ allow: false, value: '/' });

  const sitemapLocations = [...robotsText.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map(
    (match) => match[1],
  );
  if (!sitemapLocations.length) sitemapLocations.push(new URL('/sitemap.xml', baseUrl).href);

  const urls = [];
  for (const sitemapLocation of sitemapLocations.slice(0, 5)) {
    try {
      const sitemapUrl = new URL(sitemapLocation);
      if (sitemapUrl.hostname !== host || sitemapUrl.protocol !== 'https:') continue;
      const result = await fetchText(sitemapUrl, { fetchImpl, maxBytes: 2_000_000 });
      if (!result.response.ok) continue;
      for (const match of result.text.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)) {
        try {
          const pageUrl = new URL(cleanText(match[1]));
          if (pageUrl.hostname === host && pageUrl.protocol === 'https:') {
            pageUrl.hash = '';
            urls.push(pageUrl.href);
          }
        } catch {
          // Ignore malformed sitemap entries.
        }
      }
    } catch {
      // An unavailable sitemap should not stop the page crawl.
    }
  }

  return { urls, robotsRules, robotsStatus };
}

export async function crawlSite({
  host,
  baseUrl = `https://${host}`,
  maxPages = MAX_CRAWL_PAGES,
  fetchImpl = globalThis.fetch,
}) {
  const { urls: sitemap, robotsRules } = await discoverPages({ baseUrl, host, fetchImpl });
  const queue = [new URL('/', baseUrl).href, ...sitemap];
  const seen = new Set();
  const pages = [];
  const issues = [];
  let robotsSkipped = 0;

  while (queue.length && pages.length < maxPages) {
    const batch = [];
    while (queue.length && batch.length < 4 && pages.length + batch.length < maxPages) {
      const candidate = queue.shift();
      if (seen.has(candidate)) continue;
      seen.add(candidate);

      const parsed = new URL(candidate);
      if (isPathDisallowed(`${parsed.pathname}${parsed.search}`, robotsRules)) {
        robotsSkipped += 1;
        continue;
      }
      batch.push(candidate);
    }

    const results = await Promise.all(
      batch.map(async (url) => {
        try {
          const { response, text } = await fetchText(url, { fetchImpl, timeoutMs: 10_000 });
          const contentType = response.headers.get('content-type') ?? '';
          if (!contentType.toLowerCase().includes('text/html')) return null;
          return parsePage(text, url, response.status, { allowedHost: host });
        } catch (error) {
          return {
            url,
            status: 0,
            title: '',
            issues: [
              {
                code: 'fetch_error',
                label: 'Page could not be fetched',
                detail:
                  error.name === 'AbortError'
                    ? 'Request timed out'
                    : error.message || 'Network or TLS error',
                url,
              },
            ],
            internalLinks: [],
          };
        }
      }),
    );

    for (const page of results.filter(Boolean)) {
      pages.push(page);
      issues.push(...page.issues);
      for (const linked of page.internalLinks) {
        if (!seen.has(linked) && queue.length < maxPages * 2) queue.push(linked);
      }
    }
  }

  const titles = new Map();
  for (const page of pages) {
    if (!page.title) continue;
    const key = page.title.toLowerCase();
    titles.set(key, [...(titles.get(key) ?? []), page]);
  }
  for (const matches of titles.values()) {
    if (matches.length > 1) {
      for (const page of matches) {
        issues.push({
          code: 'duplicate_title',
          label: 'Duplicate page title',
          detail: `Same title appears on ${matches.length} crawled pages.`,
          url: page.url,
        });
      }
    }
  }

  return {
    site: baseUrl,
    pagesChecked: pages.length,
    issuesCount: issues.length,
    issues,
    pages: pages.map(({ internalLinks, ...page }) => ({
      ...page,
      internalLinkCount: internalLinks?.length ?? 0,
    })),
    robotsSkipped,
    sitemapPages: sitemap.length,
    maxPages,
    checkedAt: new Date().toISOString(),
  };
}

export function createAuditService({
  cacheFile,
  host,
  baseUrl,
  maxPages = MAX_CRAWL_PAGES,
  ttlMs = DEFAULT_CACHE_TTL,
  fetchImpl = globalThis.fetch,
}) {
  let auditPromise = null;

  async function getAudit(force = false) {
    if (!force) {
      try {
        const saved = JSON.parse(await readFile(cacheFile, 'utf8'));
        if (saved.maxPages === maxPages && Date.now() - Date.parse(saved.checkedAt) < ttlMs) {
          return { ...saved, cached: true };
        }
      } catch {
        // A missing or invalid local cache triggers a fresh crawl.
      }
    }

    if (auditPromise) return auditPromise;
    auditPromise = crawlSite({ host, baseUrl, maxPages, fetchImpl })
      .then(async (data) => {
        await writeFile(cacheFile, JSON.stringify(data), 'utf8');
        return data;
      })
      .finally(() => {
        auditPromise = null;
      });
    return auditPromise;
  }

  return { getAudit };
}
