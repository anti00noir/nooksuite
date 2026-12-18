// Build script: copies the static site into dist/, renders shared chrome and
// data-driven sections into each page, and generates the sitemap, robots file,
// and release feed.
//
// dist/ is a plain static site: no runtime JavaScript required. Point any
// static file server (or host) at dist/.
//
// Pages live in site/*.html and use markers such as:
//
//   <!-- @header -->          shared masthead and navigation
//   <!-- @footer -->          shared footer
//   <!-- @meta -->            canonical, Open Graph, and Twitter tags
//   <!-- @status:nookbin -->  status lamp for one tool
//   <!-- @spec:nookbin -->    specification table
//   <!-- @install:nookbin --> install or build-from-source block
//   <!-- @features:nookbin -->feature list
//   <!-- @limits:nookbin -->  known-limits list
//   <!-- @permissions:nookbin --> permission table
//   <!-- @releases:recent --> recent release notes
//   <!-- @releases:all -->    complete release list
//   <!-- @releases:tool:nookbin --> releases for one tool
//   <!-- @tool-cards -->      home-page tool cards
//   <!-- @stack -->           technology tags
//
// The build fails on an unknown marker or missing data instead of shipping a
// broken page.

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { releases } from './site/data/releases.js';
import { site } from './site/data/site.js';
import { tools } from './site/data/tools.js';

const rootDir = dirname(fileURLToPath(import.meta.url));
const siteDir = join(rootDir, 'site');
const distDir = join(rootDir, 'dist');

const watchMode = process.argv.includes('--watch');

const PAGES = [
  { file: 'index.html', path: '/', priority: '1.0', changefreq: 'weekly' },
  {
    file: 'nookbin.html',
    path: '/nookbin',
    priority: '0.9',
    changefreq: 'monthly',
  },
  {
    file: 'nookedit.html',
    path: '/nookedit',
    priority: '0.9',
    changefreq: 'monthly',
  },
  {
    file: 'engineering.html',
    path: '/engineering',
    priority: '0.7',
    changefreq: 'monthly',
  },
  {
    file: 'releases.html',
    path: '/releases',
    priority: '0.8',
    changefreq: 'weekly',
  },
  {
    file: 'privacy.html',
    path: '/privacy',
    priority: '0.6',
    changefreq: 'yearly',
  },
  { file: '404.html', path: '/404', priority: '0.1', changefreq: 'yearly' },
];

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character],
  );

const escapeXml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&apos;',
      })[character],
  );

const toolById = (id) => {
  const tool = tools.find((item) => item.id === id);
  if (!tool) throw new Error(`Unknown tool "${id}"`);
  return tool;
};

const statusHtml = (tool) =>
  `<span class="status is-${tool.status.tone}"><span class="status-lamp" aria-hidden="true"></span>${escapeHtml(tool.status.label)}</span>`;

const statusLineHtml = (tool) =>
  `<div class="status-item"><span class="status-name">${escapeHtml(tool.name)}</span>${statusHtml(tool)}<span class="status-version">v${escapeHtml(tool.version)}</span></div>`;

function headerHtml(page) {
  const links = site.nav
    .map((item) => {
      const current = page.file === item.href ? ' aria-current="page"' : '';
      return `<a href="${item.href}"${current}>${item.label}</a>`;
    })
    .join('\n          ');

  return `  <header class="site-header">
      <a class="wordmark" href="index.html">NookSuite</a>
      <nav class="site-nav" aria-label="Main">
          ${links}
          <a class="header-link" href="${site.repo}" rel="noreferrer">GitHub</a>
      </nav>
    </header>`;
}

function footerHtml() {
  return `  <footer class="site-footer">
      <p>NookSuite &copy; ${new Date().getFullYear()} &middot; <a href="${site.repo}">GitHub</a> &middot; <a href="releases.html">Releases</a> &middot; <a href="privacy.html">Privacy</a></p>
      <p><a href="${site.licenseUrl}" rel="noreferrer">MIT licensed</a> &middot; Typeface: IBM Plex Mono, <a href="${site.repo}/blob/master/apps/website/site/fonts/OFL.txt" rel="noreferrer">SIL Open Font License</a></p>
    </footer>`;
}

