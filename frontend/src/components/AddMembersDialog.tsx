import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  addMembers,
  listCandidates,
  ProjectsError,
  type Candidate,
  type Member,
} from '../api/projects.ts';
import { ROLE_LABELS } from '../auth/roles.ts';
import { initials } from '../users/initials.ts';
import Dialog from './Dialog.tsx';

interface Props {
  projectKey: string;
  onClose: () => void;
  // Called with the new full member list and a message for the page.
  onAdded: (members: Member[], message: string) => void;
}

// Wait this long after the last key press before searching.
const SEARCH_DELAY_MS = 300;

// The answer to one search. "query" says which search it answers.
interface Found {
  query: string;
  items: Candidate[];
  error: string;
}

// AGL-12 (FR-PRJ-03): pick one or more users and add them to the project.
// Only active users who are not members yet are offered, so a duplicate cannot
// be chosen. The choice is kept while the search text changes.
function AddMembersDialog({ projectKey, onClose, onAdded }: Props) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [selected, setSelected] = useState<Map<string, Candidate>>(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Search after a short pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // An answer that arrives after the text changed again is ignored.
  useEffect(() => {
    let current = true;
    listCandidates(projectKey, query).then(
      (items) => {
        if (current) {
          setFound({ query, items, error: '' });
        }
      },
      (e: unknown) => {
        if (current) {
          setFound({
            query,
            items: [],
            error:
              e instanceof ProjectsError
                ? e.message
                : 'Something went wrong. Please try again.',
          });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [projectKey, query]);

  const searching = found?.query !== query;
  const items = found?.items ?? [];

  function toggle(user: Candidate) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(user.id)) {
        next.delete(user.id);
      } else {
        next.set(user.id, user);
      }
      return next;
    });
  }

  async function add() {
    setSaving(true);
    setError('');
    try {
      const members = await addMembers(projectKey, [...selected.keys()]);
      const count = selected.size;
      onAdded(
        members,
        count === 1 ? 'Member added.' : `${count} members added.`,
      );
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
    <Dialog title="Add members" busy={saving} onClose={onClose}>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {/* Everyone ticked so far, whatever the current search shows, so the choice
          is always visible and can be undone before adding. */}
      {selected.size > 0 && (
        <div className="selected-box">
          <p className="field-hint">Selected ({selected.size})</p>
          <ul className="chip-list">
            {[...selected.values()].map((user) => (
              <li key={user.id} className="chip">
                {user.name}
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`Remove ${user.name} from the selection`}
                  onClick={() => toggle(user)}
                  disabled={saving}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <label htmlFor="candidate-search" className="visually-hidden">
        Search users
      </label>
      <div className="search-field search-field-wide">
        <Search size={16} aria-hidden="true" />
        <input
          id="candidate-search"
          type="search"
          className="search"
          placeholder="Search by name or email"
          value={search}
          maxLength={254}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {found?.error && (
        <p className="form-error" role="alert">
          {found.error}
        </p>
      )}

      <ul className="pick-list" aria-busy={searching}>
        {items.map((user) => (
          <li key={user.id}>
            <label className="pick-row">
              <input
                type="checkbox"
                checked={selected.has(user.id)}
                onChange={() => toggle(user)}
              />
              <span className="avatar" aria-hidden="true">
                {initials(user.name)}
              </span>
              <span className="pick-text">
                <span>{user.name}</span>
                <span className="muted">
                  {user.email} · {ROLE_LABELS[user.role]}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {!searching && !found?.error && items.length === 0 && (
        <p className="muted">No users to add.</p>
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
          type="button"
          className="button button-primary"
          onClick={() => void add()}
          disabled={saving || selected.size === 0}
        >
          {saving
            ? 'Adding...'
            : selected.size > 0
              ? `Add ${selected.size}`
              : 'Add'}
        </button>
      </div>
    </Dialog>
  );
}

export default AddMembersDialog;
