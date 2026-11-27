/** Releases `n` truly parallel calls from one start barrier. */
export const burst = async <T>(n: number, call: (index: number) => Promise<T>): Promise<T[]> => {
  let release: () => void = () => undefined;
  const barrier = new Promise<void>((done) => (release = done));
  const calls = Array.from({ length: n }, async (_, index) => {
    await barrier;
    return call(index);
  });
  release();
  return Promise.all(calls);
};
