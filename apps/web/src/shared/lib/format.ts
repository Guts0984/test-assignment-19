const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const dated = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });
const full = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export const shortTime = (iso: string, now: number): string => {
  const at = new Date(iso);
  if (now - at.getTime() < 20 * 3_600_000) return time.format(at);
  const sameYear = at.getFullYear() === new Date(now).getFullYear();
  return (sameYear ? date : dated).format(at);
};

export const fullTime = (iso: string): string => full.format(new Date(iso));

export const fileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export const memberCountText = (count: number): string =>
  count === 1 ? '1 member' : `${count} members`;
