import test from 'node:test';
import assert from 'node:assert/strict';
import {
  crawlSite,
  isPathDisallowed,
  MAX_CRAWL_PAGES,
  parsePage,
  parseRobotsTxt,
} from '../crawler.mjs';

test('robots parser honors root disallow and allows a more specific allow rule', () => {
  const rules = parseRobotsTxt('User-agent: *\nDisallow: /\nAllow: /public/');

  assert.equal(isPathDisallowed('/', rules), true);
  assert.equal(isPathDisallowed('/private/item', rules), true);
  assert.equal(isPathDisallowed('/public/item', rules), false);
});

test('robots parser selects the most specific user-agent group', () => {
  const rules = parseRobotsTxt(
    [
      'User-agent: *',
      'Disallow: /private',
      '',
      'User-agent: WinntusPublicSEOMonitor',
      'Disallow: /',
      'Allow: /private/public',
    ].join('\n'),
  );

  assert.equal(isPathDisallowed('/private/page', rules), true);
  assert.equal(isPathDisallowed('/private/public/item', rules), false);
});

test('metadata parsing handles name and content in either attribute order', () => {
  const page = parsePage(
    '<title>Example page title</title><meta content="A useful description for this page." name="description"><h1>Example</h1><link href="/example" rel="canonical">',
    'https://example.test/example',
    200,
  );

  assert.equal(page.description, 'A useful description for this page.');
  assert.equal(
    page.issues.some((issue) => issue.code === 'description_short'),
    true,
  );
  assert.equal(
    page.issues.some((issue) => issue.code === 'description_missing'),
    false,
  );
  assert.equal(
    page.issues.some((issue) => issue.code === 'canonical_missing'),
    false,
  );
});

test('image alt check distinguishes missing alt from an empty decorative alt', () => {
  const page = parsePage(
    '<title>Example title</title><meta name="description" content="A useful description for this page."><h1>Example</h1><img src="one.jpg"><img src="two.jpg" alt="">',
    'https://example.test/',
    200,
  );

  const imageIssue = page.issues.find((issue) => issue.code === 'image_alt');
  assert.match(imageIssue.detail, /^1 of 2 images/);
});

test('crawl never exceeds the configured page limit', async () => {
  const pageUrls = Array.from(
    { length: MAX_CRAWL_PAGES + 25 },
    (_, index) => `https://example.test/page-${index}`,
  );
  const requestedPages = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    if (url.pathname === '/robots.txt') {
      return new Response(`User-agent: *\nAllow: /\nSitemap: https://example.test/sitemap.xml`);
    }
    if (url.pathname === '/sitemap.xml') {
      const entries = pageUrls.map((pageUrl) => `<url><loc>${pageUrl}</loc></url>`).join('');
      return new Response(`<urlset>${entries}</urlset>`, {
        headers: { 'content-type': 'application/xml' },
      });
    }

    requestedPages.push(url.href);
    return new Response(
      '<title>A page title long enough to pass the short-title check</title><meta name="description" content="A sufficiently descriptive meta description for the page"><h1>Page</h1><link rel="canonical" href="/">',
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  };

  const result = await crawlSite({ host: 'example.test', fetchImpl });

  assert.equal(result.maxPages, MAX_CRAWL_PAGES);
  assert.equal(result.pagesChecked, MAX_CRAWL_PAGES);
  assert.equal(requestedPages.length, MAX_CRAWL_PAGES);
});
