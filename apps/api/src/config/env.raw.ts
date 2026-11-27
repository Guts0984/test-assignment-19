/** The unparsed environment, for handing to child processes in tests. */
export const rawEnv: Readonly<Record<string, string | undefined>> = process.env;
