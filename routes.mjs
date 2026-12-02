import { createServer } from 'node:http';
import { access, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};
const PUBLIC_FILES = new Set(['index.html', 'styles.css', 'app.js', 'README.md', 'snapshot.json']);

function sendJson(response, status, value) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

export function createAppServer({
  root,
  baseUrl,
  auditService,
  dataForSeoProvider,
  pageSpeedProvider,
  dataForSeoConfigured,
}) {
  return createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');

    try {
      if (request.method === 'GET' && url.pathname === '/api/status') {
        return sendJson(response, 200, {
          site: baseUrl,
          dataForSeoConfigured: dataForSeoConfigured(),
          pagespeedKeyConfigured: Boolean(process.env.PAGESPEED_API_KEY),
          checkedAt: new Date().toISOString(),
        });
      }

      if (request.method === 'POST' && url.pathname === '/api/refresh') {
        const [estimates, pagespeed] = await Promise.allSettled([
          dataForSeoProvider.getEstimates(),
          pageSpeedProvider.getPageSpeed(),
        ]);
        return sendJson(response, 200, {
          estimates:
            estimates.status === 'fulfilled'
              ? estimates.value
              : { error: estimates.reason.message },
          pagespeed:
            pagespeed.status === 'fulfilled'
              ? pagespeed.value
              : { error: pagespeed.reason.message },
          refreshedAt: new Date().toISOString(),
        });
      }

      if (
        (request.method === 'GET' || request.method === 'POST') &&
        url.pathname === '/api/audit'
      ) {
        return sendJson(response, 200, await auditService.getAudit(request.method === 'POST'));
      }

      if (request.method === 'GET') return await serveStaticFile(response, root, url.pathname);
      return sendJson(response, 404, { error: 'Not found' });
    } catch (error) {
      return sendJson(response, 500, { error: error.message || 'Unexpected error' });
    }
  });
}

async function serveStaticFile(response, root, pathname) {
  let requestedPath;
  try {
    requestedPath = resolve(root, `.${decodeURIComponent(pathname)}`);
  } catch {
    return sendJson(response, 400, { error: 'Invalid path' });
  }

  if (requestedPath !== root && !requestedPath.startsWith(root + sep)) {
    return sendJson(response, 403, { error: 'Forbidden' });
  }

  const path = pathname === '/' ? resolve(root, 'index.html') : requestedPath;
  const filename = path.slice(root.length + 1);
  if (!PUBLIC_FILES.has(filename)) return sendJson(response, 404, { error: 'Not found' });

  try {
    await access(path);
    const body = await readFile(path);
    response.writeHead(200, {
      'content-type': MIME_TYPES[extname(path)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    response.end(body);
  } catch {
    sendJson(response, 404, { error: 'Not found' });
  }
}
