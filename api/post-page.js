// /blog/{slug} → 這支函式（見 vercel.json rewrites）
// 讀 blog.html，換上該篇文章的 <title>、description、Open Graph，並把文章資料塞進頁面，
// 讓 FB／LINE 爬蟲（不跑 JS）也能讀到正確標題與封面。
import fs from 'fs';
import path from 'path';
import { fetchPublishedPosts, getPostContent, compactId, escapeHtml, SITE_URL } from './_notion.js';

const SITE_NAME = 'Amii Studio';
const META_START = '<!-- META:START -->';
const META_END = '<!-- META:END -->';

let templateCache;
function getTemplate() {
  if (!templateCache) {
    templateCache = fs.readFileSync(path.join(process.cwd(), 'blog.html'), 'utf8');
  }
  return templateCache;
}

function attr(text) {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

// 封面圖網址可能含中文資料夾名稱，og:image 需要編碼過的網址
function absoluteUrl(url) {
  if (!url) return '';
  try {
    return new URL(encodeURI(decodeURI(url)), SITE_URL).href;
  } catch {
    return url;
  }
}

function plainText(html) {
  // 去掉標籤後把實體還原成文字，之後 attr() 會再統一跳脫一次
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text, max) {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : text;
}

function buildMeta(post, description) {
  const pageTitle = `${post.title} — ${SITE_NAME}`;
  const url = `${SITE_URL}${post.url}`;
  const image = absoluteUrl(post.coverImage);
  return [
    `<title>${escapeHtml(pageTitle)}</title>`,
    `<meta name="description" content="${attr(description)}">`,
    `<link rel="canonical" href="${attr(url)}">`,
    `<meta property="og:type" content="article">`,
    `<meta property="og:site_name" content="${attr(SITE_NAME)}">`,
    `<meta property="og:locale" content="zh_TW">`,
    `<meta property="og:title" content="${attr(post.title)}">`,
    `<meta property="og:description" content="${attr(description)}">`,
    `<meta property="og:url" content="${attr(url)}">`,
    image ? `<meta property="og:image" content="${attr(image)}">` : '',
    image ? `<meta property="og:image:alt" content="${attr(post.title)}">` : '',
    post.publishDate ? `<meta property="article:published_time" content="${attr(post.publishDate)}">` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${attr(post.title)}">`,
    `<meta name="twitter:description" content="${attr(description)}">`,
    image ? `<meta name="twitter:image" content="${attr(image)}">` : '',
  ].filter(Boolean).join('\n  ');
}

function replaceMeta(html, meta) {
  const start = html.indexOf(META_START);
  const end = html.indexOf(META_END);
  if (start === -1 || end === -1) return html.replace('</head>', `${meta}\n</head>`);
  return html.slice(0, start + META_START.length) + '\n  ' + meta + '\n  ' + html.slice(end);
}

// JSON 放進 <script> 時避免 </script> 提早結束
function safeJson(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function redirect(res, status, location) {
  res.setHeader('Location', location);
  res.setHeader('Cache-Control', status === 301 ? 's-maxage=3600' : 'no-store');
  res.status(status).end();
}

function decodeSlug(raw) {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

export default async function handler(req, res) {
  const query = req.query || {};
  const requested = decodeSlug(String(query.slug || '')).trim();

  try {
    const posts = await fetchPublishedPosts();

    // 1. 網址代稱（或沒填代稱時的頁面 ID）完全相符
    let post = posts.find(p => p.slug === requested);
    let status = 200;

    // 2. 用 Notion 頁面 ID（含或不含連字號）找 → 301 到正式網址（舊 RSS 連結、改過代稱的文章）
    if (!post) {
      const byId = posts.find(p => compactId(p.id) === compactId(requested));
      if (byId) return redirect(res, 301, byId.url);
    }

    // 3. 舊版首頁連結 blog.html?id=0/1/2（列表順序）→ 302，順序會隨新文章變動所以不設永久
    if (!post && /^\d+$/.test(requested) && posts[Number(requested)]) {
      return redirect(res, 302, posts[Number(requested)].url);
    }

    // 帶著舊的 ?id= 參數進來 → 轉到乾淨的網址
    if (post && query.id !== undefined) return redirect(res, 301, post.url);

    let html = getTemplate();

    if (!post) {
      status = 404;
      html = replaceMeta(html, `<title>找不到這篇文章 — ${SITE_NAME}</title>\n  <meta name="robots" content="noindex">`);
    } else {
      const content = await getPostContent(post.id);
      const description = truncate(post.summary || plainText(content), 120);
      html = replaceMeta(html, buildMeta(post, description));

      // 內文直接放進 HTML（搜尋引擎可讀；前端也不用再抓一次）
      html = html
        .replace('<h1 class="article-title" id="article-title">文章標題</h1>',
                 `<h1 class="article-title" id="article-title">${escapeHtml(post.title)}</h1>`)
        .replace('<div class="article-body" id="article-body"></div>',
                 `<div class="article-body" id="article-body">${content}</div>`)
        .replace('</head>', `<script>window.__POST__ = ${safeJson({ ...post, content })};</script>\n</head>`);
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Notion 內文圖片網址約 1 小時過期，快取不要太久
    res.setHeader('Cache-Control', status === 200 ? 's-maxage=300, stale-while-revalidate=600' : 'no-store');
    res.status(status).send(html);
  } catch (error) {
    console.error(error);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.status(500).send('文章載入失敗，請稍後再試');
  }
}
