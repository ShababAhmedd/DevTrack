import { useState } from 'react';
import {
  archiveProject,
  ProjectsError,
  type Project,
} from '../api/projects.ts';
import Dialog from './Dialog.tsx';

interface Props {
  project: Project;
  onClose: () => void;
  onArchived: (project: Project, message: string) => void;
}

// Confirmation before a project is archived (AGL-12, FR-PRJ-02, BR-15). The
// project is not erased: it stays in the list as "Archived", read-only, and the
// API has no way to reopen it. The text says exactly that before the user agrees.
function ArchiveProjectDialog({ project, onClose, onArchived }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function confirm() {
    setSaving(true);
    setError('');
    try {
      const saved = await archiveProject(project.key);
      onArchived(saved, `${project.name} was archived.`);
    } catch (e) {
      setError(
        e instanceof ProjectsError
          ? e.message
          : 'Something went wrong. Please try again.',
      );
      setSaving(false);
    }
  }

  return (
    <Dialog title="Archive project?" busy={saving} onClose={onClose}>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p>
        Archive <strong>{project.name}</strong> ({project.key})? It stays in the
        project list as archived and becomes read-only: nobody can add or change
        issues, sprints or members. This cannot be undone.
      </p>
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
          type="button"
          className="button button-danger"
          onClick={() => void confirm()}
          disabled={saving}
        >
          {saving ? 'Archiving...' : 'Archive project'}
        </button>
      </div>
    </Dialog>
  );
}

export default ArchiveProjectDialog;
