// @ts-check
// Clashy docs (docs.clashy.fun): Starlight + MDX. Agent access: /llms.txt, /llms-full.txt, /llms-small.txt
// (starlight-llms-txt), every page as raw Markdown at <page>.md (src/pages/[...slug].md.ts), the program IDL at
// /idl/clashy.json.
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightLlmsTxt from 'starlight-llms-txt';
import mermaid from 'astro-mermaid';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = (label, directory, collapsed = false) => ({ label, collapsed, items: [{ autogenerate: { directory } }] });

// The page index for llms.txt: every page's title, its Markdown URL and description, in sidebar order.
const SECTIONS = { start: 'Start here', game: 'The game', architecture: 'Architecture', magicblock: 'MagicBlock', trading: 'Trading and routing', infrastructure: 'Infrastructure', business: 'Business', trust: 'Trust and safety', agents: 'For AI agents', reference: 'Reference' };
const DOCS = fileURLToPath(new URL('./src/content/docs/', import.meta.url));
const fm = (text, key) => text.match(new RegExp(`^${key}:\\s*"?(.*?)"?\\s*$`, 'm'))?.[1] ?? '';
const pageIndex = Object.keys(SECTIONS).filter((s) => existsSync(join(DOCS, s))).map((s) => {
  const pages = readdirSync(join(DOCS, s)).filter((f) => /\.mdx?$/.test(f)).map((f) => {
    const t = readFileSync(join(DOCS, s, f), 'utf8');
    return { slug: `${s}/${f.replace(/\.mdx?$/, '')}`, title: fm(t, 'title'), description: fm(t, 'description'), order: Number(fm(t, '  order') || 99) };
  }).sort((a, b) => a.order - b.order);
  return `### ${SECTIONS[s]}\n\n` + pages.map((p) => `- [${p.title}](https://docs.clashy.fun/${p.slug}.md): ${p.description}`).join('\n');
}).join('\n\n');

export default defineConfig({
  site: 'https://docs.clashy.fun',
  integrations: [
    mermaid({ theme: 'dark', autoTheme: true }),
    starlight({
      title: 'Clashy Docs',
      description: 'How Clashy works: PvP trading rounds on Solana and MagicBlock, live on Solana devnet with test USDC; perps clashes price off Phoenix's live mainnet book.',
      logo: { dark: './src/assets/wordmark-white.svg', light: './src/assets/wordmark-black.svg', alt: 'Clashy', replacesTitle: true },
      favicon: '/favicon.svg',
      customCss: ['./src/styles/clashy.css'],
      head: [
        { tag: 'link', attrs: { rel: 'preconnect', href: 'https://fonts.googleapis.com' } },
        { tag: 'link', attrs: { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Readex+Pro:wght@500;600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap' } },
        { tag: 'link', attrs: { rel: 'alternate', type: 'text/plain', title: 'LLM index', href: '/llms.txt' } },
        { tag: 'meta', attrs: { property: 'og:image', content: 'https://docs.clashy.fun/og.png' } },
      ],
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/nickthelegend/clashy' },
        { icon: 'x.com', label: 'X', href: 'https://x.com/clashyfun' },
        { icon: 'telegram', label: 'Telegram', href: 'https://t.me/clashyfun' },
      ],
      editLink: { baseUrl: 'https://github.com/nickthelegend/clashy/edit/main/docs-site/' },
      lastUpdated: true,
      components: { PageTitle: './src/components/PageTitle.astro' },
      sidebar: [
        dir('Start here', 'start'),
        dir('The game', 'game'),
        dir('Architecture', 'architecture'),
        dir('MagicBlock', 'magicblock'),
        dir('Trading and routing', 'trading'),
        dir('Infrastructure', 'infrastructure', true),
        dir('Business', 'business', true),
        dir('Trust and safety', 'trust', true),
        dir('For AI agents', 'agents'),
        dir('Reference', 'reference', true),
      ],
      plugins: [
        starlightLlmsTxt({
          projectName: 'Clashy',
          description: 'Clashy is a PvP trading game on Solana. Two players or squads call the same coin; rounds run on MagicBlock Ephemeral Rollups (VRF coin rolls, TEE-sealed picks, cranks, Magic Actions) and settle in USDC escrow on Solana, and every call routes to a real Solana venue (Phoenix perps, Jupiter spot and Prediction, Pacifica). Today it runs on Solana devnet with test USDC; it has no token.',
          details: `Every page is also served as plain Markdown: append .md to its URL (for example https://docs.clashy.fun/architecture/overview.md). The program IDL is at https://docs.clashy.fun/idl/clashy.json.\n\n## Pages\n\n${pageIndex}`,
        }),
      ],
    }),
  ],
});
