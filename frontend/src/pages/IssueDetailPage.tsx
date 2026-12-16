import { ArrowLeft, CircleCheck, Compass, Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { getIssue, IssuesError, type Issue } from '../api/issues.ts';
import { getProject, ProjectsError, type Project } from '../api/projects.ts';
import { useSession } from '../auth/useSession.ts';
import IssueFormDialog from '../components/IssueFormDialog.tsx';
import {
  canWorkOnIssues,
  formatDateTime,
  hasChanged,
  ISSUE_REFRESH_MS,
  PRIORITY_LABELS,
  projectKeyOf,
  SEVERITY_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
} from '../issues/rules.ts';

// The answer to one issue request. "key" says which issue it answers.
type Loaded =
  | { key: string; issue: Issue; project: Project }
  | { key: string; problem: 'not-found' | 'error' };

function isNotFound(e: unknown): boolean {
  return (
    (e instanceof IssuesError || e instanceof ProjectsError) &&
    e.kind === 'not-found'
  );
}

// AGL-15.1 (FR-ISS-07, FR-BUG-01, BR-03): one issue with all its fields, and the
// bug details on a Bug. A missing issue and an issue in a project the user is
// not a member of get the same answer (404), so the page shows one "not found"
// state for both and never any issue data.
function IssueDetail({ issueKey: key }: { issueKey: string }) {
  const { userId, role } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState(false);
  // A message from the create form arrives with the navigation.
  const [notice, setNotice] = useState(
    (location.state as { notice?: string } | null)?.notice ?? '',
  );
  // Refresh only a loaded issue of a project that can still change (BR-15).
  const live =
    loaded !== null && 'issue' in loaded && canWorkOnIssues(loaded.project);

  // Shown once: the message is taken out of the history entry, so a reload or
  // Back does not show it again.
  useEffect(() => {
    if ((location.state as { notice?: string } | null)?.notice) {
      void navigate(location.pathname, { replace: true, state: null });
    }
  }, [location, navigate]);

  useEffect(() => {
    let current = true;
    Promise.all([getIssue(key), getProject(projectKeyOf(key))]).then(
      ([issue, project]) => {
        if (current) {
          setLoaded({ key, issue, project });
        }
      },
      (e: unknown) => {
        if (current) {
          setLoaded({ key, problem: isNotFound(e) ? 'not-found' : 'error' });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [key]);

  // SRS §5.4: look for changes every 5 seconds. The screen changes only when
  // the version has moved, and not while the tab is hidden or the edit form is
  // open (the form keeps what the user is typing). A failed check is skipped;
  // a 404 means the user lost access, so the data is taken off the screen.
  useEffect(() => {
    if (!live || editing) {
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
            if (poll.active) {
              // Returning prev unchanged skips the redraw.
              setLoaded((prev) =>
                prev && 'issue' in prev && hasChanged(prev.issue, issue)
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
  }, [key, live, editing]);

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
  const canEdit = canWorkOnIssues(project);

  function saved(next: Issue) {
    setEditing(false);
    setNotice(`${next.key} was updated.`);
    setLoaded({ key, issue: next, project });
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

      <div className="page-header">
        <div>
          <p className="issue-key">
            <code>{issue.key}</code>
            <span className="badge badge-note">{TYPE_LABELS[issue.type]}</span>
          </p>
          <h1>{issue.title}</h1>
        </div>
        {canEdit && (
          <div className="header-actions">
            <button
              type="button"
              className="button"
              onClick={() => {
                setNotice('');
                setEditing(true);
              }}
            >
              <Pencil size={14} aria-hidden="true" />
              Edit
            </button>
          </div>
        )}
      </div>

      {notice && (
        <p className="notice" role="status">
          <CircleCheck size={16} aria-hidden="true" />
          {notice}
        </p>
      )}

      {project.isArchived && (
        <p className="notice" role="status">
          This project is archived and read-only.
        </p>
      )}

      <section className="card project-about issue-fields" aria-label="Details">
        <dl>
          <dt>Status</dt>
          <dd>{STATUS_LABELS[issue.status]}</dd>
          <dt>Priority</dt>
          <dd>{PRIORITY_LABELS[issue.priority]}</dd>
          <dt>Story points</dt>
          <dd>{issue.storyPoints ?? <span className="muted">None</span>}</dd>
          <dt>Assignee</dt>
          <dd>
            {issue.assignee?.name ?? <span className="muted">Unassigned</span>}
          </dd>
          <dt>Reporter</dt>
          <dd>{issue.reporter.name}</dd>
          <dt>Sprint</dt>
          <dd>
            {issue.sprint?.name ?? <span className="muted">Backlog</span>}
          </dd>
          <dt>Created</dt>
          <dd>{formatDateTime(issue.createdAt)}</dd>
          <dt>Updated</dt>
          <dd>{formatDateTime(issue.updatedAt)}</dd>
        </dl>
      </section>

      <section className="card project-about">
        <h2>Description</h2>
        {issue.description ? (
          <p>{issue.description}</p>
        ) : (
          <p className="muted">No description.</p>
        )}
      </section>

      {issue.bug && (
        <section className="card project-about">
          <h2>Severity</h2>
          <p>{SEVERITY_LABELS[issue.bug.severity]}</p>
          <h2>Environment</h2>
          <p>{issue.bug.environment}</p>
          <h2>Steps to reproduce</h2>
          <p>{issue.bug.stepsToReproduce}</p>
          <h2>Expected result</h2>
          <p>{issue.bug.expectedResult}</p>
          <h2>Actual result</h2>
          <p>{issue.bug.actualResult}</p>
        </section>
      )}

      {editing && (
        <IssueFormDialog
          projectKey={project.key}
          issue={issue}
          role={role}
          userId={userId}
          onClose={() => setEditing(false)}
          onSaved={saved}
          onArchived={() => {
            setEditing(false);
            setLoaded({
              key,
              issue,
              project: { ...project, isArchived: true },
            });
          }}
        />
      )}
    </main>
  );
}

// The page body is keyed by the issue key: moving to another issue starts it
// fresh, so an open dialog or a message of the previous issue never carries over.
function IssueDetailPage() {
  const { key = '' } = useParams();
  return <IssueDetail key={key} issueKey={key} />;
}

export default IssueDetailPage;
