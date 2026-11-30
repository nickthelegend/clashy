// Every docs page as plain Markdown, for AI agents and anyone who wants the source: /<page>.md (the home page is
// /index.md). Built as static files. The MDX source is turned into plain Markdown: imports and comments are dropped,
// and Starlight components become ordinary Markdown (asides → quotes, link cards → links, steps and tabs → text).
import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection } from 'astro:content';

export const getStaticPaths: GetStaticPaths = async () => {
  const docs = await getCollection('docs');
  return docs.map((entry) => ({ params: { slug: entry.id === 'index' ? 'index' : entry.id }, props: { entry } }));
};

const attr = (tag: string, name: string) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? '';

export function toMarkdown(mdx: string): string {
  let s = mdx
    .replace(/^import\s.+?;?\s*$/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  // asides → block quotes
  s = s.replace(/<Aside([^>]*)>([\s\S]*?)<\/Aside>/g, (_, a: string, body: string) => {
    const kind = attr(a, 'type') || 'note';
    const title = attr(a, 'title');
    const head = `**${kind[0].toUpperCase()}${kind.slice(1)}${title ? `: ${title}` : ''}**`;
    return `${[head, ...body.trim().split('\n')].map((l) => `> ${l}`.trimEnd()).join('\n')}\n`;
  });
  s = s.replace(/<LinkCard([^>]*)\/>/g, (_, a: string) => `- [${attr(a, 'title')}](${attr(a, 'href')})${attr(a, 'description') ? `: ${attr(a, 'description')}` : ''}`);
  s = s.replace(/<Card([^>]*)>/g, (_, a: string) => `**${attr(a, 'title')}**\n`).replace(/<\/Card>/g, '');
  s = s.replace(/<TabItem([^>]*)>/g, (_, a: string) => `**${attr(a, 'label')}**\n`).replace(/<\/TabItem>/g, '');
  s = s.replace(/<Badge([^>]*)\/>/g, (_, a: string) => `[${attr(a, 'text')}]`);
  s = s.replace(/<\/?(Steps|Tabs|CardGrid|FileTree)[^>]*>/g, '');
  return s.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export const GET: APIRoute = ({ props }) => {
  const { entry } = props as { entry: Awaited<ReturnType<typeof getCollection<'docs'>>>[number] };
  const url = `https://docs.clashy.fun/${entry.id === 'index' ? '' : `${entry.id}/`}`;
  const head = `# ${entry.data.title}\n\n${entry.data.description ? `> ${entry.data.description}\n\n` : ''}Source: ${url}\n\n`;
  return new Response(head + toMarkdown(entry.body ?? ''), { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
};
