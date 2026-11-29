import type { History } from '@messenger/shared/schemas/api/messages';

export const PAGE_SIZE = 50;
/** Pages kept in memory: scrolling through a million messages stays bounded. */
export const MAX_PAGES = 8;

export interface PageParam {
  readonly before?: number;
  readonly after?: number;
  readonly around?: number;
}

/** Where a feed starts: at a message the URL points to, or at the newest. */
export const firstParam = (jumpTo: number | undefined): PageParam =>
  jumpTo === undefined ? {} : { around: jumpTo };

export const olderParam = (page: History): PageParam | undefined => {
  const first = page.messages[0];
  return page.hasMoreBefore && first ? { before: first.seq } : undefined;
};

export const newerParam = (page: History): PageParam | undefined => {
  const last = page.messages.at(-1);
  return page.hasMoreAfter && last ? { after: last.seq } : undefined;
};

export interface Anchor {
  readonly seq: number;
  /** Distance of the row's top from the top of the viewport. */
  readonly offset: number;
}

/** The scroll position that keeps the anchored row where it was. */
export const anchoredScroll = (anchor: Anchor, rowStart: number): number =>
  Math.max(0, rowStart - anchor.offset);

export const nearEnd = (scrollTop: number, height: number, scrollHeight: number, slack = 80) =>
  scrollHeight - scrollTop - height <= slack;
