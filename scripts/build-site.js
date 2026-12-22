/**
 * Builds the web site (GitHub Pages) into `_site/`: `npm run build:site`.
 *
 *  - English and Spanish, side by side: `_site/en/` and `_site/es/`, and `_site/index.html` sends each visitor to their language.
 *  - Pages written for the site live in `site/content/<lang>/*.md` (home, FAQ, documentation index) and, in Spanish, the technical
 *    documentation in `site/content/es/docs/*.md`.
 *  - The English technical documentation IS the `docs/*.md` of the repository, rendered as they are: there is one source of truth, so the
 *    site cannot drift from what the maintainers review in pull requests.
 *  - The signed registry (`registry/registry.bin`), when it exists, is copied to `_site/registry.bin`: this site is also its GitHub Pages mirror
 *    (docs/RELEASES.md), so it has to ship in the same deployment.
 *
 * Nothing on the site calls another host: no fonts, no analytics, no scripts from elsewhere (the pages carry a content security policy that
 * forbids it). The build FAILS on a link that does not lead anywhere (a page or a section of a page), so a renamed document is noticed.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { basename, dirname, join, posix, relative, resolve } from 'path';
import { fileURLToPath } from 'url';
import { Marked } from 'marked';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '_site');
const REPO =
  process.env.SITE_REPO_URL ??
  (process.env.GITHUB_REPOSITORY
    ? `https://github.com/${process.env.GITHUB_REPOSITORY}`
    : 'https://github.com/<your-user>/Viajecito');
const BRANCH = 'main';

const T = {
  en: {
    name: 'English',
    other: 'Español',
    home: 'Home',
    faq: 'FAQ',
    docs: 'Technical documentation',
    source: 'Source code',
    status:
      'Pre-alpha: not for public use. There is no public build and the app does not match real people yet.',
    docsMenu: 'Documentation',
    onThisPage: 'On this page',
    onlyEnglish: 'This document is in English only.',
    footer:
      'Viajecito is free software (MIT). No company, no foundation, no token, no ads, no fees. Nobody owns it and nobody is paid for it.',
  },
  es: {
    name: 'Español',
    other: 'English',
    home: 'Inicio',
    faq: 'Preguntas frecuentes',
    docs: 'Documentación técnica',
    source: 'Código fuente',
    status:
      'Pre-alfa: no es para uso público. No hay una versión pública y la app todavía no conecta a personas reales.',
    docsMenu: 'Documentación',
    onThisPage: 'En esta página',
    onlyEnglish: 'Este documento está solo en inglés.',
    footer:
      'Viajecito es software libre (MIT). Sin empresa, sin fundación, sin token, sin publicidad, sin comisiones. Nadie es dueño y nadie cobra por esto.',
  },
};
const LANGS = Object.keys(T);

// ---- reading -----------------------------------------------------------------------------------------------------------------
const mdFiles = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .sort()
    : [];
const slugOf = (file) => basename(file, '.md').toLowerCase().replace(/_/g, '-');
const titleOf = (md, fallback) => md.match(/^#\s+(.+)$/m)?.[1].replace(/[`*_]/g, '') ?? fallback;

/** Every page of the site: where it goes, what it says, and which one is its translation. */
const pages = [];
for (const lang of LANGS) {
  for (const f of mdFiles(join(ROOT, 'site', 'content', lang))) {
    const md = readFileSync(join(ROOT, 'site', 'content', lang, f), 'utf8');
    pages.push({
      lang,
      kind: 'page',
      slug: slugOf(f),
      path: `${lang}/${slugOf(f)}.html`,
      md,
      dir: 'site',
    });
  }
}
for (const f of mdFiles(join(ROOT, 'docs'))) {
  const md = readFileSync(join(ROOT, 'docs', f), 'utf8');
  pages.push({
    lang: 'en',
    kind: 'doc',
    slug: slugOf(f),
    path: `en/docs/${slugOf(f)}.html`,
    md,
    dir: 'docs',
    file: f,
  });
}
for (const f of mdFiles(join(ROOT, 'site', 'content', 'es', 'docs'))) {
  const md = readFileSync(join(ROOT, 'site', 'content', 'es', 'docs', f), 'utf8');
  pages.push({
    lang: 'es',
    kind: 'doc',
    slug: slugOf(f),
    path: `es/docs/${slugOf(f)}.html`,
    md,
    dir: 'site-es-docs',
    file: f,
  });
}
for (const p of pages) p.title = titleOf(p.md, p.slug);
// the order of the documentation menu: what to read first comes first
const DOC_ORDER = [
  'architecture',
  'safety-requirements',
  'protocol',
  'data-classification',
  'kyc',
  'network',
  'payments',
  'defi-payments',
  'reputation',
  'pricing',
  'routing',
  'releases',
  'app',
  'build',
];
const rank = (p) => (DOC_ORDER.includes(p.slug) ? DOC_ORDER.indexOf(p.slug) : DOC_ORDER.length);
pages.sort((x, y) => rank(x) - rank(y));
const byPath = new Map(pages.map((p) => [p.path, p]));

