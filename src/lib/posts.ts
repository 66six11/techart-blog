import { getCollection } from 'astro:content';

export async function getPosts() {
  const posts = await getCollection('posts');
  return posts.sort((a, b) => b.data.published.getTime() - a.data.published.getTime());
}

export function postUrl(id: string) {
  return `/posts/${id}/`;
}

export function postDate(date: Date) {
  return date.toISOString().slice(0, 10);
}
