// 共用的 Notion 讀取邏輯（檔名開頭底線 → Vercel 不會把它當成 API 路由）
const NOTION_TOKEN = process.env.NOTION_TOKEN;
const DATABASE_ID = process.env.NOTION_DATABASE_ID;

export const SITE_URL = 'https://www.amiistudio.com';

const NOTION_HEADERS = {
  'Authorization': `Bearer ${NOTION_TOKEN}`,
  'Notion-Version': '2022-06-28',
};

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Notion 文字顏色／底色（例如 "blue"、"blue_background"）→ CSS class（n-blue、n-blue-bg），色票定義在 blog.html
const NOTION_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];

function colorClass(color) {
  if (!color || color === 'default') return '';
  const [name, bg] = String(color).split('_');
  if (!NOTION_COLORS.includes(name)) return '';
  return bg === 'background' ? `n-${name}-bg` : `n-${name}`;
}

// 區塊（段落、標題、清單、引言）整段設定的顏色
function blockClassAttr(value) {
  const cls = colorClass(value?.color);
  return cls ? ` class="${cls}"` : '';
}

function richTextToHtml(richText = []) {
  return richText.map(rt => {
    // Notion 段落內換行（Shift+Enter）是 \n，網頁要轉成 <br> 才會斷行
    let text = escapeHtml(rt.plain_text || '').replace(/\r?\n/g, '<br>');
    const ann = rt.annotations || {};
    const cls = colorClass(ann.color);
    // 顏色包在最內層，粗體等樣式才不會把顏色蓋掉
    if (cls) text = `<span class="${cls}">${text}</span>`;
    if (ann.code) text = `<code>${text}</code>`;
    if (ann.bold) text = `<strong>${text}</strong>`;
    if (ann.italic) text = `<em>${text}</em>`;
    if (ann.strikethrough) text = `<del>${text}</del>`;
    if (ann.underline) text = `<u>${text}</u>`;
    if (rt.href) {
      // 連結也掛同一個顏色 class，底線才會跟文字同色
      const linkCls = cls && !cls.endsWith('-bg') ? ` class="${cls}"` : '';
      text = `<a href="${escapeHtml(rt.href).replace(/"/g, '&quot;')}"${linkCls} target="_blank" rel="noopener noreferrer">${text}</a>`;
    }
    return text;
  }).join('');
}

async function fetchBlockChildren(blockId) {
  let blocks = [];
  let cursor;
  do {
    const url = new URL(`https://api.notion.com/v1/blocks/${blockId}/children`);
    url.searchParams.set('page_size', '100');
    if (cursor) url.searchParams.set('start_cursor', cursor);

    const res = await fetch(url, { headers: NOTION_HEADERS });
    const data = await res.json();
    blocks = blocks.concat(data.results || []);
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);
  return blocks;
}