// ---- markdown ----------------------------------------------------------------------------------------------------------------
const slugify = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 -]/g, '')
    .trim()
    .replace(/ +/g, '-');
const esc = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Where a link written in a markdown file of the repository goes on the site (or on GitHub, for source files). */
function rewriteHref(href, page) {
  if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)) return href;
  const [pathPart, hash = ''] = href.split('#');
  const frag = hash ? `#${hash}` : '';
  if (page.dir === 'docs') {
    const target = posix.normalize(posix.join('docs', pathPart));
    if (/^docs\/[^/]+\.md$/i.test(target)) return `${slugOf(target)}.html${frag}`;
    if (target.startsWith('docs/')) return `${REPO}/blob/${BRANCH}/${target}${frag}`; // a picture or a file inside docs/
    const isDir = pathPart.endsWith('/');
    return `${REPO}/${isDir ? 'tree' : 'blob'}/${BRANCH}/${target.replace(/\/$/, '')}${frag}`;
  }
  return href;
}

/** Renders a page. Returns the HTML and the headings (sections and questions) the page's table of contents is made of. */
function render(page) {
  const marked = new Marked({ gfm: true });
  const headings = [];
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const plain = text
          .replace(/<[^>]+>/g, '')
          .replace(/&#?\w+;/g, (e) => (e === '&amp;' ? '&' : ''));
        const id = slugify(text.replace(/<[^>]+>/g, '').replace(/&#?\w+;/g, ''));
        if (depth === 2 || depth === 3) headings.push({ depth, id, text: plain });
        return `<h${depth} id="${id}">${text}<a class="anchor" href="#${id}" aria-label="link">#</a></h${depth}>\n`;
      },
    },
    walkTokens(token) {
      if (token.type === 'link') token.href = rewriteHref(token.href, page);
    },
  });
  const html = marked
    .parse(page.md.replaceAll('{{REPO}}', REPO))
    .replace(/<table>/g, '<div class="table"><table>')
    .replace(/<\/table>/g, '</table></div>');
  return { html, headings };
}

// ---- layout ------------------------------------------------------------------------------------------------------------------
const rootOf = (path) => '../'.repeat(path.split('/').length - 1);

function otherLanguage(page) {
  const other = page.lang === 'en' ? 'es' : 'en';
  const twin = byPath.get(page.path.replace(/^(en|es)/, other));
  if (twin) return twin.path;
  return page.kind === 'doc' ? `${other}/docs.html` : `${other}/index.html`;
}

function shell(page, { html: body, headings }, { sidebar }) {
  const t = T[page.lang];
  const root = rootOf(page.path);
  const here = (p) => p.path === page.path;
  const nav = [
    ['index', t.home],
    ['faq', t.faq],
    ['docs', t.docs],
  ]
    .map(
      ([slug, label]) =>
        `<a href="${root}${page.lang}/${slug}.html"${
          page.slug === slug || (slug === 'docs' && page.kind === 'doc')
            ? ' aria-current="page"'
            : ''
        }>${esc(label)}</a>`,
    )
    .join('\n      ');
  const docs = pages.filter((p) => p.kind === 'doc' && p.lang === page.lang);
  const side = sidebar
    ? `<nav class="side" aria-label="${esc(t.docsMenu)}"><strong>${esc(t.docsMenu)}</strong><ul>${docs
        .map(
          (d) =>
            `<li><a href="${root}${d.path}"${here(d) ? ' aria-current="page"' : ''}>${esc(d.title)}</a></li>`,
        )
        .join('')}</ul></nav>`
    : '';
  // the table of contents of the page: its sections and, in the FAQ, its questions
  const hasToc = page.slug !== 'index' && headings.length >= 3;
  const toc = hasToc
    ? `<aside class="toc"><details open><summary>${esc(t.onThisPage)}</summary><ul>${headings
        .map((h) => `<li class="d${h.depth}"><a href="#${h.id}">${esc(h.text)}</a></li>`)
        .join('')}</ul></details></aside>`
    : '';
  const alt = otherLanguage(page);
  const twin = alt.startsWith(page.lang === 'en' ? 'es/' : 'en/') && byPath.has(alt);
  const notice =
    page.kind === 'doc' && page.lang === 'en' && !byPath.has(page.path.replace(/^en/, 'es'))
      ? `<p class="note">${esc(T.es.onlyEnglish)} / ${esc(T.en.onlyEnglish)}</p>`
      : '';
  return `<!doctype html>
<html lang="${page.lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'">
  <title>${esc(page.title)} · Viajecito</title>
  <link rel="icon" href="${root}assets/favicon.png">
  <link rel="stylesheet" href="${root}assets/style.css">
${twin ? `  <link rel="alternate" hreflang="${page.lang === 'en' ? 'es' : 'en'}" href="${root}${alt}">\n` : ''}${hasToc ? `  <script src="${root}assets/toc.js" defer></script>\n` : ''}</head>
<body>
  <p class="status">${esc(t.status)}</p>
  <header>
    <div class="bar">
    <a class="brand" href="${root}${page.lang}/index.html"><img src="${root}assets/logo.png" alt="" width="36" height="36"> Viajecito</a>
    <nav aria-label="main">
      ${nav}
      <a href="${REPO}">${esc(t.source)}</a>
      <a class="lang" href="${root}${alt}" hreflang="${page.lang === 'en' ? 'es' : 'en'}" lang="${page.lang === 'en' ? 'es' : 'en'}">${esc(t.other)}</a>
    </nav>
    </div>
  </header>
  <div class="layout${sidebar ? ' with-side' : ''}${hasToc ? ' with-toc' : ''}">
    ${side}
    ${toc}
    <main>
${notice}${body}
    </main>
  </div>
  <footer><p>${esc(t.footer)}</p></footer>
</body>
</html>
`;
}

