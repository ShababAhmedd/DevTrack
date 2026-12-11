import { CircleCheck, UserMinus, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { listMembers, ProjectsError, type Member } from '../api/projects.ts';
import { ROLE_LABELS } from '../auth/roles.ts';
import { initials } from '../users/initials.ts';
import AddMembersDialog from './AddMembersDialog.tsx';
import RemoveMemberDialog from './RemoveMemberDialog.tsx';

interface Props {
  projectKey: string;
  // user id of the project's manager: shown as "Manager", never removable
  managerId: string;
  // show add and remove controls (already worked out from role and archive state)
  canManage: boolean;
  // the signed-in user's id, to mark "(you)"
  userId: string | null;
}

type OpenDialog = { kind: 'add' } | { kind: 'remove'; member: Member } | null;

// The answer to the member list request. "key" says which project it answers.
interface Loaded {
  key: string;
  members: Member[] | null;
  error: string;
}

// AGL-12 (FR-PRJ-03): the member list of a project. Every member sees it; only
// the manager or an admin (canManage) gets the add and remove controls. The
// server checks the same rule on each request, so hiding buttons is not the
// protection, only the courtesy.
function MembersSection({ projectKey, managerId, canManage, userId }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<OpenDialog>(null);
  // Raised after a removal, to load the list again.
  const [version, setVersion] = useState(0);

  const key = `${projectKey}\n${version}`;
  useEffect(() => {
    let current = true;
    listMembers(projectKey).then(
      (members) => {
        if (current) {
          setLoaded({ key, members, error: '' });
        }
      },
      (e: unknown) => {
        if (current) {
          setLoaded((prev) => ({
            key,
            members: prev?.members ?? null, // keep showing the last list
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
  }, [key, projectKey]);

  const loading = loaded?.key !== key;
  const members = loaded?.members ?? null;
  const error = loading ? '' : (loaded?.error ?? '');

  // The add call already returns the new list, so no second request is needed.
  function added(next: Member[], message: string) {
    setDialog(null);
    setNotice(message);
    setLoaded({ key, members: next, error: '' });
  }

  function removed(message: string) {
    setDialog(null);
    setNotice(message);
    setVersion((v) => v + 1);
  }

  return (
    <section className="card members" aria-labelledby="members-title">
      <div className="section-header">
        <h2 id="members-title">Members</h2>
        {canManage && (
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => {
              setNotice('');
              setDialog({ kind: 'add' });
            }}
          >
            <UserPlus size={14} aria-hidden="true" />
            Add members
          </button>
        )}
      </div>

      {notice && (
        <p className="notice section-notice" role="status">
          <CircleCheck size={16} aria-hidden="true" />
          {notice}
        </p>
      )}
      {error && (
        <p className="form-error section-notice" role="alert">
          {error}
        </p>
      )}

      <div className="table-wrap">
        <table className="table" aria-busy={loading}>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
              {canManage && (
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {members?.map((member) => (
              <tr key={member.id}>
                <td>
                  <span className="person">
                    <span className="avatar" aria-hidden="true">
                      {initials(member.name)}
                    </span>
                    <span>
                      {member.name}
                      {member.id === userId && (
                        <span className="muted"> (you)</span>
                      )}
                    </span>
                    {member.id === managerId && (
                      <span className="badge badge-note">Manager</span>
                    )}
                  </span>
                </td>
                <td>{member.email}</td>
                <td>{ROLE_LABELS[member.role]}</td>
                {canManage && (
                  <td className="actions">
                    {/* The manager cannot be removed (422 on the server too). */}
                    {member.id !== managerId && (
                      <button
                        type="button"
                        className="button button-small"
                        aria-label={`Remove ${member.name}`}
                        onClick={() => {
                          setNotice('');
                          setDialog({ kind: 'remove', member });
                        }}
                      >
                        <UserMinus size={14} aria-hidden="true" />
                        Remove
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!loading && members?.length === 0 && (
        <p className="muted empty-row">This project has no members.</p>
      )}

      {dialog?.kind === 'add' && (
        <AddMembersDialog
          projectKey={projectKey}
          onClose={() => setDialog(null)}
          onAdded={added}
        />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveMemberDialog
          projectKey={projectKey}
          member={dialog.member}
          onClose={() => setDialog(null)}
          onRemoved={removed}
        />
      )}
    </section>
  );
}

export default MembersSection;
