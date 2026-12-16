/* Regenerates src/views/{icons,logo,i18n}.ts from a local checkout of upstream DocuSeal.
 * Usage: UPSTREAM_DIR=/path/to/docuseal node scripts/gen-upstream-views.mjs
 * Defaults to /tmp/docuseal-upstream. The generated files are committed; this script is a
 * provenance/reproducibility helper for updating them when tracking a newer upstream commit. */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const YAML = require('yaml');

const upstream = process.env.UPSTREAM_DIR ?? '/tmp/docuseal-upstream';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// --- icons -----------------------------------------------------------------
const iconsDir = path.join(upstream, 'app/views/icons');
let iconsOut = '// Generated from upstream app/views/icons/*.html.erb (docusealco/docuseal). Do not edit by hand.\n';
iconsOut += 'export const ICONS: Record<string, string> = {\n';
for (const file of readdirSync(iconsDir).filter((name) => name.endsWith('.html.erb')).sort()) {
  const name = file.replace(/^_/, '').replace(/\.html\.erb$/, '');
  let svg = readFileSync(path.join(iconsDir, file), 'utf8').trim();
  svg = svg.replace(/<%= local_assigns\[:class\] %>/g, '__CLASS__').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  iconsOut += `  ${JSON.stringify(name)}: \`${svg}\`,\n`;
}
iconsOut += `};

export function svgIcon(name: string, cls = ''): string {
  const svg = ICONS[name];
  if (!svg) return '';
  return svg.replaceAll('__CLASS__', cls.replace(/"/g, '&quot;'));
}
`;
writeFileSync(path.join(root, 'src/views/icons.ts'), iconsOut);

// --- logo ------------------------------------------------------------------
let logoSvg = readFileSync(path.join(upstream, 'app/views/shared/_logo.html.erb'), 'utf8').trim();
logoSvg = logoSvg
  .replace(/<%= local_assigns\[:class\] %>/g, '__CLASS__')
  .replace(/<%= local_assigns\.fetch\(:height, '37'\) %>/g, '__HEIGHT__')
  .replace(/<%= local_assigns\.fetch\(:width, '37'\) %>/g, '__WIDTH__');
const logoOut = `// Copied from upstream app/views/shared/_logo.html.erb (docusealco/docuseal). Do not edit by hand.
const LOGO = \`${logoSvg.replace(/`/g, '\\`').replace(/\$\{/g, '\\${')}\`;

export function logoSvg({ cls = '', width = '37', height = '37' }: { cls?: string; width?: string; height?: string } = {}): string {
  return LOGO.replaceAll('__CLASS__', cls).replaceAll('__WIDTH__', width).replaceAll('__HEIGHT__', height);
}
`;
writeFileSync(path.join(root, 'src/views/logo.ts'), logoOut);

// --- English strings -------------------------------------------------------
const yml = YAML.parse(readFileSync(path.join(upstream, 'config/locales/i18n.yml'), 'utf8'), { uniqueKeys: false });
const en: Record<string, string> = {};
for (const [key, value] of Object.entries(yml.en)) {
  if (typeof value === 'string') en[key] = value;
}
let i18nOut = '// Generated from upstream config/locales/i18n.yml (en string values). Do not edit by hand.\n';
i18nOut += 'const EN: Record<string, string> = ' + JSON.stringify(en) + ';\n\n';
i18nOut += `export function t(key: string, vars?: Record<string, string | number>): string {
  let value = EN[key];
  if (value === undefined) return key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) {
      value = value.replaceAll(\`%{\${name}}\`, String(replacement));
    }
  }
  return value;
}
`;
writeFileSync(path.join(root, 'src/views/i18n.ts'), i18nOut);

console.log('regenerated src/views/icons.ts, src/views/logo.ts, src/views/i18n.ts');
