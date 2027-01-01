import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Bug,
  Compass,
  Flag,
  GripVertical,
  ListOrdered,
  SquareCheck,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type DragEvent } from 'react';
import { Link, useParams } from 'react-router';
import {
  BacklogError,
  listBacklog,
  rankIssue,
  type BacklogItem,
} from '../api/backlog.ts';
import type { IssueType } from '../api/issues.ts';
import { getProject, ProjectsError, type Project } from '../api/projects.ts';
import { useSession } from '../auth/useSession.ts';
import {
  appendPage,
  BACKLOG_PAGE_SIZE,
  backlogCountLabel,
  canRank,
  moveItem,
  movedMessage,
  rankRequest,
} from '../backlog/rules.ts';
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
} from '../issues/rules.ts';
import { initials } from '../users/initials.ts';

// The rows shown so far, how many pages they came from, and the server total.
interface Rows {
  items: BacklogItem[];
  pages: number;
  total: number;
}

// The answer to one backlog request. "key" says which project it answers.
type Loaded =
  | { key: string; project: Project; rows: Rows }
  | { key: string; problem: 'not-found' | 'error' };

const TYPE_ICONS: Record<IssueType, LucideIcon> = {
  STORY: BookOpen,
  TASK: SquareCheck,
  BUG: Bug,
};

function isNotFound(e: unknown): boolean {
  return (
    (e instanceof BacklogError || e instanceof ProjectsError) &&
    e.kind === 'not-found'
  );
}

// Loads pages 1 to "pages" again, so the rows already shown stay on screen.
async function loadRows(projectKey: string, pages: number): Promise<Rows> {
  let items: BacklogItem[] = [];
  let total = 0;
  let page = 0;
  while (page < pages) {
    page += 1;
    const next = await listBacklog(projectKey, page, BACKLOG_PAGE_SIZE);
    items = appendPage(items, next.items);
    total = next.total;
    if (items.length >= total) {
      break;
    }
  }
  return { items, pages: page, total };
}

