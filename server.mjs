import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuditService } from './crawler.mjs';
import { createDataForSeoProvider, getDataForSeoAuth } from './providers/dataforseo.mjs';
import { createPageSpeedProvider } from './providers/pagespeed.mjs';
import { createAppServer } from './routes.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const HOST = 'www.winntus.com';
const BASE_URL = `https://${HOST}`;

loadEnv();

const PORT = Number(process.env.PORT || 4173);

const snapshot = await readSnapshot();
const auditService = createAuditService({
  cacheFile: resolve(ROOT, '.audit-cache.json'),
  host: HOST,
  baseUrl: BASE_URL,
});
const dataForSeoProvider = createDataForSeoProvider({ snapshot });
const pageSpeedProvider = createPageSpeedProvider();
const server = createAppServer({
  root: ROOT,
  baseUrl: BASE_URL,
  auditService,
  dataForSeoProvider,
  pageSpeedProvider,
  dataForSeoConfigured: () => Boolean(getDataForSeoAuth()),
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Winntus SEO Monitor running at http://127.0.0.1:${PORT}`);
});

function loadEnv() {
  const envPath = resolve(ROOT, '.env');
  if (!existsSync(envPath)) return;

  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !match[1].startsWith('#') && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

async function readSnapshot() {
  try {
    return JSON.parse(await readFile(resolve(ROOT, 'snapshot.json'), 'utf8'));
  } catch {
    return {};
  }
}
