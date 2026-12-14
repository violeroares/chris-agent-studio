/**
 * Dependency-cruiser configuration (dependency-cruiser v18).
 * Rules from docs/arquitectura/ESTRUCTURA-REPOSITORIO.md §3 (approved architecture).
 *
 * Matching semantics (v18): from.path matches module.source; to.path/to.pathNot
 * match dependency.resolved (the on-disk path). Internal workspace packages
 * therefore appear as "packages/<name>/..." (realpath) and may also be written
 * as "@cas/<name>" in specifiers; patterns below cover both forms.
 * External npm packages resolve under ".../node_modules/<name>/..." (pnpm may
 * prefix the .pnpm store path, which still contains node_modules/<name>).
 *
 * Rules are generated per package so that same-package imports (e.g.
 * packages/ui/src/index.ts -> tokens.ts) are not false positives.
 *
 * Verify with: pnpm deps:check
 */
const INTERNAL_PACKAGES = [
  'protocol',
  'core',
  'pi-engine',
  'providers',
  'engines',
  'persistence',
  'tools',
  'ui',
  'testing',
];

/**
 * Regex matching dependencies on internal packages other than the excluded ones.
 * @param {string[]} exceptList package names allowed (not matched)
 */
const internalExcept = (exceptList) => {
  const others = INTERNAL_PACKAGES.filter((n) => !exceptList.includes(n));
  const excluded = exceptList.join('|');
  const othersRe = others.map((n) => `@cas/${n}(?:$|/)|packages/${n}/`).join('|');
  return `^(?:packages/(?!(?:${excluded})/)|@cas/(?!(?:${excluded})$)|(?:(?:${othersRe})))`;
};

/** One rule per feature package: depends only on @cas/protocol internally. */
const featureOnlyProtocolRules = ['providers', 'engines', 'persistence', 'tools', 'ui', 'pi-engine'].map((pkg) => ({
  name: `${pkg}-depends-only-on-protocol`,
  comment: `@cas/${pkg} depends only on @cas/protocol among internal packages.`,
  severity: 'error',
  from: { path: `^packages/${pkg}/` },
  to: { path: internalExcept([pkg, 'protocol']) },
}));

module.exports = {
  forbidden: [
    {
      name: 'no-external-vcs',
      comment: 'No git/external transport dependencies.',
      severity: 'error',
      from: {},
      to: {
        couldNotResolve: true,
        path: '^(?:git[+:]|github:|git://)',
      },
    },
    {
      name: 'protocol-is-leaf',
      comment: '@cas/protocol depends on no internal package (zod only).',
      severity: 'error',
      from: { path: '^packages/protocol/' },
      to: { path: internalExcept(['protocol']) },
    },
    {
      name: 'protocol-no-heavy-deps',
      comment: '@cas/protocol external deps: zod only.',
      severity: 'error',
      from: { path: '^packages/protocol/' },
      to: {
        path: 'node_modules/',
        pathNot: 'node_modules/zod/',
      },
    },
    {
      name: 'core-only-protocol',
      comment: '@cas/core depends only on @cas/protocol among internal packages.',
      severity: 'error',
      from: { path: '^packages/core/' },
      to: { path: internalExcept(['core', 'protocol']) },
    },
    {
      name: 'core-no-node-io',
      comment: '@cas/core must not import electron or Node I/O modules; all I/O arrives via ports.',
      severity: 'error',
      from: { path: '^packages/core/' },
      to: {
        // With parser 'tsc' core imports resolve to the bare module name
        // ('node:fs' -> 'fs'); the node: prefix is stripped by dependency-cruiser.
        path: [
          '^electron$',
          '^(?:fs|path|os|crypto|child_process|net|dgram|dns|readline|tty|sqlite3|better-sqlite3)$',
          'node_modules/(?:electron|better-sqlite3)/',
        ],
      },
    },
    ...featureOnlyProtocolRules,
    {
      name: 'only-desktop-imports-electron',
      comment: 'Only apps/desktop may import electron.',
      severity: 'error',
      from: { path: '^packages/' },
      to: {
        path: ['^electron$', 'node_modules/electron/'],
      },
    },
    {
      name: 'ui-no-node',
      comment: '@cas/ui imports nothing from Node.',
      severity: 'error',
      from: { path: '^packages/ui/' },
      to: {
        path: [
          '^(?:fs|path|os|crypto|child_process|net|electron|buffer|events|stream|util)$',
          'node_modules/electron/',
        ],
      },
    },
    {
      name: 'no-deep-imports',
      comment: 'Internal packages are imported only through their public entry point.',
      severity: 'error',
      from: { path: '^(apps|packages|e2e|tools)/' },
      to: { path: '^@cas/[a-z-]+/.+' },
    },
    {
      name: 'no-docs-imports',
      comment:
        'apps/ and packages/ never import from docs/: graphics reach the code only as ' +
        'generated *.generated.ts modules (HANDOFF-ICON-SYSTEM.md §9).',
      severity: 'error',
      from: { path: '^(apps|packages)/' },
      to: { path: '^docs/' },
    },
  ],
  options: {
    // TypeScript files: use the TypeScript AST (the default acorn pipeline
    // transpiles first and drops core-module imports, which would make the
    // ui-no-node / core-no-node-io rules ineffective).
    parser: 'tsc',
    doNotFollow: { path: 'node_modules' },
    exclude: {
      path: ['[.](?:test|spec)[.](?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$', '(?:^|/)(?:dist|out)/'],
    },
  },
};