// ---- build -------------------------------------------------------------------------------------------------------------------
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'assets'), { recursive: true });
const write = (rel, text) => {
  mkdirSync(dirname(join(OUT, rel)), { recursive: true });
  writeFileSync(join(OUT, rel), text);
};

for (const p of pages) {
  // the home and the documentation index have the screenshots and the layout of a landing page; the technical documents have a side menu
  write(p.path, shell(p, render(p), { sidebar: p.kind === 'doc' }));
}

copyFileSync(join(ROOT, 'site', 'assets', 'style.css'), join(OUT, 'assets', 'style.css'));
copyFileSync(join(ROOT, 'site', 'assets', 'lang.js'), join(OUT, 'assets', 'lang.js'));
copyFileSync(join(ROOT, 'site', 'assets', 'toc.js'), join(OUT, 'assets', 'toc.js'));
copyFileSync(join(ROOT, 'assets', 'icon', 'logo-256.png'), join(OUT, 'assets', 'logo.png'));
copyFileSync(join(ROOT, 'assets', 'icon', 'favicon.png'), join(OUT, 'assets', 'favicon.png'));
mkdirSync(join(OUT, 'assets', 'screenshots'), { recursive: true });
for (const f of readdirSync(join(ROOT, 'docs', 'screenshots')))
  copyFileSync(join(ROOT, 'docs', 'screenshots', f), join(OUT, 'assets', 'screenshots', f));
writeFileSync(join(OUT, '.nojekyll'), '');
write(
  'index.html',
  `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'">
  <title>Viajecito</title>
  <link rel="icon" href="assets/favicon.png">
  <link rel="stylesheet" href="assets/style.css">
  <script src="assets/lang.js" defer></script>
</head>
<body class="choose">
  <main>
    <img src="assets/logo.png" alt="" width="96" height="96">
    <h1>Viajecito</h1>
    <p><a href="en/index.html">English</a> · <a href="es/index.html">Español</a></p>
  </main>
</body>
</html>
`,
);
if (existsSync(join(ROOT, 'registry', 'registry.bin')))
  copyFileSync(join(ROOT, 'registry', 'registry.bin'), join(OUT, 'registry.bin'));

// ---- check every link of the site ----------------------------------------------------------------------------------------
const files = [];
const walk = (d) =>
  readdirSync(d, { withFileTypes: true }).forEach((e) =>
    e.isDirectory()
      ? walk(join(d, e.name))
      : e.name.endsWith('.html') && files.push(join(d, e.name)),
  );
walk(OUT);
const ids = new Map();
const idsOf = (file) => {
  if (!ids.has(file))
    ids.set(
      file,
      new Set([...readFileSync(file, 'utf8').matchAll(/ id="([^"]+)"/g)].map((m) => m[1])),
    );
  return ids.get(file);
};
const bad = [];
for (const f of files) {
  const html = readFileSync(f, 'utf8');
  for (const m of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
    const url = m[1];
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) continue;
    const [p, hash] = url.split('#');
    const target = p ? resolve(dirname(f), p) : f;
    if (!existsSync(target)) bad.push(`${relative(OUT, f)}: ${url}`);
    else if (hash && target.endsWith('.html') && !idsOf(target).has(hash))
      bad.push(`${relative(OUT, f)}: ${url} (no such section)`);
  }
}
if (bad.length) {
  console.error(`Broken links:\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `Site: ${pages.length} pages in ${relative(ROOT, OUT)}/ (${LANGS.join(', ')}), every link checked`,
);
