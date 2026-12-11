import {
  ChevronLeft,
  ChevronRight,
  Eye,
  FolderKanban,
  Plus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  listProjects,
  ProjectsError,
  type ProjectPage,
} from '../api/projects.ts';
import { useSession } from '../auth/useSession.ts';
import ProjectFormDialog from '../components/ProjectFormDialog.tsx';
import {
  canCreateProject,
  formatDate,
  projectsPagerLabel,
} from '../projects/rules.ts';

// SRS §5.3: lists take page and size, default 25.
const PAGE_SIZE = 25;

// The answer to one list request. "page" says which request it answers.
interface Loaded {
  page: number;
  data: ProjectPage | null;
  error: string;
}

// AGL-12 (FR-PRJ-04, BR-03): the project list. The server returns only the
// projects the user is a member of (an admin sees all), so this screen shows the
// list as it comes and never filters or guesses on its own.
function ProjectsPage() {
  const { userId, role } = useSession();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  // Load the page. An answer that arrives after the page changed again is
  // ignored, so clicking fast never shows an old page.
  useEffect(() => {
    let current = true;
    listProjects({ page, size: PAGE_SIZE }).then(
      (data) => {
        if (current) {
          setLoaded({ page, data, error: '' });
        }
      },
      (e: unknown) => {
        if (current) {
          setLoaded((prev) => ({
            page,
            data: prev?.data ?? null, // keep showing the last list
            error:
              e instanceof ProjectsError
                ? e.message
                : 'Something went wrong. Please try again.',
          }));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [page]);

  const loading = loaded?.page !== page;
  const data = loaded?.data ?? null;
  const error = loading ? '' : (loaded?.error ?? '');
  // The page whose rows are on screen. After a failed request this differs from
  // "page", so the label and the buttons follow the rows the user can see.
  const shownPage = data?.page ?? page;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <main className="page projects-page">
      <div className="page-header">
        <div>
          <h1>Projects</h1>
          <p className="page-subtitle">The projects you are a member of.</p>
        </div>
        {canCreateProject(role) && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => setCreating(true)}
          >
            <Plus size={16} aria-hidden="true" />
            New project
          </button>
        )}
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <section className="card">
        <div className="table-wrap">
          <table className="table" aria-busy={loading}>
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Key</th>
                <th scope="col">Dates</th>
                <th scope="col">Status</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((project) => (
                <tr key={project.id}>
                  <td>
                    <Link
                      to={`/projects/${encodeURIComponent(project.key)}`}
                      className="project-link"
                    >
                      {project.name}
                    </Link>
                    {project.managerId === userId && (
                      <span className="badge badge-note">Manager</span>
                    )}
                  </td>
                  <td>
                    <code>{project.key}</code>
                  </td>
                  <td>
                    {formatDate(project.startDate)} –{' '}
                    {formatDate(project.endDate)}
                  </td>
                  <td>
                    <span
                      className={
                        project.isArchived
                          ? 'badge badge-inactive'
                          : 'badge badge-active'
                      }
                    >
                      {project.isArchived ? 'Archived' : 'Active'}
                    </span>
                  </td>
                  <td className="details-cell">
                    <Link
                      to={`/projects/${encodeURIComponent(project.key)}`}
                      className="button button-small"
                      aria-label={`View details of ${project.name}`}
                    >
                      <Eye size={14} aria-hidden="true" />
                      Details
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.items.length === 0 && (
          <div className="empty-row">
            <FolderKanban size={24} aria-hidden="true" />
            <p className="muted">You are not a member of any project yet.</p>
          </div>
        )}

        <div className="pager">
          <span>
            {projectsPagerLabel(
              data?.total ?? null,
              loading,
              shownPage,
              PAGE_SIZE,
            )}
          </span>
          <button
            type="button"
            className="button button-small"
            disabled={shownPage <= 1 || loading}
            onClick={() => setPage(shownPage - 1)}
          >
            <ChevronLeft size={14} aria-hidden="true" />
            Previous
          </button>
          <button
            type="button"
            className="button button-small"
            disabled={shownPage >= pages || loading}
            onClick={() => setPage(shownPage + 1)}
          >
            Next
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      </section>

      {creating && (
        <ProjectFormDialog
          project={null}
          onClose={() => setCreating(false)}
          onSaved={(project) => {
            setCreating(false);
            // Open the new project; its page shows the creator as manager.
            void navigate(`/projects/${encodeURIComponent(project.key)}`);
          }}
        />
      )}
    </main>
  );
}

export default ProjectsPage;
