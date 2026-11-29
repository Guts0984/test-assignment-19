import { Button } from '../../../shared/ui/controls';

/** Names to complete, the chosen one marked; the text field keeps the keyboard. */
export const Mentions = ({
  names,
  active,
  onChoose,
}: {
  readonly names: readonly string[];
  readonly active: number;
  readonly onChoose: (username: string) => void;
}) => (
  <ul role="listbox" aria-label="Mention" className="mb-1 flex flex-wrap gap-1">
    {names.map((name, index) => (
      <li key={name} role="option" aria-selected={index === active}>
        <Button variant={index === active ? 'primary' : 'ghost'} onClick={() => onChoose(name)}>
          @{name}
        </Button>
      </li>
    ))}
  </ul>
);
