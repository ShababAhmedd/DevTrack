import { ShieldX } from 'lucide-react';
import { Link } from 'react-router';

function NoAccessPage() {
  return (
    <main className="page">
      <section className="card empty-state">
        <span className="empty-icon danger" aria-hidden="true">
          <ShieldX size={28} />
        </span>
        <h1>No access</h1>
        <p>
          You don't have access to this page. Ask an administrator if you need
          it.
        </p>
        <Link to="/" className="button">
          Go to home
        </Link>
      </section>
    </main>
  );
}

export default NoAccessPage;
