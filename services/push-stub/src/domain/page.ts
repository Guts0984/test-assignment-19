export interface Shown {
  readonly receivedAt: string;
  readonly token: string;
  readonly chatId: number;
  readonly text: string;
  readonly count: number;
}

const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A short stable name for a device token, so the full token is never shown. */
export const deviceName = (token: string): string => token.split('.')[1] ?? 'unknown';

const row = (push: Shown): string =>
  `<tr><td>${escape(push.receivedAt)}</td><td>${push.chatId}</td><td>${push.count}</td><td>${escape(push.text)}</td></tr>`;

/** The page of pushes grouped by device, newest first. Every value is escaped. */
export const renderPage = (pushes: readonly Shown[], perDevice = 50): string => {
  const devices = new Map<string, Shown[]>();
  for (const push of [...pushes].reverse()) {
    const name = deviceName(push.token);
    const list = devices.get(name) ?? [];
    if (list.length < perDevice) list.push(push);
    devices.set(name, list);
  }
  const sections = [...devices].map(
    ([name, list]) =>
      `<section data-device="${escape(name)}"><h2>Device ${escape(name)}</h2><table><thead><tr><th>Arrived</th><th>Chat</th><th>Messages</th><th>Text</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></section>`,
  );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="3"><title>Push stub</title><style>body{font:14px system-ui;margin:16px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px;text-align:left;word-break:break-word}</style></head><body><h1>Pushes by device</h1><p>${pushes.length} received</p>${sections.join('') || '<p>Nothing yet.</p>'}</body></html>`;
};
