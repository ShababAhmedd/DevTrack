import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

interface Props {
  value: string;
  // What the field is, e.g. "Title"; read by screen readers.
  label: string;
  multiline?: boolean;
  // Shown (muted) when the value is empty.
  placeholder?: string;
  // Read-only: the value is shown as plain text, and an open field closes.
  readOnly?: boolean;
  // Checks the new text; a message stops the save.
  validate?: (value: string) => string | undefined;
  // Saves the new text; resolves to an error message when it was refused.
  onSave: (value: string) => Promise<string | undefined>;
  // Tells the page this field opened (true) or closed (false), so a refresh
  // does not replace what the user is typing.
  onEditingChange?: (editing: boolean) => void;
}

// AGL-15.1: a text that is edited in place. Click it to edit; Enter
// (Ctrl/Cmd+Enter in a long text) or leaving the field saves, Escape cancels.
// A refused value keeps the field open with the message under it. Focus goes
// back to the text after saving or cancelling, so keyboard users keep their place.
function InlineText({
  value,
  label,
  multiline = false,
  placeholder = 'Empty',
  readOnly = false,
  validate,
  onSave,
  onEditingChange,
}: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // BUG-AGL-15.1-01: set when the server refused the text (e.g. someone else
  // saved first). Then leaving the field no longer saves; only Enter does, so
  // the user's text never replaces the other change without them choosing it.
  const [refused, setRefused] = useState(false);
  // Set when the field closes (save or Escape), so a late blur does nothing.
  const cancelled = useRef(false);
  // Set when the field closes, so the text button takes focus again.
  const refocus = useRef(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const hintId = useId();

  useEffect(() => {
    if (draft === null && refocus.current) {
      refocus.current = false;
      buttonRef.current?.focus();
    }
  }, [draft]);

  function open() {
    cancelled.current = false;
    setError('');
    setRefused(false);
    setDraft(value);
    onEditingChange?.(true);
  }

  function close(keepFocus: boolean) {
    // A blur while the field unmounts must not save or close a second time.
    cancelled.current = true;
    refocus.current = keepFocus;
    setDraft(null);
    setError('');
    setRefused(false);
    onEditingChange?.(false);
  }

  async function save(keepFocus: boolean) {
    if (draft === null || saving || cancelled.current) {
      return;
    }
    const next = multiline ? draft : draft.trim();
    if (next === value) {
      close(keepFocus);
      return;
    }
    const problem = validate?.(next);
    if (problem) {
      setError(problem);
      fieldRef.current?.focus();
      return;
    }
    setSaving(true);
    const refusal = await onSave(next);
    setSaving(false);
    if (refusal) {
      setError(refusal);
      setRefused(true);
      fieldRef.current?.focus();
    } else {
      close(keepFocus);
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) {
      return; // Enter confirms a word in an input method, it does not save
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      // While saving the change is already sent: its answer closes the field.
      if (!saving) {
        close(true);
      }
    } else if (
      event.key === 'Enter' &&
      (!multiline || event.ctrlKey || event.metaKey)
    ) {
      event.preventDefault();
      void save(true);
    }
  }

  const shown = value ? (
    value
  ) : (
    <span className="muted">{readOnly ? '–' : placeholder}</span>
  );

  // Also when the project became read-only while this field was open.
  if (readOnly) {
    return <span className="inline-text inline-text-static">{shown}</span>;
  }

  if (draft === null) {
    return (
      <>
        <button
          ref={buttonRef}
          type="button"
          className="inline-text"
          aria-describedby={hintId}
          onClick={open}
        >
          {shown}
        </button>
        <span id={hintId} hidden>
          {`Edit ${label.toLowerCase()}`}
        </span>
      </>
    );
  }

  const shared = {
    ref: fieldRef,
    className: 'inline-input',
    value: draft,
    autoFocus: true,
    // readOnly, not disabled, while saving: a disabled field loses focus
    readOnly: saving,
    'aria-label': label,
    'aria-invalid': Boolean(error),
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value);
      setError('');
    },
    // After a refusal, leaving the field keeps it open and saves nothing.
    onBlur: () => {
      if (!refused) {
        void save(false);
      }
    },
    onKeyDown,
  };
  return (
    <span className="inline-edit">
      {multiline ? <textarea rows={4} {...shared} /> : <input {...shared} />}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
      {refused && (
        <span className="muted inline-hint">
          {`Saved now: ${value || 'empty'}. Press ${multiline ? 'Ctrl+Enter' : 'Enter'} to save your text instead, or Escape to keep the saved one.`}
        </span>
      )}
    </span>
  );
}

export default InlineText;
