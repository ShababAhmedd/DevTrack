import { Compass } from 'lucide-react';
import { Link } from 'react-router';

function NotFoundPage() {
  return (
    <main className="page">
      <section className="card empty-state">
        <span className="empty-icon" aria-hidden="true">
          <Compass size={28} />
        </span>
        <h1>Page not found</h1>
        <p>The page you opened does not exist or has moved.</p>
        <Link to="/" className="button">
          Go to home
        </Link>
      </section>
    </main>
  );
}

export default NotFoundPage;