function metaHtml(page, title, description) {
  const url = `${site.url}${page.path === '/' ? '/' : page.path}`;
  return [
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${escapeHtml(site.name)}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<link rel="alternate" type="application/atom+xml" title="NookSuite releases" href="releases.xml" />`,
  ].join('\n    ');
}

function toolCardHtml(tool) {
  return `      <article class="tool-card" id="${tool.id}">
        <div class="tool-head">
          <h3 class="tool-name"><a href="${tool.id}.html">${escapeHtml(tool.name)}</a></h3>
          ${statusHtml(tool)}
        </div>
        <p class="tool-kind">${escapeHtml(tool.kind)} &middot; v${escapeHtml(tool.version)}</p>
        <p class="tool-tagline">${escapeHtml(tool.tagline)}</p>
        <p class="tool-description">${escapeHtml(tool.summary)}</p>
        <p class="tool-targets">${tool.platforms.map(escapeHtml).join(' &middot; ')}</p>
        <p class="tool-actions"><a class="button button-small" href="${tool.id}.html">Details</a><a class="tool-link" href="${tool.links.source}" rel="noreferrer">Source</a></p>
      </article>`;
}

function specHtml(tool) {
  const rows = [
    ['Status', statusHtml(tool)],
    ['Version', `v${escapeHtml(tool.version)}`],
    ['Platforms', tool.platforms.map(escapeHtml).join(' &middot; ')],
    ['Requires', tool.requirements.map(escapeHtml).join(' &middot; ')],
    ['License', `<a href="${site.licenseUrl}" rel="noreferrer">${site.license}</a>`],
    [
      'Source',
      `<a href="${tool.links.source}" rel="noreferrer">${escapeHtml(tool.links.source.replace('https://github.com/', ''))}</a>`,
    ],
    [
      'Docs',
      `<a href="${tool.links.docs}" rel="noreferrer">Repository docs</a>`,
    ],
  ];

  return `<dl class="spec">
${rows
  .map(
    ([label, value]) =>
      `        <div><dt>${label}</dt><dd>${value}</dd></div>`,
  )
  .join('\n')}
      </dl>`;
}

function installHtml(tool) {
  if (tool.releaseState === 'published' && tool.downloads?.length) {
    const downloads = tool.downloads
      .map(
        (download) =>
          `<a class="button" href="${download.href}">${escapeHtml(download.label)}</a>`,
      )
      .join('');
    return `<div class="install-panel">
        <p class="install-kicker">Download</p>
        <p class="install-title">NookSuite ${escapeHtml(tool.name)} v${escapeHtml(tool.version)}</p>
        <div class="actions">${downloads}</div>
        <p class="install-note">${escapeHtml(tool.install.note)}</p>
      </div>`;
  }

  const steps = tool.install.steps
    .map((step) => `<li>${escapeHtml(step)}</li>`)
    .join('');
  const commands = escapeHtml(tool.install.commands.join('\n'));

  return `<div class="install-panel">
        <p class="install-kicker">Release status</p>
        <p class="install-title">${escapeHtml(tool.install.label)}</p>
        <p>${escapeHtml(tool.install.note)}</p>
        <p class="actions"><a class="button" href="${site.releases}">GitHub Releases</a><a class="button button-secondary" href="${tool.links.source}" rel="noreferrer">Browse source</a></p>
        <details class="details">
          <summary>Build from source</summary>
          <ol class="step-list">${steps}</ol>
          <pre><code>${commands}</code></pre>
          <p class="muted">${escapeHtml(tool.install.buildNote)}</p>
        </details>
      </div>`;
}

function featuresHtml(tool) {
  return `<ul class="feature-list">
${tool.features
  .map(
    (feature) =>
      `        <li class="feature-item"><h3>${escapeHtml(feature.title)}</h3><p>${escapeHtml(feature.body)}</p></li>`,
  )
  .join('\n')}
      </ul>`;
}

function permissionsHtml(tool) {
  if (!tool.permissions?.length) {
    return '<p class="muted">No permissions are listed yet.</p>';
  }

  const rows = tool.permissions
    .map(
      (permission) =>
        `          <tr><th scope="row"><code>${escapeHtml(permission.scope)}</code></th><td>${escapeHtml(permission.why)}</td></tr>`,
    )
    .join('\n');

  return `<div class="table-wrap">
        <table class="data-table">
          <thead><tr><th scope="col">Permission</th><th scope="col">Why it exists</th></tr></thead>
          <tbody>
${rows}
          </tbody>
        </table>
      </div>`;
}

function limitsHtml(tool) {
  return `<ul class="limit-list">
${tool.limits.map((limit) => `        <li>${escapeHtml(limit)}</li>`).join('\n')}
      </ul>`;
}

function releaseHtml(release) {
  const tool = toolById(release.tool);
  const published = Boolean(release.publishedAt);
  const date = published
    ? new Intl.DateTimeFormat('en-ZA', {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date(release.publishedAt))
    : 'Not yet tagged';
  const status = published
    ? '<span class="status is-available"><span class="status-lamp" aria-hidden="true"></span>Published</span>'
    : '<span class="status is-preparing"><span class="status-lamp" aria-hidden="true"></span>Preparing</span>';
  const items = release.items
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join('');
  const link = published
    ? `<p class="release-link"><a href="${release.url}" rel="noreferrer">Release notes and downloads</a></p>`
    : `<p class="release-note">${escapeHtml(release.note)}</p>`;

  return `        <article class="release${published ? '' : ' is-preparing'}" id="release-${release.id}">
          <div class="release-head">
            <h3>${escapeHtml(tool.name)} <span>v${escapeHtml(release.version)}</span></h3>
            ${status}
          </div>
          <p class="release-meta">${date}</p>
          <p>${escapeHtml(release.summary)}</p>
          <ul class="release-notes">${items}</ul>
          ${link}
        </article>`;
}

function releasesHtml(filterTool = null, limit = 0) {
  const selected = (
    filterTool ? releases.filter((release) => release.tool === filterTool) : releases
  ).slice(0, limit || undefined);

  if (!selected.length) {
    return '<p class="muted">No releases yet.</p>';
  }

  return `<div class="release-list">
${selected.map(releaseHtml).join('\n')}
      </div>`;
}

function stackHtml() {
  return `<ul class="tag-list">${site.stack
    .map((item) => `<li class="tag">${escapeHtml(item)}</li>`)
    .join('')}</ul>`;
}

function markerHtml(key, page, title, description) {
  if (key === 'header') return headerHtml(page);
  if (key === 'footer') return footerHtml();
  if (key === 'meta') return metaHtml(page, title, description);
  if (key === 'year') return String(new Date().getFullYear());
  if (key === 'tool-cards') return tools.map(toolCardHtml).join('\n');
  if (key === 'stack') return stackHtml();
  if (key === 'releases:recent') {
    return releasesHtml(null, 2).replace(
      '<div class="release-list">',
      '<div class="release-list is-recent">',
    );
  }
  if (key === 'releases:all') return releasesHtml();
  if (key.startsWith('releases:tool:')) {
    return releasesHtml(key.slice('releases:tool:'.length));
  }

  const separator = key.indexOf(':');
  if (separator > 0) {
    const kind = key.slice(0, separator);
    const argument = key.slice(separator + 1);

    if (kind === 'status') {
      const tool = toolById(argument);
      return `${statusHtml(tool)} <span class="muted">v${escapeHtml(tool.version)}</span>`;
    }
    if (kind === 'status-line') return statusLineHtml(toolById(argument));
    if (kind === 'spec') return specHtml(toolById(argument));
    if (kind === 'install') return installHtml(toolById(argument));
    if (kind === 'features') return featuresHtml(toolById(argument));
    if (kind === 'limits') return limitsHtml(toolById(argument));
    if (kind === 'permissions') return permissionsHtml(toolById(argument));
  }

  throw new Error(`Unknown marker "@${key}"`);
}

function renderMarkers(html, page, title, description) {
  const rendered = html.replace(
    /<!--\s*@([a-z0-9:-]+)\s*-->/gi,
    (marker, key) => markerHtml(key.toLowerCase(), page, title, description),
  );

  const leftover = /<!--\s*@[a-z0-9:-]+\s*-->/i.exec(rendered);
  if (leftover) {
    throw new Error(
      `Unrendered marker in ${page.file}: ${leftover[0]}`,
    );
  }

  return rendered;
}

function readTitle(html, page) {
  const match = /<title>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) throw new Error(`Missing <title> in ${page.file}`);
  return match[1].trim();
}

function readDescription(html, page) {
  const match = /<meta\s+name="description"\s+content="([^"]*)"/i.exec(html);
  if (!match) throw new Error(`Missing meta description in ${page.file}`);
  return match[1].trim();
}

function sitemapXml() {
  const entries = PAGES.filter((page) => page.file !== '404.html')
    .map(
      (page) =>
        `  <url>\n    <loc>${escapeXml(site.url)}${page.path === '/' ? '/' : page.path}</loc>\n    <changefreq>${page.changefreq}</changefreq>\n    <priority>${page.priority}</priority>\n  </url>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`;
}

function robotsTxt() {
  return `User-agent: *
Allow: /

Sitemap: ${site.url}/sitemap.xml
`;
}

function feedXml() {
  const published = releases
    .filter((release) => release.publishedAt && release.url)
    .sort(
      (a, b) =>
        new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    );
  const updated = published[0]?.publishedAt ?? new Date().toISOString();
  const entries = published
    .map((release) => {
      const tool = toolById(release.tool);
      return `  <entry>
    <title>${escapeXml(`${tool.name} v${release.version}`)}</title>
    <link href="${escapeXml(release.url)}" />
    <id>tag:nooksuite,${new Date(release.publishedAt).getUTCFullYear()}:${escapeXml(release.id)}</id>
    <updated>${escapeXml(release.publishedAt)}</updated>
    <summary>${escapeXml(release.summary)}</summary>
  </entry>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>NookSuite releases</title>
  <link href="${site.url}/releases.xml" rel="self" />
  <link href="${site.url}/releases" />
  <id>${site.url}/releases.xml</id>
  <updated>${escapeXml(updated)}</updated>
  <author><name>NookSuite</name></author>
${entries}
</feed>
`;
}

function validateData() {
  const ids = new Set();

  for (const tool of tools) {
    if (!tool.id) throw new Error('Tool is missing an id');
    if (ids.has(tool.id)) throw new Error(`Duplicate tool id "${tool.id}"`);
    ids.add(tool.id);

    for (const field of [
      'name',
      'kind',
      'tagline',
      'summary',
      'version',
      'platforms',
      'requirements',
      'features',
      'limits',
      'install',
      'links',
      'status',
    ]) {
      if (!tool[field] || (Array.isArray(tool[field]) && !tool[field].length)) {
        throw new Error(`Tool "${tool.id}" is missing ${field}`);
      }
    }

    if (!['preparing', 'published'].includes(tool.releaseState)) {
      throw new Error(`Tool "${tool.id}" has an unknown releaseState`);
    }

    if (!tool.features.every((feature) => feature.title && feature.body)) {
      throw new Error(`Tool "${tool.id}" has an incomplete feature`);
    }
  }

  for (const release of releases) {
    if (!ids.has(release.tool)) {
      throw new Error(`Release "${release.id}" names an unknown tool`);
    }
    if (!release.version || !release.summary) {
      throw new Error(`Release "${release.id}" is incomplete`);
    }
    if (release.publishedAt && !release.url) {
      throw new Error(`Published release "${release.id}" has no URL`);
    }
  }
}

async function build() {
  validateData();

  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });
  await cp(siteDir, distDir, { recursive: true });
  // `data/` is build input only; it is not part of the shipped site.
  await rm(join(distDir, 'data'), { recursive: true, force: true });

  for (const page of PAGES) {
    const source = await readFile(join(siteDir, page.file), 'utf8');
    const title = readTitle(source, page);
    const description = readDescription(source, page);
    const html = renderMarkers(source, page, title, description);
    await writeFile(join(distDir, page.file), html);
  }

  await writeFile(join(distDir, 'sitemap.xml'), sitemapXml());
  await writeFile(join(distDir, 'robots.txt'), robotsTxt());
  await writeFile(join(distDir, 'releases.xml'), feedXml());
}

if (watchMode) {
  await build();
  console.log('Watching for changes...');

  let timer = null;
  watch(siteDir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      build().catch((error) => console.error(error));
    }, 50);
  });
} else {
  await build();
  console.log(`Site built to dist/ (${PAGES.length} pages)`);
}
