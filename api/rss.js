import { fetchPublishedPosts, SITE_URL } from './_notion.js';

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export default async function handler(req, res) {
  try {
    const posts = (await fetchPublishedPosts()).slice(0, 20);

    const items = posts.map(post => {
      const link = `${SITE_URL}${post.url}`;
      const pubDate = post.publishDate ? new Date(post.publishDate).toUTCString() : '';

      return `
    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="false">${escapeXml(post.id)}</guid>
      <description>${escapeXml(post.summary)}</description>
      ${pubDate ? `<pubDate>${pubDate}</pubDate>` : ''}
      ${post.coverImage ? `<enclosure url="${escapeXml(encodeURI(decodeURI(post.coverImage)))}" type="image/webp" length="0" />` : ''}
    </item>`;
    }).join('');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Design Lens f/1.21</title>
    <link>${SITE_URL}/blog</link>
    <atom:link href="${SITE_URL}/api/rss" rel="self" type="application/rss+xml" />
    <description>設計觀點、美感生活與展覽紀錄</description>
    <language>zh-TW</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>`;

    res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
    res.setHeader('Cache-Control', 's-maxage=3600');
    res.status(200).send(xml);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
}
