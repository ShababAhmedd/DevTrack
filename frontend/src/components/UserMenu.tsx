import { ChevronsUpDown, LogOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { logout } from '../api/auth.ts';
import { ROLE_LABELS, type Role } from '../auth/roles.ts';
import { initials } from '../users/initials.ts';

interface Props {
  name: string | null;
  role: Role;
}

// User menu at the bottom of the sidebar: who is signed in, and Sign out.
function UserMenu({ name, role }: Props) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const shownName = name ?? ROLE_LABELS[role];

  // Close on a click outside the menu or on Escape.
  useEffect(() => {
    if (!open) {
      return;
    }
    function onClick(event: MouseEvent) {
      if (!ref.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function signOut() {
    setSigningOut(true);
    await logout();
    setOpen(false);
    setSigningOut(false);
    navigate('/login', { replace: true });
  }

  return (
    <div className="user-menu" ref={ref}>
      <button
        type="button"
        className="user-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${shownName}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="user-menu-avatar" aria-hidden="true">
          {initials(shownName)}
        </span>
        <span className="user-menu-text" aria-hidden="true">
          <strong>{shownName}</strong>
          <span>{ROLE_LABELS[role]}</span>
        </span>
        <ChevronsUpDown
          className="user-menu-caret"
          size={16}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div className="user-menu-panel">
          {/* Who is signed in: shown above the menu, not a menu item */}
          <div className="user-menu-who">
            <strong>{shownName}</strong>
            <span>{ROLE_LABELS[role]}</span>
          </div>
          <div role="menu" aria-label="Account">
            <button
              type="button"
              role="menuitem"
              className="user-menu-item"
              onClick={() => void signOut()}
              disabled={signingOut}
            >
              <LogOut size={16} aria-hidden="true" />
              {signingOut ? 'Signing out...' : 'Sign out'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default UserMenu;
