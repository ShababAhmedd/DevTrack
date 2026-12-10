import { Hammer } from 'lucide-react';

// Placeholder for menu pages that later AGL tasks will build.
function ComingSoonPage({ title }: { title: string }) {
  return (
    <main className="page">
      <section className="card empty-state">
        <span className="empty-icon" aria-hidden="true">
          <Hammer size={28} />
        </span>
        <h1>{title}</h1>
        <p>Coming soon.</p>
      </section>
    </main>
  );
}

export default ComingSoonPage;
