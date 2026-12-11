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
  onDeleted: (project: Project, message: string) => void;
}

// Confirmation before a project is deleted (AGL-12). The server never erases a
// project: "delete" archives it (BR-15). It stays visible as read-only history
// and cannot be reopened, so the text says exactly that before the user agrees.
function DeleteProjectDialog({ project, onClose, onDeleted }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function confirm() {
    setSaving(true);
    setError('');
    try {
      const saved = await archiveProject(project.key);
      onDeleted(saved, `${project.name} was deleted (archived).`);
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
    <Dialog title="Delete project?" busy={saving} onClose={onClose}>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p>
        Delete <strong>{project.name}</strong> ({project.key})? It becomes
        archived and read-only: nobody can add or change issues, sprints or
        members. This cannot be undone.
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
          {saving ? 'Deleting...' : 'Delete project'}
        </button>
      </div>
    </Dialog>
  );
}

export default DeleteProjectDialog;
