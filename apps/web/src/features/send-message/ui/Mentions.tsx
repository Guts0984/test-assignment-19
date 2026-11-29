import { useMembersList } from '../../../shared/api/generated/members/members';
import { Button } from '../../../shared/ui/controls';
import { suggestions } from '../model/mention';

/** Members whose name continues what was typed after `@`. */
export const Mentions = ({
  chatId,
  typed,
  onChoose,
}: {
  readonly chatId: number;
  readonly typed: string;
  readonly onChoose: (username: string) => void;
}) => {
  const list = useMembersList(chatId, { limit: 100 });
  const names = list.data?.members.map((member) => member.username) ?? [];
  const offered = suggestions(names, typed);
  if (offered.length === 0) return null;
  return (
    <ul aria-label="Mention" className="mb-1 flex flex-wrap gap-1">
      {offered.map((name) => (
        <li key={name}>
          <Button variant="ghost" onClick={() => onChoose(name)}>
            @{name}
          </Button>
        </li>
      ))}
    </ul>
  );
};