async function blocksToHtml(blocks) {
  const htmlParts = [];
  let listBuffer = [];
  let listType = null;

  const flushList = () => {
    if (listBuffer.length) {
      htmlParts.push(`<${listType}>${listBuffer.join('')}</${listType}>`);
      listBuffer = [];
      listType = null;
    }
  };

  for (const block of blocks) {
    const type = block.type;
    const value = block[type] || {};
    const text = richTextToHtml(value.rich_text);

    let childrenHtml = '';
    if (block.has_children) {
      const children = await fetchBlockChildren(block.id);
      childrenHtml = await blocksToHtml(children);
    }

    if (type === 'bulleted_list_item' || type === 'numbered_list_item') {
      const tag = type === 'bulleted_list_item' ? 'ul' : 'ol';
      if (listType !== tag) {
        flushList();
        listType = tag;
      }
      listBuffer.push(`<li${blockClassAttr(value)}>${text}${childrenHtml}</li>`);
      continue;
    }

    flushList();

    switch (type) {
      case 'paragraph':
        htmlParts.push(`<p${blockClassAttr(value)}>${text}</p>${childrenHtml}`);
        break;
      case 'heading_1':
        htmlParts.push(`<h1${blockClassAttr(value)}>${text}</h1>`);
        break;
      case 'heading_2':
        htmlParts.push(`<h2${blockClassAttr(value)}>${text}</h2>`);
        break;
      case 'heading_3':
        htmlParts.push(`<h3${blockClassAttr(value)}>${text}</h3>`);
        break;
      case 'quote':
        htmlParts.push(`<blockquote${blockClassAttr(value)}>${text}${childrenHtml}</blockquote>`);
        break;
      case 'code':
        htmlParts.push(`<pre><code>${escapeHtml((value.rich_text || []).map(rt => rt.plain_text).join(''))}</code></pre>`);
        break;
      case 'image': {
        const src = value.type === 'external' ? value.external?.url : value.file?.url;
        const caption = richTextToHtml(value.caption);
        htmlParts.push(`<figure><img src="${src}" alt="${caption.replace(/<[^>]+>/g, '')}" />${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`);
        break;
      }
      case 'divider':
        htmlParts.push('<hr />');
        break;
      case 'to_do': {
        const checked = value.checked ? 'checked' : '';
        htmlParts.push(`<p><input type="checkbox" disabled ${checked} /> ${text}</p>`);
        break;
      }
      case 'callout': {
        const icon = value.icon?.emoji
          ? `<span class="callout-icon">${value.icon.emoji}</span>`
          : (value.icon?.type === 'external' || value.icon?.type === 'file')
            ? `<span class="callout-icon"><img src="${value.icon.external?.url || value.icon.file?.url}" alt="" /></span>`
            : '';
        htmlParts.push(`<div class="callout">${icon}<div class="callout-content">${text}${childrenHtml}</div></div>`);
        break;
      }
      default:
        if (text) htmlParts.push(`<p>${text}</p>`);
        break;
    }
  }

  flushList();
  return htmlParts.join('');
}

export async function getPostContent(pageId) {
  const blocks = await fetchBlockChildren(pageId);
  return blocksToHtml(blocks);
}

// Notion「封面焦點」選項 → CSS object-position（未設定或未知選項 = 置中）
const COVER_FOCUS_POSITIONS = {
  '上': '50% 0%',
  '偏上': '50% 25%',
  '中': '50% 50%',
  '偏下': '50% 75%',
  '下': '50% 100%',
  '左': '0% 50%',
  '右': '100% 50%',
};

/* ── 網址代稱 ── */

// Notion 頁面 ID 統一成 32 碼小寫、不含連字號
export function compactId(id) {
  return String(id || '').replace(/-/g, '').toLowerCase();
}

// 「網址代稱」整理：去頭尾空白、空白轉連字號、拿掉 / ? # 等會破壞網址的字元
export function normalizeSlug(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[\/?#%\\]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function mapPost(page) {
  const props = page.properties;
  const slug = normalizeSlug(props['網址代稱']?.rich_text?.map(t => t.plain_text).join('')) || compactId(page.id);
  return {
    id: page.id,
    slug,
    url: `/blog/${encodeURIComponent(slug)}`,
    title: props['標題']?.title?.map(t => t.plain_text).join('') || '',
    summary: props['摘要']?.rich_text?.map(t => t.plain_text).join('') || '',
    mainTag: props['主標籤']?.select?.name || '',
    subTags: props['次標籤']?.multi_select?.map(t => t.name) || [],
    publishDate: props['發布日期']?.date?.start || '',
    coverImage: props['封面圖']?.url || '',
    coverPosition: COVER_FOCUS_POSITIONS[props['封面焦點']?.select?.name] || '50% 50%',
    status: props['狀態']?.status?.name || '',
  };
}

// 所有「已發布」文章，依發布日期新到舊
export async function fetchPublishedPosts() {
  let results = [];
  let cursor;
  do {
    const response = await fetch(`https://api.notion.com/v1/databases/${DATABASE_ID}/query`, {
      method: 'POST',
      headers: { ...NOTION_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filter: { property: '狀態', status: { equals: '已發布' } },
        sorts: [{ property: '發布日期', direction: 'descending' }],
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || `Notion HTTP ${response.status}`);
    results = results.concat(data.results || []);
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);
  return results.map(mapPost);
}
