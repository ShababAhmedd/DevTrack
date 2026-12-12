import { useState } from 'react';
import { ProjectsError, removeMember, type Member } from '../api/projects.ts';
import Dialog from './Dialog.tsx';

interface Props {
  projectKey: string;
  member: Member;
  onClose: () => void;
  onRemoved: (message: string) => void;
}

// Confirms removing a member (FR-PRJ-03, BR-06). The server unassigns the
// person's issues of this project in the same step, so the text says so.
function RemoveMemberDialog({ projectKey, member, onClose, onRemoved }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function confirm() {
    setSaving(true);
    setError('');
    try {
      await removeMember(projectKey, member.id);
      onRemoved(`${member.name} was removed from the project.`);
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
    <Dialog title="Remove member?" busy={saving} onClose={onClose}>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p>
        <strong>{member.name}</strong> loses access to this project, and their
        issues in it become unassigned.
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
          {saving ? 'Removing...' : 'Remove'}
        </button>
      </div>
    </Dialog>
  );
}

export default RemoveMemberDialog;
