export interface Recorder {
  readonly count: (what: string) => void;
  readonly sending: (clientMsgId: string) => void;
  readonly accepted: (clientMsgId: string) => void;
  readonly refused: (status: number) => void;
  /** A live copy of a message reached a device for the first time. */
  readonly arrived: (clientMsgId: string, own: boolean) => void;
  readonly acceptedIds: () => readonly string[];
  readonly counts: () => Readonly<Record<string, number>>;
  readonly sendMs: () => readonly number[];
  readonly deliveryMs: () => readonly number[];
}

export const createRecorder = (now: () => number): Recorder => {
  const started = new Map<string, number>();
  const accepted = new Set<string>();
  const counts = new Map<string, number>();
  const sendMs: number[] = [];
  const deliveryMs: number[] = [];
  const count = (what: string) => {
    counts.set(what, (counts.get(what) ?? 0) + 1);
  };
  return {
    count,
    // The latest attempt is timed, so waiting offline does not count as latency.
    sending: (id) => void started.set(id, now()),
    accepted: (id) => {
      accepted.add(id);
      const at = started.get(id);
      if (at !== undefined) sendMs.push(now() - at);
    },
    refused: (status) => {
      count(`send refused ${status}`);
    },
    arrived: (id, own) => {
      const at = started.get(id);
      if (at !== undefined && !own) deliveryMs.push(now() - at);
    },
    acceptedIds: () => [...accepted],
    counts: () => Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b))),
    sendMs: () => sendMs,
    deliveryMs: () => deliveryMs,
  };
};
