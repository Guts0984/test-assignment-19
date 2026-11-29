import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import tseslint from 'typescript-eslint';

const noDefaultExport = {
  selector: 'ExportDefaultDeclaration',
  message: 'Use named exports only.',
};
const noProcessEnv = {
  selector: "MemberExpression[object.name='process'][property.name='env']",
  message: 'Only src/config/env*.ts may read process.env.',
};
const noWallClock = [
  {
    selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
    message: 'Read time through the injected clock.',
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: 'Read time through the injected clock.',
  },
];
const noClasses = {
  selector: 'ClassDeclaration, ClassExpression',
  message: 'Classes are only for NestJS constructs.',
};

const fsdLayers = ['app', 'pages', 'widgets', 'features', 'entities', 'shared'];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      '**/next-env.d.ts',
      '**/public/**',
      // Generated from the OpenAPI document; checked by `pnpm client:check`.
      'apps/web/src/shared/api/generated/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'no-console': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-ignore': true, 'ts-expect-error': 'allow-with-description' },
      ],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      // Misfires on plain option objects typed by express and Nest classes.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      // NestJS modules are decorated classes with no members.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      'no-restricted-syntax': ['error', noDefaultExport, noProcessEnv],
    },
  },
  {
    files: ['packages/shared/src/**/*.ts', 'apps/*/src/**/domain/**/*.ts'],
    ignores: ['**/*.spec.ts'],
    rules: {
      'no-restricted-syntax': ['error', noDefaultExport, noProcessEnv, noClasses, ...noWallClock],
    },
  },
  {
    files: ['**/src/config/env*.ts'],
    rules: { 'no-restricted-syntax': ['error', noDefaultExport] },
  },
  {
    files: ['**/*.config.{ts,mjs}', 'apps/web/app/**/*.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', noProcessEnv] },
  },
  {
    // React handlers are one-line arrows that return nothing.
    files: ['apps/web/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { boundaries },
    settings: {
      // Without this, TypeScript imports do not resolve and nothing is checked.
      'import/resolver': { node: { extensions: ['.ts', '.tsx', '.js'] } },
      // Patterns are relative to the repository, wherever ESLint is started from.
      'boundaries/root-path': import.meta.dirname,
      'boundaries/include': ['apps/web/src/**/*'],
      'boundaries/elements': fsdLayers.map((layer) => ({
        type: layer,
        pattern:
          layer === 'app' || layer === 'shared'
            ? `apps/web/src/${layer}`
            : `apps/web/src/${layer}/*`,
        ...(layer === 'app' || layer === 'shared' ? {} : { capture: ['slice'] }),
      })),
    },
    rules: {
      'boundaries/element-types': [
        'error',
        {
          default: 'disallow',
          rules: fsdLayers.map((layer, index) => ({
            from: layer,
            allow: [
              ...fsdLayers.slice(index + 1),
              ...(layer === 'app' || layer === 'shared' ? [layer] : []),
            ],
          })),
        },
      ],
      'boundaries/entry-point': [
        'error',
        {
          default: 'disallow',
          rules: [
            { target: ['pages', 'widgets', 'features', 'entities'], allow: 'index.ts' },
            { target: ['app', 'shared'], allow: '**' },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
);
