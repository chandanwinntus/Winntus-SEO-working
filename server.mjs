import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, access, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
loadEnv();
const HOST = 'www.winntus.com';
const BASE = `https://${HOST}`;
const PORT = Number(process.env.PORT || 4173);
const MAX_PAGES = 100;
const cache = new Map();
const AUDIT_CACHE_FILE = resolve(ROOT, '.audit-cache.json');
let auditPromise = null;
const mime = { '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.md':'text/markdown; charset=utf-8' };

function loadEnv() {
  const path = resolve(ROOT, '.env');
  if (!existsSync(path)) return;
  for (const line of readFileSync(path).split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !match[1].startsWith('#') && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

function send(res, status, value) { res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }); res.end(JSON.stringify(value)); }
async function fetchText(url, ms = 12000) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), ms);
  try { return await fetch(url, { signal:controller.signal, headers:{ 'user-agent':'WinntusPublicSEOMonitor/1.0 (+https://www.winntus.com/)' }, redirect:'follow' }); }
  finally { clearTimeout(timer); }
}
function cleanText(s='') { return s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/\s+/g,' ').trim(); }
function first(html, regex) { const m=html.match(regex); return m ? cleanText(m[1] || m[2] || '') : ''; }
function linksFrom(html, source) {
  const out=[]; const re=/<a\b[^>]*href\s*=\s*(["'])(.*?)\1/gi; let m;
  while((m=re.exec(html))) { try { const u=new URL(m[2],source); if(u.hostname===HOST && /^https?:$/.test(u.protocol)) { u.hash=''; if(u.pathname==='/')u.pathname='/'; out.push(u.href); } } catch {} }
  return out;
}
function parsePage(html,url,status) {
  const title=first(html,/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch=html.match(/<meta\b(?=[^>]*\bname\s*=\s*(["'])description\1)[^>]*\bcontent\s*=\s*(["'])(.*?)\2[^>]*>/i) || html.match(/<meta\b(?=[^>]*\bcontent\s*=\s*(["'])(.*?)\1)[^>]*\bname\s*=\s*(["'])description\3[^>]*>/i);
  const description=descMatch ? cleanText(descMatch[3] || descMatch[2] || '') : '';
  const h1=[...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m=>cleanText(m[1]));
  const images=[...html.matchAll(/<img\b([^>]*)>/gi)].map(m=>m[1]);
  const canonical=/<link\b(?=[^>]*\brel\s*=\s*(["'])canonical\1)[^>]*>/i.test(html);
  const issues=[];
  const add=(code,label,detail)=>issues.push({code,label,detail,url});
  if(status>=400)add('http','Page returned an error',`HTTP ${status}`);
  if(!title)add('title_missing','Missing title tag','Add a unique title that describes this page.'); else if(title.length<30)add('title_short','Title may be too short',`${title.length} characters; review whether it describes the page clearly.`); else if(title.length>60)add('title_long','Title may be too long',`${title.length} characters; search engines may truncate it.`);
  if(!description)add('description_missing','Missing meta description','Add a useful summary for search snippets.'); else if(description.length<70)add('description_short','Description may be too short',`${description.length} characters.`); else if(description.length>160)add('description_long','Description may be too long',`${description.length} characters; it may be truncated.`);
  if(h1.length===0)add('h1_missing','Missing H1 heading','Use one descriptive main heading.'); else if(h1.length>1)add('h1_multiple','Multiple H1 headings',`${h1.length} H1 headings found; review the page outline.`);
  if(!canonical)add('canonical_missing','Missing canonical URL','Check whether this page needs an explicit canonical link.');
  const noAlt=images.filter(a=>!/(^|\s)alt\s*=\s*(["'][^"']*["']|[^\s>]+)/i.test(a)).length;
  if(noAlt)add('image_alt','Images missing alt attributes',`${noAlt} of ${images.length} images have no alt attribute.`);
  return {url,status,title,titleLength:title.length,description,descriptionLength:description.length,h1:h1.length,images:images.length,internalLinks:linksFrom(html,url),issues};
}
async function robotsAndSitemaps() {
  const robotsRes=await fetchText(`${BASE}/robots.txt`).catch(()=>null);
  const robots=robotsRes?.ok ? await robotsRes.text() : '';
  const maps=[...robots.matchAll(/^\s*Sitemap:\s*(\S+)/gim)].map(m=>m[1]);
  if(!maps.length) maps.push(`${BASE}/sitemap.xml`);
  const urls=[];
  for(const map of maps.slice(0,5)) {
    try { const r=await fetchText(map); if(!r.ok)continue; const body=await r.text(); for(const m of body.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)) { try {const u=new URL(cleanText(m[1])); if(u.hostname===HOST && /^https?:$/.test(u.protocol)){u.hash='';urls.push(u.href)}}catch{} } } catch {}
  }
  const disallowed=[]; let active=false;
  for(const line of robots.split(/\r?\n/)) { if(/^\s*User-agent:\s*\*/i.test(line))active=true; else if(/^\s*User-agent:/i.test(line))active=false; else if(active){const m=line.match(/^\s*Disallow:\s*(\S+)/i);if(m)disallowed.push(m[1]);} }
  return {urls,disallowed};
}
function isDisallowed(path, rules) { return rules.some(rule=>rule!=='/' && path.startsWith(rule)); }
async function crawl() {
  const {urls:sitemap,disallowed}=await robotsAndSitemaps();
  const queue=[`${BASE}/`,...sitemap], seen=new Set(), pages=[], issues=[];
  let robotsSkipped=0;
  while(queue.length && pages.length<MAX_PAGES) {
    const batch=[];
    while(queue.length&&batch.length<4&&pages.length+batch.length<MAX_PAGES) {
      const candidate=queue.shift();if(seen.has(candidate))continue;seen.add(candidate);
      const parsed=new URL(candidate);if(isDisallowed(parsed.pathname,disallowed)){robotsSkipped++;continue;}batch.push(candidate);
    }
    const results=await Promise.all(batch.map(async url=>{
      try {
        const response=await fetchText(url,10000);const type=response.headers.get('content-type')||'';
        if(!type.includes('text/html'))return null;
        const body=(await response.text()).slice(0,1500000);
        return parsePage(body,url,response.status);
      } catch(error) { return {url,status:0,title:'',issues:[{code:'fetch_error',label:'Page could not be fetched',detail:error.name==='AbortError'?'Request timed out':'Network or TLS error',url}],internalLinks:[]}; }
    }));
    for(const page of results.filter(Boolean)) {
      pages.push(page);issues.push(...page.issues);
      for(const linked of page.internalLinks)if(!seen.has(linked)&&queue.length<200)queue.push(linked);
    }
  }
  const byTitle=new Map(); for(const p of pages)if(p.title){const k=p.title.toLowerCase();byTitle.set(k,[...(byTitle.get(k)||[]),p]);}
  for(const matches of byTitle.values())if(matches.length>1)for(const p of matches)issues.push({code:'duplicate_title',label:'Duplicate page title',detail:`Same title appears on ${matches.length} crawled pages.`,url:p.url});
  return {site:BASE,pagesChecked:pages.length,issuesCount:issues.length,issues,pages:pages.map(({internalLinks,...p})=>({...p,internalLinkCount:internalLinks?.length||0})),robotsSkipped,sitemapPages:sitemap.length,maxPages:MAX_PAGES,checkedAt:new Date().toISOString()};
}
async function getAudit(force=false) {
  if(!force) {
    try { const saved=JSON.parse(await readFile(AUDIT_CACHE_FILE,'utf8')); if(saved.maxPages===MAX_PAGES&&Date.now()-Date.parse(saved.checkedAt)<12*60*60*1000)return {...saved,cached:true}; } catch {}
  }
  if(auditPromise)return auditPromise;
  auditPromise=crawl().then(async data=>{await writeFile(AUDIT_CACHE_FILE,JSON.stringify(data),'utf8');return data;}).finally(()=>{auditPromise=null;});
  return auditPromise;
}
function dfsAuth() { const user=process.env.DATAFORSEO_LOGIN, pass=process.env.DATAFORSEO_PASSWORD; if(!user||!pass)return null; return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`; }
async function dfs(path,task) {
  const response=await fetch(`https://api.dataforseo.com/v3/${path}`,{method:'POST',headers:{authorization:dfsAuth(),'content-type':'application/json'},body:JSON.stringify([task]),signal:AbortSignal.timeout(25000)});
  const data=await response.json(); if(!response.ok||data.status_code>=40000||data.tasks?.[0]?.status_code>=40000)throw new Error(data.tasks?.[0]?.status_message||data.status_message||`DataForSEO HTTP ${response.status}`);
  return data.tasks?.[0]?.result?.[0]||{};
}
async function estimates() {
  const auth=dfsAuth(); if(!auth)return {configured:false,message:'DataForSEO is not configured. Add your API login and password to .env.',checkedAt:new Date().toISOString()};
  const key='dfs-estimates', previous=cache.get(key); if(previous&&Date.now()-previous.time<12*60*60*1000)return {...previous.value,cached:true};
  const results=await Promise.allSettled([
    dfs('dataforseo_labs/google/domain_rank_overview/live',{target:'winntus.com',location_code:2356,language_code:'en'}),
    dfs('dataforseo_labs/google/ranked_keywords/live',{target:'winntus.com',location_code:2356,language_code:'en',limit:20,order_by:['keyword_data.keyword_info.search_volume,desc']}),
    dfs('backlinks/summary/live',{target:'winntus.com',include_subdomains:true,backlinks_status_type:'live'})
  ]);
  const overview=results[0].status==='fulfilled'?results[0].value:null;
  const ranked=results[1].status==='fulfilled'?results[1].value:null;
  const backlinks=results[2].status==='fulfilled'?results[2].value:null;
  const organic=overview?.items?.[0]?.metrics?.organic || overview?.metrics?.organic || {};
  const rankItems=ranked?.items || [];
  const value={configured:true,checkedAt:new Date().toISOString(),location:'India',language:'English',traffic:organic.etv??null,keywordCount:organic.count??overview?.items?.[0]?.metrics?.organic?.count??null,
    backlinks:backlinks?.items?.[0]?.backlinks??backlinks?.backlinks??null,referringDomains:backlinks?.items?.[0]?.referring_domains??backlinks?.referring_domains??null,
    keywords:rankItems.slice(0,20).map(item=>({keyword:item.keyword_data?.keyword||item.keyword,position:item.rank_group??item.ranked_serp_element?.serp_item?.rank_group??null,volume:item.keyword_data?.keyword_info?.search_volume??null,traffic:item.ranked_serp_element?.serp_item?.etv??item.etv??null,url:item.ranked_serp_element?.serp_item?.url??null})),
    errors:results.map((r,i)=>r.status==='rejected'?['rank overview','ranked keywords','backlinks'][i]+': '+r.reason.message:null).filter(Boolean)};
  cache.set(key,{time:Date.now(),value}); return value;
}
async function pagespeed() {
  const key='pagespeed',previous=cache.get(key); if(previous&&Date.now()-previous.time<6*60*60*1000)return {...previous.value,cached:true};
  const endpoint=new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed'); endpoint.searchParams.set('url',`${BASE}/`); endpoint.searchParams.set('strategy','mobile'); endpoint.searchParams.append('category','performance');
  if(process.env.PAGESPEED_API_KEY)endpoint.searchParams.set('key',process.env.PAGESPEED_API_KEY);
  const r=await fetch(endpoint,{signal:AbortSignal.timeout(35000)}); const data=await r.json();
  if(!r.ok)throw new Error(data.error?.message||`PageSpeed HTTP ${r.status}`);
  const audits=data.lighthouseResult?.audits||{}; const perf=data.lighthouseResult?.categories?.performance;
  const value={score:perf?.score==null?null:Math.round(perf.score*100),checkedAt:new Date().toISOString(),lcp:audits['largest-contentful-paint']?.displayValue||null,cls:audits['cumulative-layout-shift']?.displayValue||null,blocking:audits['render-blocking-resources']?.displayValue||null,unusedJs:audits['unused-javascript']?.displayValue||null,unusedImages:audits['modern-image-formats']?.displayValue||null};
  cache.set(key,{time:Date.now(),value});return value;
}

createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  try {
    if(req.method==='GET'&&url.pathname==='/api/status')return send(res,200,{site:BASE,dataForSeoConfigured:Boolean(dfsAuth()),pagespeedKeyConfigured:Boolean(process.env.PAGESPEED_API_KEY),checkedAt:new Date().toISOString()});
    if(req.method==='POST'&&url.pathname==='/api/refresh') {
      const [seo,psi]=await Promise.allSettled([estimates(),pagespeed()]);
      return send(res,200,{estimates:seo.status==='fulfilled'?seo.value:{error:seo.reason.message},pagespeed:psi.status==='fulfilled'?psi.value:{error:psi.reason.message},refreshedAt:new Date().toISOString()});
    }
    if((req.method==='GET'||req.method==='POST')&&url.pathname==='/api/audit')return send(res,200,await getAudit(req.method==='POST'));
    if(req.method==='GET') {
      const requested=resolve(ROOT,`.${decodeURIComponent(url.pathname)}`);
      if(requested!==ROOT&&!requested.startsWith(ROOT+sep))return send(res,403,{error:'Forbidden'});
      let path=requested;if(url.pathname==='/')path=resolve(ROOT,'index.html');
      if(!['index.html','styles.css','app.js','README.md','snapshot.json'].includes(path.slice(ROOT.length+1)))return send(res,404,{error:'Not found'});
      try { await access(path); const body=await readFile(path);res.writeHead(200,{'content-type':mime[extname(path)]||'application/octet-stream'});return res.end(body); }
      catch { return send(res,404,{error:'Not found'}); }
    }
    return send(res,404,{error:'Not found'});
  } catch(error) { return send(res,500,{error:error.message||'Unexpected error'}); }
}).listen(PORT,'127.0.0.1',()=>console.log(`Winntus SEO Monitor running at http://127.0.0.1:${PORT}`));
