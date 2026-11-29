import { searchResultSchema } from '@messenger/shared/schemas/api/messages';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { chatTitle } from '../../entities/chat';
import { useSnapshot } from '../../entities/replica';
import { searchSearch } from '../../shared/api/generated/search/search';
import { errorText } from '../../shared/lib/form-errors';
import { fullTime } from '../../shared/lib/format';
import { navigate, useLocation } from '../../shared/lib/location';
import { chatPath, numberParam, searchPath } from '../../shared/lib/routes';
import { Button, FormError, Input } from '../../shared/ui/controls';
import { Link } from '../../shared/ui/Link';
import { Screen, Spinner } from '../../shared/ui/surfaces';

/** The query lives in the URL, so reload and Back restore it. */
export const SearchPage = () => {
  const { query } = useLocation();
  const { state } = useSnapshot();
  const q = query.get('q') ?? '';
  const chatId = numberParam(query, 'chat');
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  const searchable = /[\p{L}\p{N}]/u.test(q);
  const results = useInfiniteQuery({
    queryKey: ['search', q, chatId],
    queryFn: async ({ pageParam }) =>
      searchResultSchema.parse(
        await searchSearch({
          q,
          ...(chatId ? { chatId } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        }),
      ),
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: searchable,
    retry: false,
  });
  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    navigate(searchPath(text.trim(), chatId));
  };
  const hits = results.data?.pages.flatMap((page) => page.hits) ?? [];
  return (
    <Screen
      title={chatId ? `Search in ${chatTitle(state.chats[chatId])}` : 'Search messages'}
      back={
        <Link href={chatId ? chatPath(chatId) : '/'} aria-label="Back" className="p-2">
          ←
        </Link>
      }
    >
      <form onSubmit={submit} role="search" className="mb-3 flex gap-2">
        <Input
          aria-label="Search"
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit">Search</Button>
      </form>
      {results.isFetching && <Spinner label="Searching" />}
      {results.isError && <FormError message={errorText(results.error)} />}
      {searchable && results.isSuccess && hits.length === 0 && <p>Nothing found.</p>}
      <ul>
        {hits.map(({ message, chatTitle: title }) => (
          <li key={message.id} data-testid="search-hit">
            <Link
              href={chatPath(message.chatId, message.seq)}
              className="block rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <span className="text-xs text-slate-500">
                {title} · {message.senderName} · {fullTime(message.createdAt)}
              </span>
              <span className="line-clamp-3 block break-words">{message.text}</span>
            </Link>
          </li>
        ))}
      </ul>
      {results.hasNextPage && (
        <Button variant="ghost" onClick={() => void results.fetchNextPage()}>
          More results
        </Button>
      )}
    </Screen>
  );
};
