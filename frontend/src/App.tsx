import { Route, Routes } from 'react-router';
import { ALL_ROLES, MENU } from './auth/roles.ts';
import NavBar from './components/NavBar.tsx';
import PasswordChangeGate, {
  SET_PASSWORD_PATH,
} from './components/PasswordChangeGate.tsx';
import RequireRole from './components/RequireRole.tsx';
import SessionCheck from './components/SessionCheck.tsx';
import BacklogPage from './pages/BacklogPage.tsx';
import ComingSoonPage from './pages/ComingSoonPage.tsx';
import HomePage from './pages/HomePage.tsx';
import IssueDetailPage from './pages/IssueDetailPage.tsx';
import LoginPage from './pages/LoginPage.tsx';
import NoAccessPage from './pages/NoAccessPage.tsx';
import NotFoundPage from './pages/NotFoundPage.tsx';
import ProjectDetailPage from './pages/ProjectDetailPage.tsx';
import ProjectsPage from './pages/ProjectsPage.tsx';
import SetPasswordPage from './pages/SetPasswordPage.tsx';
import UsersPage from './pages/UsersPage.tsx';

// Menu pages that are built; the others show "Coming soon".
const PAGES: Record<string, () => React.JSX.Element> = {
  '/admin/users': UsersPage, // AGL-08.5
  '/projects': ProjectsPage, // AGL-12
};

function App() {
  return (
    <div className="app">
      <SessionCheck />
      <NavBar />
      <div className="app-content">
        <PasswordChangeGate>
          <Routes>
            {/* Home is public: signed-out visitors see it with a Sign in link */}
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path={SET_PASSWORD_PATH} element={<SetPasswordPage />} />
            <Route path="/no-access" element={<NoAccessPage />} />
            {/* One route per menu item, guarded by the same roles as the menu */}
            {MENU.map((item) => {
              const Page = PAGES[item.path];
              return (
                <Route
                  key={item.path}
                  path={item.path}
                  element={
                    <RequireRole roles={item.roles}>
                      {Page ? <Page /> : <ComingSoonPage title={item.label} />}
                    </RequireRole>
                  }
                />
              );
            })}
            {/* AGL-12: one project and its members, for every signed-in role.
                The server answers 404 to a non-member (BR-03). */}
            <Route
              path="/projects/:key"
              element={
                <RequireRole roles={ALL_ROLES}>
                  <ProjectDetailPage />
                </RequireRole>
              }
            />
            {/* AGL-16.2: the backlog of one project, for every signed-in
                role. The server answers 404 to a non-member (BR-03). */}
            <Route
              path="/projects/:key/backlog"
              element={
                <RequireRole roles={ALL_ROLES}>
                  <BacklogPage />
                </RequireRole>
              }
            />
            {/* AGL-15.1: one issue, for every signed-in role. The server
                answers 404 to a non-member of its project (BR-03). */}
            <Route
              path="/issues/:key"
              element={
                <RequireRole roles={ALL_ROLES}>
                  <IssueDetailPage />
                </RequireRole>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </PasswordChangeGate>
      </div>
    </div>
  );
}

export default App;
