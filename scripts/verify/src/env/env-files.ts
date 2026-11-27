import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const repoRoot = resolve(__dirname, '../../../..');

export const readRepoFile = (path: string): string => readFileSync(resolve(repoRoot, path), 'utf8');

export const parseDotenv = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text
      .split('\n')
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => {
        const at = line.indexOf('=');
        return [line.slice(0, at), line.slice(at + 1)] as const;
      }),
  );

export interface PlanVariable {
  readonly name: string;
  readonly sensitive: boolean;
}

/** Reads the environment table of plan.md (section 5). */
export const parsePlanVariables = (plan: string): readonly PlanVariable[] => {
  const section = plan.split('## 5. Environment variables')[1]?.split('### Profiles')[0] ?? '';
  return section
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .flatMap((line) => {
      const [, names = '', , sensitive = ''] = line.split('|');
      return [...names.matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((match) => ({
        name: match[1] ?? '',
        sensitive: sensitive.includes('yes'),
      }));
    });
};
