import { Check, Search } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

export interface PickerOption {
  // '' stands for "none" (e.g. Unassigned)
  value: string;
  label: string;
  // shown before the label: an avatar, a flag...
  icon?: ReactNode;
}

interface Props {
  // id of the element that names the field (the property label)
  labelledBy: string;
  value: string;
  options: PickerOption[];
  // what the closed field shows
  children: ReactNode;
  // a search box above the list (for long lists such as members)
  searchable?: boolean;
  // the user may not change this field: the value is shown as plain text
  readOnly?: boolean;
  // a change is being saved: the field keeps focus but does not open
  busy?: boolean;
  onChoose: (value: string) => void;
}

// AGL-15.1: a value that opens a small list when clicked, and saves the chosen
// option at once. Keyboard: Enter or Space opens, arrows move, Enter chooses,
// Escape closes; focus then goes back to the field. The list also closes when
// the user clicks or tabs outside it.
function PickerField({
  labelledBy,
  value,
  options,
  children,
  searchable = false,
  readOnly = false,
  busy = false,
  onChoose,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const buttonId = `${id}-button`;

  const text = query.trim().toLowerCase();
  const shown = text
    ? options.filter((o) => o.label.toLowerCase().includes(text))
    : options;

  // Clicking anywhere outside closes the list.
  useEffect(() => {
    if (!open) {
      return;
    }
    function outside(event: MouseEvent) {
      if (!boxRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  // Without a search box the list itself takes focus, so the arrow keys work
  // at once (React does not auto-focus a list).
  useEffect(() => {
    if (open && !searchable) {
      listRef.current?.focus();
    }
  }, [open, searchable]);

  function show() {
    setQuery('');
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  }

  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  function choose(option: PickerOption) {
    close();
    if (option.value !== value) {
      onChoose(option.value);
    }
  }

  // Tabbing out of the list closes it.
  function onBlur(event: FocusEvent) {
    if (open && !boxRef.current?.contains(event.relatedTarget as Node)) {
      setOpen(false);
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, shown.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter' && shown[active]) {
      event.preventDefault();
      choose(shown[active]);
    }
  }

  if (readOnly) {
    return <span className="picker-static">{children}</span>;
  }

  const optionId = (i: number) => `${id}-option-${i}`;
  const activeId = shown[active] ? optionId(active) : undefined;

  return (
    <div className="picker" ref={boxRef} onBlur={onBlur}>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        className="picker-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-disabled={busy || undefined}
        // the field's name and its current value, e.g. "Priority High"
        aria-labelledby={`${labelledBy} ${buttonId}`}
        onClick={() => {
          if (busy) {
            return;
          }
          if (open) {
            close();
          } else {
            show();
          }
        }}
      >
        {children}
      </button>
      {open && (
        <div className="picker-popover" onKeyDown={onKeyDown}>
          {searchable && (
            <label className="picker-search">
              <Search size={14} aria-hidden="true" />
              <input
                autoFocus
                placeholder="Search..."
                value={query}
                role="combobox"
                aria-label="Search"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={activeId}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
              />
            </label>
          )}
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-labelledby={labelledBy}
            tabIndex={searchable ? -1 : 0}
            aria-activedescendant={searchable ? undefined : activeId}
            className="picker-list"
          >
            {shown.length === 0 && (
              <li className="picker-empty muted">No matches</li>
            )}
            {shown.map((option, i) => (
              <li
                key={option.value || 'none'}
                id={optionId(i)}
                role="option"
                aria-selected={option.value === value}
                className={
                  i === active ? 'picker-option active' : 'picker-option'
                }
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(option)}
              >
                {option.icon}
                <span className="picker-label">{option.label}</span>
                {option.value === value && (
                  <Check
                    size={14}
                    aria-hidden="true"
                    className="picker-check"
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default PickerField;