// AGL-16.2 (FR-ISS-03, BR-03, BR-15, SRS §5.4): the product backlog of one
// project in rank order. The project manager or an admin reorders it by drag
// and drop, or with the Move up / Move down buttons (keyboard). Everyone else
// sees it read-only. A non-member gets the same "not found" as an unknown
// project, with no data.
function Backlog({ projectKey: key }: { projectKey: string }) {
  const { userId, role } = useSession();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  // Read out by screen readers after a move.
  const [announcement, setAnnouncement] = useState('');
  // Drag and drop: the row being dragged and the row it is over.
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  useEffect(() => {
    const load = { active: true };
    Promise.all([getProject(key), loadRows(key, 1)]).then(
      ([project, rows]) => {
        if (load.active) {
          setLoaded({ key, project, rows });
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
  }, [key]);

  // Still waiting for the answer to this key (first visit or another project).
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
              ? 'Project not found'
              : 'Could not load the backlog'}
          </h1>
          <p>
            {loaded.problem === 'not-found'
              ? 'This project does not exist, or you are not a member of it.'
              : 'Something went wrong. Please try again.'}
          </p>
          <Link to="/projects" className="button">
            Back to projects
          </Link>
        </section>
      </main>
    );
  }

  const { project, rows } = loaded;
  const { items, total } = rows;
  const ranking = canRank(project, userId, role);
  // BUG-AGL-16.2-03: no move while "Load more" runs, and no "Load more" while
  // a move saves. Otherwise the loaded list overwrites the move on screen.
  const busy = saving || loadingMore;

  function setRows(next: Rows) {
    setLoaded((prev) =>
      prev && 'project' in prev ? { ...prev, rows: next } : prev,
    );
  }

  // After a refused move: show the server's order again. If the project is
  // gone for this user, show "not found".
  async function reload() {
    try {
      setRows(await loadRows(key, rows.pages));
    } catch (e) {
      if (isNotFound(e)) {
        setLoaded({ key, problem: 'not-found' });
      }
    }
  }

  async function loadMore() {
    setError('');
    setLoadingMore(true);
    try {
      // BUG-AGL-16.2-02: load pages 1 to the next one again, not only the next
      // page. If someone reordered the backlog meanwhile, the pages have shifted,
      // and adding just the next page would skip an issue.
      setRows(await loadRows(key, rows.pages + 1));
    } catch (e) {
      setError(e instanceof BacklogError ? e.message : 'Something went wrong.');
    } finally {
      setLoadingMore(false);
    }
  }

  // Moves the row at "from" to "to". The new order shows at once; if the
  // save fails, the old order comes back with a message.
  async function move(from: number, to: number, focusAfter?: 'up' | 'down') {
    const request = rankRequest(items, from, to);
    if (!request || busy || !ranking) {
      return;
    }
    setError('');
    setAnnouncement('');
    setSaving(true);
    setRows({ ...rows, items: moveItem(items, from, to) });
    try {
      await rankIssue(key, request.issueKey, request.target);
      setAnnouncement(movedMessage(request.issueKey, to, total));
    } catch (e) {
      // BUG-AGL-16.2-04: put the old order back first. The reload below can
      // fail too (e.g. offline), and then the unsaved order would stay.
      setRows(rows);
      if (e instanceof BacklogError && e.kind === 'archived') {
        setLoaded((prev) =>
          prev && 'project' in prev
            ? { ...prev, project: { ...prev.project, isArchived: true } }
            : prev,
        );
      } else {
        setError(
          e instanceof BacklogError ? e.message : 'Something went wrong.',
        );
      }
      await reload();
    } finally {
      setSaving(false);
    }
    if (focusAfter) {
      focusMoveButton(request.issueKey, focusAfter);
    }
  }

  function onDragStart(event: DragEvent<HTMLTableRowElement>, index: number) {
    // BUG-AGL-16.2-01: a link in the row can be dragged even when the row
    // cannot. That drag reaches here too, so read-only users are stopped here.
    if (!ranking || busy) {
      return;
    }
    setDragFrom(index);
    event.dataTransfer.effectAllowed = 'move';
    // Firefox starts a drag only when some data is set.
    event.dataTransfer.setData('text/plain', items[index].key);
  }

  function onDragOver(event: DragEvent<HTMLTableRowElement>, index: number) {
    if (dragFrom === null) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropAt(index);
  }

  function onDrop(event: DragEvent<HTMLTableRowElement>, index: number) {
    event.preventDefault();
    const from = dragFrom;
    endDrag();
    if (from !== null) {
      void move(from, index);
    }
  }

  function endDrag() {
    setDragFrom(null);
    setDropAt(null);
  }

  // Where the drop line shows while dragging: above the row when moving up,
  // below it when moving down.
  function dropClass(index: number): string | undefined {
    if (dragFrom === null || dropAt !== index || dropAt === dragFrom) {
      return undefined;
    }
    return index < dragFrom ? 'drop-before' : 'drop-after';
  }

  return (
    <main className="page backlog">
      <Link
        to={`/projects/${encodeURIComponent(project.key)}`}
        className="back-link"
      >
        <ArrowLeft size={14} aria-hidden="true" />
        {project.name}
      </Link>

      <div className="page-header">
        <div>
          <h1>
            Backlog <code className="project-key">{project.key}</code>
          </h1>
          <p className="page-subtitle">
            {ranking
              ? 'Drag a row, or use Move up and Move down, to change the order.'
              : 'Issues in rank order.'}
          </p>
        </div>
      </div>

      {project.isArchived && (
        <p className="notice" role="status">
          This project is archived and read-only.
        </p>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

      <section className="card">
        <div className="table-wrap">
          <table className="table backlog-table" aria-busy={busy}>
            <thead>
              <tr>
                {ranking && (
                  <th scope="col">
                    <span className="visually-hidden">Drag</span>
                  </th>
                )}
                <th scope="col">Key</th>
                <th scope="col">Title</th>
                <th scope="col">Type</th>
                <th scope="col">Status</th>
                <th scope="col">Priority</th>
                <th scope="col">Points</th>
                <th scope="col">Assignee</th>
                {ranking && <th scope="col">Order</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((issue, index) => {
                const TypeIcon = TYPE_ICONS[issue.type];
                return (
                  <tr
                    key={issue.key}
                    className={dropClass(index)}
                    data-dragging={dragFrom === index || undefined}
                    draggable={ranking && !busy}
                    onDragStart={(e) => onDragStart(e, index)}
                    onDragOver={(e) => onDragOver(e, index)}
                    onDrop={(e) => onDrop(e, index)}
                    onDragEnd={endDrag}
                  >
                    {ranking && (
                      <td className="drag-cell" aria-hidden="true">
                        <GripVertical size={16} />
                      </td>
                    )}
                    <td>
                      <Link
                        to={`/issues/${encodeURIComponent(issue.key)}`}
                        className="issue-key-link"
                      >
                        <code>{issue.key}</code>
                      </Link>
                    </td>
                    <td className="backlog-title">{issue.title}</td>
                    <td>
                      <span className="type-chip" data-type={issue.type}>
                        <TypeIcon size={14} aria-hidden="true" />
                        {TYPE_LABELS[issue.type]}
                      </span>
                    </td>
                    <td>
                      <span className="status-pill" data-status={issue.status}>
                        {STATUS_LABELS[issue.status]}
                      </span>
                    </td>
                    <td>
                      <span className="priority-cell">
                        <span
                          className="priority-flag"
                          data-priority={issue.priority}
                        >
                          <Flag size={14} aria-hidden="true" />
                        </span>
                        {PRIORITY_LABELS[issue.priority]}
                      </span>
                    </td>
                    <td>
                      {issue.storyPoints ?? <span className="muted">–</span>}
                    </td>
                    <td>
                      {issue.assignee ? (
                        <span className="assignee-cell">
                          <span
                            className="avatar avatar-small"
                            aria-hidden="true"
                          >
                            {initials(issue.assignee.name)}
                          </span>
                          {issue.assignee.name}
                        </span>
                      ) : (
                        <span className="muted">Unassigned</span>
                      )}
                    </td>
                    {ranking && (
                      <td>
                        <div className="actions">
                          <button
                            type="button"
                            className="button button-small icon-button"
                            data-move={`${issue.key}:up`}
                            aria-label={`Move ${issue.key} up`}
                            title="Move up"
                            disabled={busy || index === 0}
                            onClick={() => void move(index, index - 1, 'up')}
                          >
                            <ArrowUp size={14} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="button button-small icon-button"
                            data-move={`${issue.key}:down`}
                            aria-label={`Move ${issue.key} down`}
                            title="Move down"
                            disabled={busy || index === items.length - 1}
                            onClick={() => void move(index, index + 1, 'down')}
                          >
                            <ArrowDown size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {items.length === 0 && (
          <div className="empty-row">
            <ListOrdered size={24} aria-hidden="true" />
            <p className="muted">
              No issues in the backlog. Issues that are Done or in a sprint are
              not listed here.
            </p>
          </div>
        )}

        <div className="pager">
          <span>{backlogCountLabel(items.length, total)}</span>
          {items.length < total && (
            <button
              type="button"
              className="button button-small"
              disabled={busy}
              onClick={() => void loadMore()}
            >
              {loadingMore ? 'Loading...' : 'Load more'}
            </button>
          )}
        </div>
      </section>
    </main>
  );
}

// Keeps keyboard focus on the moved row: on the same button if it can still be
// used, else on the other one (the row reached the top or the bottom).
function focusMoveButton(issueKey: string, direction: 'up' | 'down') {
  const other = direction === 'up' ? 'down' : 'up';
  requestAnimationFrame(() => {
    for (const d of [direction, other]) {
      const button = document.querySelector<HTMLButtonElement>(
        `[data-move="${CSS.escape(`${issueKey}:${d}`)}"]`,
      );
      if (button && !button.disabled) {
        button.focus();
        return;
      }
    }
  });
}

// The page body is keyed by the project key: moving to another project starts
// it fresh, so a message of the previous project never carries over.
function BacklogPage() {
  const { key = '' } = useParams();
  return <Backlog key={key} projectKey={key} />;
}

export default BacklogPage;
