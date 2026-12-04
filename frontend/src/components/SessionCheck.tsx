import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { checkSession } from '../api/session.ts';

// Checks the session with the server on every page change, so a user an admin
// deactivated is sent to /login on their next click.
function SessionCheck() {
  const { pathname } = useLocation();

  useEffect(() => {
    void checkSession();
  }, [pathname]);

  return null;
}

export default SessionCheck;
