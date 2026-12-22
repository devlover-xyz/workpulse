// Builds the website's documentation pages from docs/*.md, so the docs on GitHub and on the website
// never drift apart. Run from the repository root after installing marked:
//   npm i --no-save marked@15 && node site/build-docs.mjs
// Writes site/docs/index.html, site/docs/<page>/index.html and site/sitemap.xml.
import fs from 'node:fs';
import path from 'node:path';
import { Marked } from 'marked';

const SITE = 'https://amanahcodeworks.github.io/workpulse/';
const REPO = 'https://github.com/amanahcodeworks/workpulse';
const PAGES = [
  { file: 'installation.md', slug: 'installation', title: 'Install the WorkPulse server', nav: 'Installation',
    description: 'Install the open-source WorkPulse time tracker on your own server with Docker, Docker Compose or Bun: MySQL, HTTPS with Nginx, backups and upgrades.' },
  { file: 'desktop-app.md', slug: 'desktop-app', title: 'Install the WorkPulse macOS app', nav: 'Desktop app',
    description: 'Build, sign and install the native WorkPulse menu bar time tracker for macOS, grant permissions, and publish signed automatic updates for your team.' },
  { file: 'configuration.md', slug: 'configuration', title: 'Configure WorkPulse', nav: 'Configuration',
    description: 'WorkPulse environment variables, organization settings for screenshots, blur, idle time and approvals, roles, and self-hosted video meetings with LiveKit.' },
];
const today = new Date().toISOString().slice(0, 10);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Same anchors as GitHub, so #links work on both.
const slugify = (text) => text.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');

function link(href) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [file, hash = ''] = href.split('#');
  const page = PAGES.find((p) => p.file === file);
  if (page) return `../${page.slug}/${hash ? '#' + hash : ''}`;
  // Anything else in the repository (README, LICENSE, source files) links to GitHub.
  return `${REPO}/blob/main/${path.posix.normalize('docs/' + file)}${hash ? '#' + hash : ''}`;
}

function render(md) {
  const toc = [];
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const id = slugify(html);
        if (depth === 2) toc.push({ id, text: html.replace(/<[^>]+>/g, '') });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${html}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        return `<a href="${esc(link(href))}"${title ? ` title="${esc(title)}"` : ''}>${text}</a>`;
      },
      table(token) {
        // Wrap tables so they scroll on small screens.
        const head = token.header.map((c) => `<th>${this.parser.parseInline(c.tokens)}</th>`).join('');
        const rows = token.rows.map((r) => `<tr>${r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join('')}</tr>`).join('\n');
        return `<div class="tablewrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });
  // The page's own list of contents is replaced by the sidebar.
  const body = marked.parse(md.replace(/^# .*\n/, '').replace(/^(- \[.*\]\(#.*\)\n)+/m, ''));
  return { body, toc };
}

function page({ title, description, canonical, crumbs, content, active, toc = [] }) {
  const up = active === '' ? '' : '../';          // from this page to site/docs/
  const home = active === '' ? '../' : '../../';    // from this page to the site root
  const nav = [{ slug: '', nav: 'Overview' }, ...PAGES]
    .map((p) => `<a href="${up}${p.slug ? p.slug + '/' : ''}"${p.slug === active ? ' aria-current="page"' : ''}>${p.nav}</a>`)
    .join('').replace('href=""', 'href="./"');
  const file = PAGES.find((p) => p.slug === active)?.file;
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url })),
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · WorkPulse docs</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index, follow">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="WorkPulse">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${SITE}og.png">
<meta property="og:url" content="${canonical}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0c0a1d">
<link rel="icon" href="${home}img/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${up}docs.css">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>
<body>
<nav class="top"><div class="in">
  <a class="logo" href="${home}"><img src="${home}img/icon.svg" alt="" width="26" height="26">WorkPulse</a>
  <span class="crumb">Docs</span>
  <a class="gh" href="${REPO}">GitHub</a>
</div></nav>
<div class="layout">
  <aside>
    <div class="side">${nav}</div>
    ${toc.length ? `<div class="toc"><b>On this page</b>${toc.map((t) => `<a href="#${t.id}">${esc(t.text)}</a>`).join('')}</div>` : ''}
  </aside>
  <main>
${content}
${file ? `    <p class="edit"><a href="${REPO}/edit/main/docs/${file}">Edit this page on GitHub</a></p>` : ''}
  </main>
</div>
<footer>WorkPulse · MIT License · <a href="${REPO}">GitHub</a> · <a href="${REPO}/issues">Issues</a></footer>
</body>
</html>
`;
}

const root = process.cwd();
const out = path.join(root, 'site/docs');
fs.mkdirSync(out, { recursive: true });

for (const p of PAGES) {
  const md = fs.readFileSync(path.join(root, 'docs', p.file), 'utf8');
  const { body, toc } = render(md);
  const canonical = `${SITE}docs/${p.slug}/`;
  fs.mkdirSync(path.join(out, p.slug), { recursive: true });
  fs.writeFileSync(path.join(out, p.slug, 'index.html'), page({
    title: p.title, description: p.description, canonical, active: p.slug, toc,
    crumbs: [['WorkPulse', SITE], ['Docs', `${SITE}docs/`], [p.nav, canonical]],
    content: `<h1>${esc(p.title)}</h1>\n${body}`,
  }));
}

const cards = PAGES.map((p) => `<a class="card" href="${p.slug}/"><b>${p.nav}</b><span>${esc(p.description)}</span></a>`).join('\n');
fs.writeFileSync(path.join(out, 'index.html'), page({
  title: 'Documentation',
  description: 'How to install, configure and run WorkPulse, the open-source self-hosted time tracker: server, macOS app, settings and meetings.',
  canonical: `${SITE}docs/`,
  active: '',
  crumbs: [['WorkPulse', SITE], ['Docs', `${SITE}docs/`]],
  content: `<h1>WorkPulse documentation</h1>
<p class="lead">WorkPulse is a server that you host once for your team, plus a macOS menu bar app for each person who tracks time. Start with the server.</p>
<div class="cards">${cards}</div>
<h2 id="quick-start">Quick start</h2>
<pre><code>docker run -d --name workpulse -p 4000:4000 \\
  -e JWT_SECRET="$(openssl rand -hex 32)" \\
  -v workpulse-data:/data ghcr.io/amanahcodeworks/workpulse</code></pre>
<p>Open <code>http://localhost:4000</code>, choose <b>Create a workspace</b>, add projects and members, then install the <a href="desktop-app/">desktop app</a>.</p>`,
}));

const urls = ['', 'docs/', ...PAGES.map((p) => `docs/${p.slug}/`)];
fs.writeFileSync(path.join(root, 'site/sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url>\n    <loc>${SITE}${u}</loc>\n    <lastmod>${today}</lastmod>\n    <priority>${u ? '0.8' : '1.0'}</priority>\n  </url>`).join('\n')}
</urlset>
`);
console.log(`Docs: ${PAGES.length + 1} pages written to site/docs, sitemap updated.`);
