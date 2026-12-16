import { useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  createIssue,
  IssuesError,
  type BugDetails,
  type Issue,
  type IssueType,
  type Priority,
  type Severity,
} from '../api/issues.ts';
import { listMembers, type Member } from '../api/projects.ts';
import type { Role } from '../auth/roles.ts';
import {
  assigneeOptions,
  canSetPoints,
  ENVIRONMENT_MAX,
  ISSUE_TITLE_MAX,
  issueFormProblems,
  PRIORITY_LABELS,
  SEVERITY_LABELS,
  STORY_POINTS,
  TYPE_LABELS,
  type IssueFormErrors,
} from '../issues/rules.ts';
import Dialog from './Dialog.tsx';

interface Props {
  projectKey: string;
  role: Role | null;
  userId: string | null;
  onClose: () => void;
  // Called with the created issue.
  onSaved: (issue: Issue) => void;
  // Called when the server says the project was archived meanwhile (409), so
  // the page can show it as read-only.
  onArchived: () => void;
}

// Field errors also cover the two fields only the server can judge.
type FormErrors = IssueFormErrors & { assignee?: string; points?: string };
type Field = keyof FormErrors;

// The bug fields as typed; severity is empty until one is chosen.
type BugForm = Omit<BugDetails, 'severity'> & { severity: Severity | '' };

// The three long bug texts, in the order they are shown.
const BUG_TEXTS = [
  {
    field: 'stepsToReproduce',
    id: 'bug-steps',
    label: 'Steps to reproduce',
    rows: 3,
  },
  {
    field: 'expectedResult',
    id: 'bug-expected',
    label: 'Expected result',
    rows: 2,
  },
  { field: 'actualResult', id: 'bug-actual', label: 'Actual result', rows: 2 },
] as const;

