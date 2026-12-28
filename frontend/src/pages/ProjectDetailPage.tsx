import {
  ArrowLeft,
  CircleCheck,
  Compass,
  ListOrdered,
  Pencil,
  Archive,
  Plus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { getProject, ProjectsError, type Project } from '../api/projects.ts';
import { useSession } from '../auth/useSession.ts';
import ArchiveProjectDialog from '../components/ArchiveProjectDialog.tsx';
import IssueFormDialog from '../components/IssueFormDialog.tsx';
import MembersSection from '../components/MembersSection.tsx';
import ProjectFormDialog from '../components/ProjectFormDialog.tsx';
import { canWorkOnIssues } from '../issues/rules.ts';
import { canManageMembers, formatDate } from '../projects/rules.ts';

// The answer to one project request. "key" says which project it answers.
type Loaded =
  | { key: string; project: Project }
  | { key: string; problem: 'not-found' | 'error' };

// AGL-12 (FR-PRJ-04, BR-03): one project and its members. A project that does
// not exist and a project the user is not a member of get the same answer (404
// from the server), so this page shows one "not found" state for both and never
// any project data.
function ProjectDetail({ projectKey: key }: { projectKey: string }) {
  const { userId, role } = useSession();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'edit' | 'archive' | 'issue' | null>(
    null,
  );
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let current = true;
    getProject(key).then(
      (project) => {
        if (current) {
          setLoaded({ key, project });
        }
      },
      (e: unknown) => {
        if (current) {
          setLoaded({
            key,
            problem:
              e instanceof ProjectsError && e.kind === 'not-found'
                ? 'not-found'
                : 'error',
          });
        }
      },
    );
    return () => {
      current = false;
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
              : 'Could not load the project'}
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

  const { project } = loaded;
  // Edit and archive follow the member rule: the manager or an admin, and never
  // on an archived project (BR-15). The server checks again (403, 409).
  const canManage = canManageMembers(project, userId, role);
  // AGL-15.1: every member creates issues, but not in an archived project.
  const canCreateIssue = canWorkOnIssues(project);

  // The saved project replaces the one on screen; no second request is needed.
  function saved(next: Project, message: string) {
    setDialog(null);
    setNotice(message);
    setLoaded({ key, project: next });
  }
  return (
    <main className="page project-detail">
      <Link to="/projects" className="back-link">
        <ArrowLeft size={14} aria-hidden="true" />
        All projects
      </Link>

      <div className="page-header">
        <div>
          <h1>
            {project.name} <code className="project-key">{project.key}</code>
          </h1>
          <p className="page-subtitle">
            {formatDate(project.startDate)} – {formatDate(project.endDate)}
            <span
              className={
                project.isArchived
                  ? 'badge badge-inactive'
                  : 'badge badge-active'
              }
            >
              {project.isArchived ? 'Archived' : 'Active'}
            </span>
          </p>
        </div>
        <div className="header-actions">
          {/* AGL-16.2: every member can open the backlog, also when archived */}
          <Link
            to={`/projects/${encodeURIComponent(project.key)}/backlog`}
            className="button"
          >
            <ListOrdered size={14} aria-hidden="true" />
            Backlog
          </Link>
          {canCreateIssue && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                setNotice('');
                setDialog('issue');
              }}
            >
              <Plus size={14} aria-hidden="true" />
              Create issue
            </button>
          )}
          {canManage && (
            <>
              <button
                type="button"
                className="button"
                onClick={() => {
                  setNotice('');
                  setDialog('edit');
                }}
              >
                <Pencil size={14} aria-hidden="true" />
                Edit
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => {
                  setNotice('');
                  setDialog('archive');
                }}
              >
                <Archive size={14} aria-hidden="true" />
                Archive
              </button>
            </>
          )}
        </div>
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

      {(project.description || project.objectives) && (
        <section className="card project-about">
          {project.description && (
            <>
              <h2>Description</h2>
              <p>{project.description}</p>
            </>
          )}
          {project.objectives && (
            <>
              <h2>Objectives</h2>
              <p>{project.objectives}</p>
            </>
          )}
        </section>
      )}

      <MembersSection
        projectKey={project.key}
        managerId={project.managerId}
        canManage={canManage}
        userId={userId}
      />

      {dialog === 'edit' && (
        <ProjectFormDialog
          project={project}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      )}
      {dialog === 'issue' && (
        <IssueFormDialog
          projectKey={project.key}
          role={role}
          userId={userId}
          onClose={() => setDialog(null)}
          onArchived={() => {
            setDialog(null);
            setLoaded({ key, project: { ...project, isArchived: true } });
          }}
          onSaved={(issue) =>
            navigate(`/issues/${encodeURIComponent(issue.key)}`, {
              state: { notice: `${issue.key} was created.` },
            })
          }
        />
      )}
      {dialog === 'archive' && (
        <ArchiveProjectDialog
          project={project}
          onClose={() => setDialog(null)}
          onArchived={saved}
        />
      )}
    </main>
  );
}

// The page body is keyed by the project key: moving to another project (Back,
// Forward, a link) starts it fresh, so an open dialog or a success message of
// the previous project never carries over.
function ProjectDetailPage() {
  const { key = '' } = useParams();
  return <ProjectDetail key={key} projectKey={key} />;
}

export default ProjectDetailPage;
