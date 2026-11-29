import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../env/env-files';

/** Lints a snippet as if it lived at `filePath`, with the repository config. */
const restricted = async (filePath: string, code: string): Promise<readonly string[]> => {
  const eslint = new ESLint({
    cwd: repoRoot,
    ruleFilter: ({ ruleId }) => ruleId === 'no-restricted-syntax',
    overrideConfig: { languageOptions: { parserOptions: { projectService: false } } },
  });
  const [result] = await eslint.lintText(code, { filePath });
  return result?.messages.map((message) => message.message) ?? [];
};

const domainFile = 'packages/shared/src/result/result.ts';
const plainFile = 'apps/api/src/main.ts';
const envFile = 'apps/api/src/config/env.ts';

describe('repository lint rules', () => {
  it.each(['Date.now();', 'new Date();', 'class A {}'])(
    'rejects `%s` in domain code',
    async (code) => {
      expect(await restricted(domainFile, code)).toHaveLength(1);
    },
  );

  it('allows converting a given instant', async () => {
    expect(await restricted(domainFile, 'new Date(0);')).toEqual([]);
  });

  it('allows process.env only in config/env files', async () => {
    const code = 'export const x = process.env.X;';
    expect(await restricted(plainFile, code)).toHaveLength(1);
    expect(await restricted(domainFile, code)).toHaveLength(1);
    expect(await restricted(envFile, code)).toEqual([]);
  });

  it('rejects default exports', async () => {
    expect(await restricted(plainFile, 'export default 1;')).toHaveLength(1);
  });
});

describe('frontend layer boundaries', () => {
  const violations = async (code: string): Promise<readonly string[]> => {
    const eslint = new ESLint({
      cwd: repoRoot,
      ruleFilter: ({ ruleId }) => ruleId.startsWith('boundaries/'),
      overrideConfig: { languageOptions: { parserOptions: { projectService: false } } },
    });
    const filePath = 'apps/web/src/entities/chat/model/probe.ts';
    const [result] = await eslint.lintText(code, { filePath });
    return result?.messages.map((message) => message.ruleId ?? message.message) ?? [];
  };

  it('rejects an import from a layer above', async () => {
    expect(await violations("import { x } from '../../../features/auth';")).toEqual([
      'boundaries/element-types',
    ]);
  });

  it('rejects an import of a sibling slice', async () => {
    expect(await violations("import { x } from '../../message';")).toEqual([
      'boundaries/element-types',
    ]);
  });

  it('rejects an import that goes around a public API', async () => {
    expect(await violations("import { x } from '../../message/model/status';")).toContain(
      'boundaries/entry-point',
    );
  });

  it('allows an import from a layer below through its files', async () => {
    expect(await violations("import { x } from '../../../shared/lib/format';")).toEqual([]);
  });
});
