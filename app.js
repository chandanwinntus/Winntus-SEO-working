const $ = (selector) => document.querySelector(selector);
const toastEl = $('#toast');
let toastTimer;
let keywordData = [];
let keywordFilter = 'all';
let sweepTimer;
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3600);
}
function number(value) {
  return value == null ? '—' : Number(value).toLocaleString('en-US', { maximumFractionDigits: 0 });
}
function shortDate(value) {
  return value ? new Date(value).toLocaleString() : 'Not available';
}
function element(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderKeywords() {
  const tbody = $('#keyword-rows');
  if (!tbody) return;
  tbody.replaceChildren();
  const search = $('#keyword-search').value.trim().toLowerCase();
  const sort = $('#keyword-sort').value;
  const filtered = keywordData
    .filter((item) => {
      const brand = /winntus/i.test(item.keyword || '');
      return (
        (!search || (item.keyword || '').toLowerCase().includes(search)) &&
        (keywordFilter === 'all' ||
          (keywordFilter === 'brand' && brand) ||
          (keywordFilter === 'generic' && !brand))
      );
    })
    .sort((a, b) =>
      sort === 'position'
        ? (a.position ?? 999) - (b.position ?? 999)
        : sort === 'volume'
          ? (b.volume ?? 0) - (a.volume ?? 0)
          : (b.traffic ?? 0) - (a.traffic ?? 0),
    );
  $('#keyword-count').textContent =
    `Showing ${filtered.length} of ${keywordData.length} keyword examples`;
  if (!filtered.length) {
    const row = element('tr');
    row.append(element('td', 'empty', 'No keywords match these filters.'));
    tbody.append(row);
    return;
  }
  const tableWrap = document.querySelector('.table-wrap');
  if (tableWrap) {
    tableWrap.classList.remove('search-sweeping');
    void tableWrap.offsetWidth;
    tableWrap.classList.add('search-sweeping');
    clearTimeout(sweepTimer);
    sweepTimer = setTimeout(() => tableWrap.classList.remove('search-sweeping'), 900);
  }
  filtered.forEach((item, index) => {
    const row = element('tr', 'keyword-row');
    row.style.setProperty('--row-index', index);
    const query = element('a', 'keyword-link', item.keyword || '');
    query.href = `https://www.google.com/search?q=${encodeURIComponent(item.keyword || '')}`;
    query.target = '_blank';
    query.rel = 'noreferrer';
    const firstCell = element('td');
    firstCell.append(query);
    row.append(firstCell);
    const rankCell = element('td', 'rank-cell');
    const rank = Number(item.position);
    rankCell.append(element('span', 'rank-number', number(item.position)));
    if (Number.isFinite(rank) && rank > 0) {
      const rail = element('span', 'rank-rail');
      const marker = element('i', 'rank-marker');
      const visibleRank = Math.max(1, Math.min(rank, 10));
      rail.style.setProperty('--rank-stop', `${((visibleRank - 1) / 9) * 100}%`);
      rail.setAttribute('aria-hidden', 'true');
      rail.append(marker);
      rankCell.append(rail);
      rankCell.setAttribute(
        'aria-label',
        `Position ${rank}${rank > 10 ? ', outside the top 10' : ''}`,
      );
    }
    row.append(rankCell);
    [
      number(item.volume),
      number(item.traffic),
      item.rankUpdated || item.last_updated_time || '—',
    ].forEach((value) => row.append(element('td', '', String(value))));
    tbody.append(row);
  });
}

function renderEstimates(data, { snapshot = false } = {}) {
  if (!data) return;
  $('#estimate-source').textContent = snapshot
    ? `DataForSEO snapshot · ${data.capturedAt}`
    : `DataForSEO · ${data.location}, ${data.language}`;
  $('#traffic').textContent = number(data.traffic);
  $('#traffic-note').textContent = snapshot
    ? 'Estimated monthly visits · snapshot, not live'
    : 'Estimated monthly organic visits; modeled by provider';
  $('#keywords').textContent = number(data.keywordCount);
  $('#backlinks').textContent = number(data.backlinks);
  $('#domains').textContent = number(data.referringDomains);
  keywordData = data.keywords || [];
  renderKeywords();
  const topThree = keywordData.filter(
    (item) => Number(item.position) > 0 && Number(item.position) <= 3,
  ).length;
  $('#hero-top-three').textContent = number(topThree);
  $('#hero-keyword-total').textContent = number(keywordData.length);
  const rankBuckets = [
    keywordData.filter((item) => Number(item.position) > 0 && Number(item.position) <= 3),
    keywordData.filter((item) => Number(item.position) > 3 && Number(item.position) <= 10),
    keywordData.filter((item) => Number(item.position) > 10 && Number(item.position) <= 20),
    keywordData.filter((item) => Number(item.position) > 20),
  ];
  const rankedCount = rankBuckets.reduce((total, bucket) => total + bucket.length, 0);
  document.querySelectorAll('.rank-segment').forEach((segment, index) => {
    segment.style.width = rankedCount
      ? `${(rankBuckets[index].length / rankedCount) * 100}%`
      : '0%';
  });
  $('#hero-date').textContent = data.capturedAt || data.checkedAt || 'Latest snapshot';
}
async function loadStatus() {
  try {
    const r = await fetch('/api/status');
    const data = await r.json();
    const status = $('#api-status');
    status.textContent = data.dataForSeoConfigured
      ? 'Public checks ready · estimates enabled'
      : 'Public checks ready · showing dated estimate snapshot';
    status.classList.add('ready');
    const snapshot = await fetch('/snapshot.json').then((r) => (r.ok ? r.json() : null));
    renderEstimates(snapshot, { snapshot: true });
    if ($('#updated')) $('#updated').textContent = `Estimate snapshot · ${snapshot.capturedAt}`;
    if (data.pagespeedKeyConfigured) {
      $('#psi-score').textContent = 'Ready to check';
      $('#psi-note').textContent = 'Refresh public data to run a mobile Lighthouse lab test.';
    }
  } catch {
    $('#api-status').textContent = 'Start the local server to load data';
  }
}

async function refreshData() {
  const button = $('#refresh');
  button.disabled = true;
  button.textContent = 'Checking…';
  try {
    const status = await fetch('/api/status').then((r) => r.json());
    if (
      status.dataForSeoConfigured &&
      !confirm(
        'This refresh will make up to 3 billable DataForSEO API requests (12-hour cache may reduce this), plus one free PageSpeed Insights request. Continue?',
      )
    )
      return;
    const response = await fetch('/api/refresh', { method: 'POST' });
    const result = await response.json();
    if (result.error) throw new Error(result.error);
    const data = result.estimates || {};
    if ($('#updated')) $('#updated').textContent = shortDate(result.refreshedAt);
    if (data.configured) {
      renderEstimates(data);
      if (data.errors?.length) {
        const list = $('#issue-list');
        for (const error of data.errors) {
          const row = element('div', 'issue');
          row.append(element('b', '', error));
          list.prepend(row);
        }
      }
    } else {
      $('#estimate-source').textContent = 'Data provider not configured';
    }
    const psi = result.pagespeed;
    if (psi?.score != null) {
      $('#psi-score').textContent = `${psi.score} / 100`;
      $('#psi-note').textContent =
        `Mobile Lighthouse lab score · LCP ${psi.lcp || '—'} · CLS ${psi.cls || '—'} · checked ${shortDate(psi.checkedAt)}`;
    } else if (psi?.error) {
      $('#psi-score').textContent = 'Unavailable';
      $('#psi-note').textContent = psi.error;
    }
    if (data.errors?.length) toast(`Some data sources returned errors: ${data.errors.join(' · ')}`);
    else toast('Public data refresh complete.');
  } catch (error) {
    toast(`Could not refresh: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = 'Refresh public data';
  }
}

async function renderAudit(data) {
  $('#pages-checked').textContent = number(data.pagesChecked);
  $('#issues-count').textContent = number(data.issuesCount);
  $('#crawl-time').textContent = shortDate(data.checkedAt);
  $('#crawl-note').textContent =
    `Checked ${data.pagesChecked} pages${data.robotsSkipped ? `; skipped ${data.robotsSkipped} blocked by robots.txt` : ''}${data.pagesChecked >= data.maxPages ? `; stopped at ${data.maxPages}-page limit` : ''}${data.cached ? '; showing saved crawl' : ' '}.`;
  const list = $('#issue-list');
  list.replaceChildren();
  const groups = new Map();
  for (const issue of data.issues) {
    if (!groups.has(issue.code))
      groups.set(issue.code, { ...issue, count: 0, examples: new Set() });
    const group = groups.get(issue.code);
    group.count++;
    group.examples.add(issue.url);
  }
  const sorted = [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 12);
  if (!sorted.length)
    list.append(element('p', 'empty', 'No issues found by these checks in the crawled pages.'));
  for (const issue of sorted) {
    const row = element('details', 'issue');
    const summary = element('summary', 'issue-summary');
    const info = element('span', 'issue-info');
    info.append(element('b', '', issue.label), element('small', '', issue.detail));
    summary.append(
      info,
      element('span', 'issue-count', `${issue.count} page${issue.count === 1 ? '' : 's'}`),
    );
    row.append(summary);
    const links = element('div', 'issue-links');
    for (const u of issue.examples) {
      const link = element('a', 'issue-url', new URL(u).pathname);
      link.href = u;
      link.target = '_blank';
      link.rel = 'noreferrer';
      links.append(link);
    }
    row.append(links);
    row.dataset.search =
      `${issue.label} ${issue.detail} ${[...issue.examples].join(' ')}`.toLowerCase();
    list.append(row);
  }
  filterIssues();
}

function filterIssues() {
  const query = $('#issue-search').value.trim().toLowerCase();
  document.querySelectorAll('#issue-list details.issue').forEach((item) => {
    item.hidden = !item.dataset.search.includes(query);
  });
}

async function runAudit(force = true, quiet = false) {
  const button = $('#run-audit'),
    issueList = $('#issue-list');
  button.disabled = true;
  button.textContent = force ? 'Crawling…' : 'Loading audit…';
  issueList.classList.add('is-auditing');
  $('#crawl-note').textContent = force
    ? 'Fetching public same-domain pages. This may take several minutes.'
    : 'Loading saved crawl or checking the public site.';
  try {
    const response = await fetch('/api/audit', { method: force ? 'POST' : 'GET' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Audit failed');
    await renderAudit(data);
    if (!quiet && force)
      toast(
        `Public crawl checked ${data.pagesChecked} pages and found ${data.issuesCount} review items.`,
      );
  } catch (error) {
    $('#crawl-note').textContent = error.message;
    if (!quiet) toast(`Crawl failed: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = 'Re-crawl 100 pages';
    issueList.classList.remove('is-auditing');
  }
}

$('#keyword-search').addEventListener('input', renderKeywords);
$('#keyword-sort').addEventListener('change', renderKeywords);
document.querySelectorAll('[data-keyword-filter]').forEach((button) =>
  button.addEventListener('click', () => {
    keywordFilter = button.dataset.keywordFilter;
    document.querySelectorAll('[data-keyword-filter]').forEach((item) => {
      const active = item === button;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
    });
    renderKeywords();
  }),
);
$('#issue-search').addEventListener('input', filterIssues);
$('#refresh').addEventListener('click', refreshData);
$('#run-audit').addEventListener('click', () => runAudit(true));
loadStatus();
runAudit(false, true);
