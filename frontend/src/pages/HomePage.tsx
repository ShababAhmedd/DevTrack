import { Workflow } from 'lucide-react';
import { useSession } from '../auth/useSession.ts';

function HomePage() {
  const { name } = useSession();
  const firstName = name?.trim().split(/\s+/)[0];

  return (
    <main className="page">
      <section className="card hero">
        <span className="brand-mark" aria-hidden="true">
          <Workflow size={26} strokeWidth={2.5} />
        </span>
        <h1>
          DevTrack
          <span className="cursor" aria-hidden="true" />
        </h1>
        <p className="lead">Agile Project &amp; Issue Management System</p>
        <p className="prompt" aria-hidden="true">
          <span className="prompt-sign">$ </span>
          <span className="prompt-text">devtrack plan --track --ship</span>
        </p>
        <p className="muted">
          {firstName
            ? `Welcome back, ${firstName}. Use the menu on the left to get started.`
            : 'Plan sprints, track issues and follow progress in one place.'}
        </p>
      </section>
    </main>
  );
}

export default HomePage;
