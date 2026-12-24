import {
  CircleUser,
  FolderKanban,
  LayoutDashboard,
  LogIn,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Link, NavLink, useLocation } from 'react-router';
import { menusFor } from '../auth/roles.ts';
import { useSession } from '../auth/useSession.ts';
import Brand from './Brand.tsx';
import UserMenu from './UserMenu.tsx';

const ICONS: Record<string, LucideIcon> = {
  '/projects': FolderKanban,
  '/dashboard': LayoutDashboard,
  '/admin/users': Users,
  '/profile': CircleUser,
};

// Signed in: a sidebar with each role's own menus (SRS §1.3) and the user menu.
// Signed out: a top bar with a Sign in link.
function NavBar() {
  const { role, name, mustResetPassword, loading } = useSession();
  const { pathname } = useLocation();
  // AGL-15.1: an issue page (/issues/ECOM-101) belongs to Projects.
  const inIssue = pathname.startsWith('/issues/');
  // No menus until the temporary password is replaced (AGL-08.4).
  const items = mustResetPassword ? [] : menusFor(role);

  if (!role) {
    return (
      <header className="topbar">
        <Brand />
        {!loading && (
          <NavLink to="/login" className="topbar-login">
            <LogIn size={16} aria-hidden="true" />
            Sign in
          </NavLink>
        )}
      </header>
    );
  }

  return (
    <aside className="sidebar">
      <Brand />
      {items.length > 0 && (
        <nav aria-label="Main" className="sidebar-nav">
          <p className="sidebar-section" aria-hidden="true">
            Menu
          </p>
          {items.map((item) => {
            const Icon = ICONS[item.path] ?? FolderKanban;
            const content = (
              <>
                <Icon size={18} aria-hidden="true" />
                <span className="sidebar-label">{item.label}</span>
              </>
            );
            // NavLink marks only its own route as current, so an issue page
            // marks Projects itself.
            if (inIssue && item.path === '/projects') {
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className="sidebar-link active"
                  aria-current="page"
                  title={item.label}
                >
                  {content}
                </Link>
              );
            }
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className="sidebar-link"
                title={item.label}
              >
                {content}
              </NavLink>
            );
          })}
        </nav>
      )}
      {/* Also shown on the set-new-password page, so the user can sign out there. */}
      <div className="sidebar-footer">
        <UserMenu name={name} role={role} />
      </div>
    </aside>
  );
}

export default NavBar;
