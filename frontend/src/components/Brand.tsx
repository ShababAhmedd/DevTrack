import { Workflow } from 'lucide-react';
import { NavLink } from 'react-router';

// Logo and name; links home.
function Brand() {
  return (
    <NavLink to="/" className="brand">
      <span className="brand-mark" aria-hidden="true">
        <Workflow size={18} strokeWidth={2.5} />
      </span>
      <span className="brand-text">DevTrack</span>
    </NavLink>
  );
}

export default Brand;
