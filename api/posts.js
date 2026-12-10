import { fetchPublishedPosts, getPostContent } from './_notion.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');

  const { id } = req.query || {};

  try {
    if (id) {
      const content = await getPostContent(id);
      res.status(200).json({ id, content });
      return;
    }

    const posts = await fetchPublishedPosts();
    res.status(200).json({ posts });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
}
