import { Eye, EyeOff } from 'lucide-react';
import { useState, type ComponentProps } from 'react';

type Props = Omit<ComponentProps<'input'>, 'type'>;

// A password input with an eye button that shows or hides what was typed
// (demo feedback: replaces the "Show password" checkbox). Pass the same props
// as an <input>, including id and ref.
function PasswordInput(props: Props) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="password-field">
      <input {...props} type={visible ? 'text' : 'password'} />
      <button
        type="button"
        className="password-toggle"
        aria-label="Show password"
        aria-pressed={visible}
        title={visible ? 'Hide password' : 'Show password'}
        onClick={() => setVisible((v) => !v)}
      >
        {visible ? (
          <EyeOff size={18} aria-hidden="true" />
        ) : (
          <Eye size={18} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

export default PasswordInput;