// AGL-15.1 (FR-ISS-01, FR-BUG-01, FR-ISS-04, FR-ISS-05): create an issue. The
// form adapts to the type: a Bug also asks for environment, steps, expected and
// actual result and severity. The page checks the same required fields as the
// server, so a refused form shows its message at once. Editing happens in
// place on the issue page.
function IssueFormDialog({
  projectKey,
  role,
  userId,
  onClose,
  onSaved,
  onArchived,
}: Props) {
  const [type, setType] = useState<IssueType>('STORY');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Priority>('MEDIUM');
  const [points, setPoints] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [bug, setBug] = useState<BugForm>({
    environment: '',
    stepsToReproduce: '',
    expectedResult: '',
    actualResult: '',
    severity: '',
  });
  // null while loading, 'error' when the list could not be loaded
  const [members, setMembers] = useState<Member[] | 'error' | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const pointsAllowed = canSetPoints(role);
  const isBug = type === 'BUG';

  // The assignee must be a project member (BR-06), so the list comes from the
  // project's members.
  useEffect(() => {
    let current = true;
    listMembers(projectKey).then(
      (list) => {
        if (current) {
          setMembers(list);
        }
      },
      () => {
        if (current) {
          setMembers('error');
        }
      },
    );
    return () => {
      current = false;
    };
  }, [projectKey]);

  // Shows the errors and moves focus to the first field that has one (screen
  // order), so a keyboard user lands on it and a screen reader reads its
  // message. flushSync: the message must be on screen before the field gets focus.
  function showFieldErrors(errors: FormErrors) {
    flushSync(() => setFieldErrors(errors));
    formRef.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus();
  }

  // Clears the message of a field as soon as the user edits it.
  function clear(field: Field) {
    setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  function setBugField(field: keyof BugForm, value: string) {
    setBug((prev) => ({ ...prev, [field]: value }));
    clear(field);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError('');
    const errors = issueFormProblems({ type, title, ...bug });
    showFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setSaving(true);
    try {
      const saved = await createIssue(projectKey, {
        type,
        title: title.trim(),
        description,
        priority,
        // left out when empty: a team member may not set points (SRS §1.3)
        ...(points ? { storyPoints: Number(points) } : {}),
        assigneeId: assigneeId || null,
        ...(isBug
          ? {
              bug: {
                ...bug,
                environment: bug.environment.trim(),
                severity: bug.severity as Severity,
              },
            }
          : {}),
      });
      onSaved(saved);
    } catch (e) {
      setSaving(false);
      if (e instanceof IssuesError && e.kind === 'archived') {
        onArchived();
      } else if (e instanceof IssuesError && e.kind === 'assignee') {
        showFieldErrors({ assignee: e.message });
      } else if (e instanceof IssuesError && e.kind === 'points') {
        showFieldErrors({ points: e.message });
      } else {
        setServerError(
          e instanceof IssuesError
            ? e.message
            : 'Something went wrong. Please try again.',
        );
      }
    }
  }

  // Props for a field with an error message under it.
  function described(field: Field, id: string) {
    return {
      'aria-invalid': Boolean(fieldErrors[field]),
      'aria-describedby': fieldErrors[field] ? `${id}-error` : undefined,
    };
  }

  function errorOf(field: Field, id: string) {
    return (
      fieldErrors[field] && (
        <p id={`${id}-error`} className="field-error">
          {fieldErrors[field]}
        </p>
      )
    );
  }

  const options = Array.isArray(members)
    ? assigneeOptions(members, role, userId, null)
    : [];

  return (
    <Dialog title="New issue" busy={saving} onClose={onClose}>
      <form ref={formRef} className="form" onSubmit={handleSubmit} noValidate>
        {serverError && (
          <p className="form-error" role="alert">
            {serverError}
          </p>
        )}

        <div className="form-row">
          <div>
            <label htmlFor="issue-type">Type *</label>
            <select
              id="issue-type"
              value={type}
              aria-describedby="issue-type-hint"
              onChange={(e) => setType(e.target.value as IssueType)}
            >
              {Object.entries(TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <p id="issue-type-hint" className="field-hint">
              The type cannot be changed later.
            </p>
          </div>
          <div>
            <label htmlFor="issue-priority">Priority</label>
            <select
              id="issue-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
            >
              {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label htmlFor="issue-title">Title *</label>
        <input
          id="issue-title"
          value={title}
          maxLength={ISSUE_TITLE_MAX + 20}
          required
          onChange={(e) => {
            setTitle(e.target.value);
            clear('title');
          }}
          {...described('title', 'issue-title')}
        />
        {errorOf('title', 'issue-title')}

        <label htmlFor="issue-description">Description</label>
        <textarea
          id="issue-description"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        <div className="form-row">
          <div>
            <label htmlFor="issue-points">Story points</label>
            <select
              id="issue-points"
              value={points}
              disabled={!pointsAllowed}
              onChange={(e) => {
                setPoints(e.target.value);
                clear('points');
              }}
              aria-invalid={Boolean(fieldErrors.points)}
              aria-describedby={
                fieldErrors.points
                  ? 'issue-points-error'
                  : pointsAllowed
                    ? undefined
                    : 'issue-points-hint'
              }
            >
              <option value="">None</option>
              {STORY_POINTS.map((p) => (
                <option key={p} value={String(p)}>
                  {p}
                </option>
              ))}
            </select>
            {errorOf('points', 'issue-points') ??
              (!pointsAllowed && (
                <p id="issue-points-hint" className="field-hint">
                  Only a project manager or an admin sets points.
                </p>
              ))}
          </div>
          <div>
            <label htmlFor="issue-assignee">Assignee</label>
            <select
              id="issue-assignee"
              value={assigneeId}
              disabled={members === null}
              onChange={(e) => {
                setAssigneeId(e.target.value);
                clear('assignee');
              }}
              {...described('assignee', 'issue-assignee')}
            >
              <option value="">Unassigned</option>
              {options.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id === userId ? `${m.name} (you)` : m.name}
                </option>
              ))}
            </select>
            {errorOf('assignee', 'issue-assignee') ??
              (members === 'error' && (
                <p className="field-hint">Could not load the members.</p>
              ))}
          </div>
        </div>

        {isBug && (
          <fieldset className="bug-fields">
            <legend>Bug details</legend>

            <label htmlFor="bug-environment">Environment *</label>
            <input
              id="bug-environment"
              value={bug.environment}
              maxLength={ENVIRONMENT_MAX + 20}
              placeholder="e.g. Staging, Chrome 130"
              onChange={(e) => setBugField('environment', e.target.value)}
              {...described('environment', 'bug-environment')}
            />
            {errorOf('environment', 'bug-environment')}

            {BUG_TEXTS.map(({ field, id, label, rows }) => (
              <div key={field} className="bug-text">
                <label htmlFor={id}>{label} *</label>
                <textarea
                  id={id}
                  rows={rows}
                  value={bug[field]}
                  onChange={(e) => setBugField(field, e.target.value)}
                  {...described(field, id)}
                />
                {errorOf(field, id)}
              </div>
            ))}

            <label htmlFor="bug-severity">Severity *</label>
            <select
              id="bug-severity"
              value={bug.severity}
              onChange={(e) => setBugField('severity', e.target.value)}
              {...described('severity', 'bug-severity')}
            >
              <option value="">Choose severity</option>
              {Object.entries(SEVERITY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            {errorOf('severity', 'bug-severity')}
          </fieldset>
        )}

        <div className="dialog-actions">
          <button
            type="button"
            className="button"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={saving}
          >
            {saving ? 'Saving...' : 'Create issue'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export default IssueFormDialog;
