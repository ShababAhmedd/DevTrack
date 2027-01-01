import {
  ArrowLeft,
  BookOpen,
  Bug,
  CircleCheck,
  CircleDot,
  Compass,
  Flag,
  Gauge,
  Hexagon,
  Layers,
  Monitor,
  SquareCheck,
  User,
  UserPen,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import {
  getIssue,
  IssuesError,
  updateIssue,
  type Issue,
  type IssueChanges,
  type IssueType,
  type Priority,
  type Severity,
} from '../api/issues.ts';
import {
  getProject,
  listMembers,
  ProjectsError,
  type Member,
  type Project,
} from '../api/projects.ts';
import { useSession } from '../auth/useSession.ts';
import InlineText from '../components/InlineText.tsx';
import PickerField from '../components/PickerField.tsx';
import {
  assigneeOptions,
  canSetPoints,
  canUnassign,
  canWorkOnIssues,
  isNewer,
  ISSUE_REFRESH_MS,
  PRIORITY_LABELS,
  projectKeyOf,
  SEVERITY_LABELS,
  STATUS_LABELS,
  STORY_POINTS,
  textProblem,
  TYPE_LABELS,
  type TextField,
} from '../issues/rules.ts';
import { initials } from '../users/initials.ts';

// The answer to one issue request. "key" says which issue it answers.
type Loaded =
  | { key: string; issue: Issue; project: Project }
  | { key: string; problem: 'not-found' | 'error' };

const TYPE_ICONS: Record<IssueType, LucideIcon> = {
  STORY: BookOpen,
  TASK: SquareCheck,
  BUG: Bug,
};

// The long bug texts, edited in place like the description.
const BUG_TEXTS = [
  { field: 'stepsToReproduce', label: 'Steps to reproduce' },
  { field: 'expectedResult', label: 'Expected result' },
  { field: 'actualResult', label: 'Actual result' },
] as const;

// The archived refusal; the page shows it as a notice of its own.
const ARCHIVED_MESSAGE = new IssuesError('archived').message;

function isNotFound(e: unknown): boolean {
  return (
    (e instanceof IssuesError || e instanceof ProjectsError) &&
    e.kind === 'not-found'
  );
}

// One row of the property list: icon and label, then the value.
function Prop({
  icon: Icon,
  label,
  id,
  children,
}: {
  icon: LucideIcon;
  label: string;
  id: string;
  children: ReactNode;
}) {
  return (
    <div className="prop">
      <dt id={id}>
        <Icon size={16} aria-hidden="true" />
        {label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

const PRIORITIES = Object.keys(PRIORITY_LABELS) as Priority[];
const SEVERITIES = Object.keys(SEVERITY_LABELS) as Severity[];

function PriorityFlag({ priority }: { priority: Priority }) {
  return (
    <span className="priority-flag" data-priority={priority}>
      <Flag size={14} aria-hidden="true" />
    </span>
  );
}

// The empty-avatar mark of "Unassigned".
function NoOne() {
  return (
    <span className="avatar avatar-small avatar-empty" aria-hidden="true" />
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="avatar avatar-small" aria-hidden="true">
      {initials(name)}
    </span>
  );
}

// AGL-15.1 (FR-ISS-07, FR-ISS-04, FR-ISS-05, FR-BUG-01, BR-03): one issue with
// all its fields, edited in place: click a field to change it, and only that
// field is saved. A missing issue and an issue in a project the user is not a
// member of get the same answer (404), so the page shows one "not found" state
// for both and never any issue data.
function IssueDetail({ issueKey: key }: { issueKey: string }) {
  const { userId, role } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  // how many text fields are open; a change is being saved
  const [openFields, setOpenFields] = useState(0);
  const [saving, setSaving] = useState(false);
  const editing = openFields > 0;
  const [error, setError] = useState('');
  // The version the next save sends in If-Match, updated by every save and
  // every load; and the save still on its way. Saves go one after the other,
  // so a quick second change sends the version the first one made.
  const version = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // A message from the create form arrives with the navigation.
  const [notice] = useState(
    (location.state as { notice?: string } | null)?.notice ?? '',
  );
  const editable =
    loaded !== null && 'issue' in loaded && canWorkOnIssues(loaded.project);
  const projectKey = projectKeyOf(key);

  // Shown once: the message is taken out of the history entry, so a reload or
  // Back does not show it again.
  useEffect(() => {
    if ((location.state as { notice?: string } | null)?.notice) {
      void navigate(location.pathname, { replace: true, state: null });
    }
  }, [location, navigate]);

  useEffect(() => {
    if (loaded && 'issue' in loaded) {
      version.current = loaded.issue.version;
    }
  }, [loaded]);

  useEffect(() => {
    const load = { active: true };
    Promise.all([getIssue(key), getProject(projectKey)]).then(
      ([issue, project]) => {
        if (load.active) {
          setLoaded({ key, issue, project });
        }
      },
      (e: unknown) => {
        if (load.active) {
          setLoaded({ key, problem: isNotFound(e) ? 'not-found' : 'error' });
        }
      },
    );
    return () => {
      load.active = false;
    };
  }, [key, projectKey]);

  // The assignee must be a project member (BR-06): the choices are the members.
  // If the list cannot be loaded, the field offers only the current assignee.
  useEffect(() => {
    if (!editable) {
      return;
    }
    const load = { active: true };
    listMembers(projectKey).then(
      (list) => {
        if (load.active) {
          setMembers(list);
        }
      },
      () => undefined,
    );
    return () => {
      load.active = false;
    };
  }, [editable, projectKey]);

  // SRS §5.4: look for changes every 5 seconds and show a newer version. Not
  // while the tab is hidden, a field is open or a change is being saved (the
  // field keeps what the user is typing), and not on an archived project, which
  // cannot change (BR-15). A failed check is skipped; a 404 means the user lost
  // access, so the data is taken off the screen.
  useEffect(() => {
    if (!editable || editing || saving) {
      return;
    }
    // active: this effect still runs; waiting: a check is on its way.
    const poll = { active: true, waiting: false };
    const timer = setInterval(() => {
      if (document.hidden || poll.waiting) {
        return;
      }
      poll.waiting = true;
      getIssue(key)
        .then(
          (issue) => {
            if (poll.active && issue.version > version.current) {
              // The newer version answers an earlier refusal.
              setError('');
              setLoaded((prev) =>
                prev && 'issue' in prev && isNewer(prev.issue, issue)
                  ? { ...prev, issue }
                  : prev,
              );
            }
          },
          (e: unknown) => {
            if (poll.active && isNotFound(e)) {
              setLoaded({ key, problem: 'not-found' });
            }
          },
        )
        .finally(() => {
          poll.waiting = false;
        });
    }, ISSUE_REFRESH_MS);
    return () => {
      poll.active = false;
      clearInterval(timer);
    };
  }, [key, editable, editing, saving]);

  // Still waiting for the answer to this key (first visit or another issue).
  if (loaded?.key !== key) {
    return <p className="page">Loading...</p>;
  }

  if ('problem' in loaded) {
    return (
      <main className="page">
        <section className="card empty-state">
          <span className="empty-icon" aria-hidden="true">
            <Compass size={28} />
          </span>
          <h1>
            {loaded.problem === 'not-found'
              ? 'Issue not found'
              : 'Could not load the issue'}
          </h1>
          <p>
            {loaded.problem === 'not-found'
              ? 'This issue does not exist, or you are not a member of its project.'
              : 'Something went wrong. Please try again.'}
          </p>
          <Link to="/projects" className="button">
            Back to projects
          </Link>
        </section>
      </main>
    );
  }

  const { issue, project } = loaded;
  const TypeIcon = TYPE_ICONS[issue.type];
  const assigneeId = issue.assignee?.id ?? null;
  const people = members
    ? assigneeOptions(members, role, userId, assigneeId)
    : [];
  // The saved assignee stays listed even before (or without) the member list.
  const keepAssignee =
    issue.assignee !== null && !people.some((m) => m.id === assigneeId);

  // Saves one change after any save still on its way, and shows the saved
  // issue. Resolves to a message when the server refused it.
  function save(changes: IssueChanges): Promise<string | undefined> {
    const next = queue.current.then(() => send(changes));
    queue.current = next;
    return next;
  }

  async function send(changes: IssueChanges): Promise<string | undefined> {
    setError('');
    setSaving(true);
    try {
      const saved = await updateIssue(issue.key, version.current, changes);
      version.current = saved.version;
      setLoaded((prev) =>
        prev && 'issue' in prev ? { ...prev, issue: saved } : prev,
      );
      return undefined;
    } catch (e) {
      if (e instanceof IssuesError && e.current) {
        // BUG-AGL-15.1-01: take the saved issue from the 409, so "try again"
        // sends its version. An open field keeps what the user typed.
        const current = e.current;
        version.current = current.version;
        setLoaded((prev) =>
          prev && 'issue' in prev ? { ...prev, issue: current } : prev,
        );
      } else if (e instanceof IssuesError && e.kind === 'archived') {
        setLoaded((prev) =>
          prev && 'issue' in prev
            ? { ...prev, project: { ...prev.project, isArchived: true } }
            : prev,
        );
      } else if (isNotFound(e)) {
        setLoaded({ key, problem: 'not-found' });
      }
      return e instanceof IssuesError
        ? e.message
        : 'Something went wrong. Please try again.';
    } finally {
      setSaving(false);
    }
  }

  // A choice saves at once; a refusal shows above the fields. An archived
  // project already shows its own notice.
  async function choose(changes: IssueChanges) {
    const refused = await save(changes);
    if (refused && refused !== ARCHIVED_MESSAGE) {
      setError(refused);
    }
  }

  // Each text field says when it opens and closes; the refresh waits while any
  // of them is open.
  function trackEditing(open: boolean) {
    setOpenFields((n) => Math.max(0, n + (open ? 1 : -1)));
  }

  function saveText(field: TextField) {
    return (value: string) =>
      field === 'title'
        ? save({ title: value })
        : save({ bug: { [field]: value } });
  }

  return (
    <main className="page issue-detail">
      <Link
        to={`/projects/${encodeURIComponent(project.key)}`}
        className="back-link"
      >
        <ArrowLeft size={14} aria-hidden="true" />
        {project.name}
      </Link>

      <p className="issue-top">
        <span
          className="type-chip"
          data-type={issue.type}
          title="The type cannot be changed."
        >
          <TypeIcon size={14} aria-hidden="true" />
          {TYPE_LABELS[issue.type]}
          <span className="visually-hidden"> (cannot be changed)</span>
        </span>
        <code>{issue.key}</code>
      </p>

      <h1 className="issue-title">
        <InlineText
          value={issue.title}
          label="Title"
          readOnly={!editable}
          validate={(v) => textProblem('title', v)}
          onSave={saveText('title')}
          onEditingChange={trackEditing}
        />
      </h1>

      {notice && (
        <p className="notice" role="status">
          <CircleCheck size={16} aria-hidden="true" />
          {notice}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {project.isArchived && (
        <p className="notice" role="status">
          This project is archived and read-only.
        </p>
      )}

      <dl className="issue-props">
        <Prop icon={CircleDot} label="Status" id="prop-status">
          {/* Changing status comes with the workflow rules (AGL-19). */}
          <span className="status-pill" data-status={issue.status}>
            {STATUS_LABELS[issue.status]}
          </span>
        </Prop>
        <Prop icon={User} label="Assignee" id="prop-assignee">
          <PickerField
            labelledBy="prop-assignee"
            value={assigneeId ?? ''}
            searchable
            readOnly={!editable}
            busy={saving}
            options={[
              ...(canUnassign(role, userId, assigneeId)
                ? [{ value: '', label: 'Unassigned', icon: <NoOne /> }]
                : []),
              ...(keepAssignee && issue.assignee
                ? [
                    {
                      value: issue.assignee.id,
                      label: issue.assignee.name,
                      icon: <Avatar name={issue.assignee.name} />,
                    },
                  ]
                : []),
              ...people.map((m) => ({
                value: m.id,
                label: m.id === userId ? `${m.name} (you)` : m.name,
                icon: <Avatar name={m.name} />,
              })),
            ]}
            onChoose={(v) => void choose({ assigneeId: v || null })}
          >
            {issue.assignee ? (
              <>
                <Avatar name={issue.assignee.name} />
                {issue.assignee.name}
              </>
            ) : (
              <span className="muted">Unassigned</span>
            )}
          </PickerField>
        </Prop>
        <Prop icon={Flag} label="Priority" id="prop-priority">
          <PickerField
            labelledBy="prop-priority"
            value={issue.priority}
            readOnly={!editable}
            busy={saving}
            options={PRIORITIES.map((p) => ({
              value: p,
              label: PRIORITY_LABELS[p],
              icon: <PriorityFlag priority={p} />,
            }))}
            onChoose={(v) => void choose({ priority: v as Priority })}
          >
            <PriorityFlag priority={issue.priority} />
            {PRIORITY_LABELS[issue.priority]}
          </PickerField>
        </Prop>
        <Prop icon={Hexagon} label="Story points" id="prop-points">
          {/* Only an admin or a project manager sets points (SRS §1.3). */}
          <PickerField
            labelledBy="prop-points"
            value={issue.storyPoints ? String(issue.storyPoints) : ''}
            readOnly={!editable || !canSetPoints(role)}
            busy={saving}
            options={[
              { value: '', label: 'Empty' },
              ...STORY_POINTS.map((p) => ({
                value: String(p),
                label: String(p),
              })),
            ]}
            onChoose={(v) => void choose({ storyPoints: v ? Number(v) : null })}
          >
            {issue.storyPoints ?? <span className="muted">Empty</span>}
          </PickerField>
        </Prop>
        <Prop icon={UserPen} label="Reporter" id="prop-reporter">
          <Avatar name={issue.reporter.name} />
          {issue.reporter.name}
        </Prop>
        <Prop icon={Layers} label="Sprint" id="prop-sprint">
          {issue.sprint?.name ?? <span className="muted">Backlog</span>}
        </Prop>
      </dl>

      <section className="issue-section">
        <h2>Description</h2>
        <InlineText
          value={issue.description}
          label="Description"
          multiline
          placeholder="Add a description"
          readOnly={!editable}
          onSave={(value) => save({ description: value })}
          onEditingChange={trackEditing}
        />
      </section>

      {issue.bug && (
        <section className="issue-section">
          <h2>Bug details</h2>
          <dl className="issue-props">
            <Prop icon={Gauge} label="Severity" id="prop-severity">
              <PickerField
                labelledBy="prop-severity"
                value={issue.bug.severity}
                readOnly={!editable}
                busy={saving}
                options={SEVERITIES.map((v) => ({
                  value: v,
                  label: SEVERITY_LABELS[v],
                  icon: <span className="severity-dot" data-severity={v} />,
                }))}
                onChoose={(v) =>
                  void choose({ bug: { severity: v as Severity } })
                }
              >
                <span
                  className="status-pill"
                  data-severity={issue.bug.severity}
                >
                  {SEVERITY_LABELS[issue.bug.severity]}
                </span>
              </PickerField>
            </Prop>
            <Prop icon={Monitor} label="Environment" id="prop-environment">
              <InlineText
                value={issue.bug.environment}
                label="Environment"
                readOnly={!editable}
                validate={(v) => textProblem('environment', v)}
                onSave={saveText('environment')}
                onEditingChange={trackEditing}
              />
            </Prop>
          </dl>
          {BUG_TEXTS.map(({ field, label }) => (
            <div key={field} className="bug-block">
              <h3>{label}</h3>
              <InlineText
                value={issue.bug?.[field] ?? ''}
                label={label}
                multiline
                readOnly={!editable}
                validate={(v) => textProblem(field, v)}
                onSave={saveText(field)}
                onEditingChange={trackEditing}
              />
            </div>
          ))}
        </section>
      )}
    </main>
  );
}

// The page body is keyed by the issue key: moving to another issue starts it
// fresh, so an open field or a message of the previous issue never carries over.
function IssueDetailPage() {
  const { key = '' } = useParams();
  return <IssueDetail key={key} issueKey={key} />;
}

export default IssueDetailPage;
