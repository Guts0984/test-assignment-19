/** What a user must see in one chat, in a form both sides can be reduced to. */
export interface ChatFacts {
  readonly chatId: number;
  readonly lastSeq: number;
  readonly unread: number;
  readonly readUpTo: number;
  readonly messages: readonly MessageFacts[];
}

export interface MessageFacts {
  readonly seq: number;
  readonly senderId: number;
  readonly state: string;
  readonly version: number;
  readonly text: string | null;
  /** Emoji and count, sorted by emoji. */
  readonly reactions: readonly (readonly [string, number])[];
  readonly myReaction: string | null;
}

const MESSAGE_FIELDS = ['senderId', 'state', 'version', 'text', 'myReaction'] as const;

const compareMessages = (
  where: string,
  server: readonly MessageFacts[],
  device: readonly MessageFacts[],
): readonly string[] => {
  const got = new Map(device.map((m) => [m.seq, m]));
  const wanted = new Set(server.map((m) => m.seq));
  const extra = device.filter((m) => !wanted.has(m.seq)).map((m) => `${where}:${m.seq} extra`);
  const wrong = server.flatMap((expected) => {
    const actual = got.get(expected.seq);
    if (!actual) return [`${where}:${expected.seq} missing`];
    const fields: string[] = MESSAGE_FIELDS.filter((f) => actual[f] !== expected[f]);
    if (JSON.stringify(actual.reactions) !== JSON.stringify(expected.reactions)) {
      fields.push('reactions');
    }
    // Texts stay out of the report: only the names of the fields that differ.
    return fields.map((field) => `${where}:${expected.seq} ${field} differs`);
  });
  const order = device.every((m, i) => i === 0 || m.seq > (device[i - 1]?.seq ?? 0));
  return [...wrong, ...extra, ...(order ? [] : [`${where} order differs`])];
};

/** Every difference between the server's truth and one device; empty when equal. */
export const compareChats = (
  server: readonly ChatFacts[],
  device: readonly ChatFacts[],
): readonly string[] => {
  const got = new Map(device.map((c) => [c.chatId, c]));
  const wanted = new Set(server.map((c) => c.chatId));
  const extra = device.filter((c) => !wanted.has(c.chatId)).map((c) => `chat ${c.chatId} extra`);
  const wrong = server.flatMap((expected) => {
    const actual = got.get(expected.chatId);
    const where = `chat ${expected.chatId}`;
    if (!actual) return [`${where} missing`];
    const counters = (['lastSeq', 'unread', 'readUpTo'] as const)
      .filter((field) => actual[field] !== expected[field])
      .map((f) => `${where} ${f}: server ${expected[f]}, device ${actual[f]}`);
    return [...counters, ...compareMessages(where, expected.messages, actual.messages)];
  });
  return [...wrong, ...extra];
};
