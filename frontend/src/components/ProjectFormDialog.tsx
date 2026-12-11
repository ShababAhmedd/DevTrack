import { useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  createProject,
  ProjectsError,
  updateProject,
  type Project,
  type ProjectChanges,
} from '../api/projects.ts';
import {
  PROJECT_NAME_MAX,
  projectFormProblems,
  type ProjectFormErrors,
} from '../projects/rules.ts';
import Dialog from './Dialog.tsx';

interface Props {
  // The project to edit, or null to create a new one.
  project: Project | null;
  onClose: () => void;
  // Called with the saved project and a message for the page.
  onSaved: (project: Project, message: string) => void;
}

// The order of the fields on screen: focus goes to the first one with an error.
const FIELD_ORDER = ['name', 'key', 'startDate', 'endDate'] as const;

// AGL-12 (FR-PRJ-01, FR-PRJ-02): create a project or edit its details.
// Name, key, start date and end date are required; description and objectives
// are optional. The key is chosen once: when editing it is shown but locked
// (BR-14). The page checks the same rules as the server, so a refused form
// shows its message at once, without a round trip.
function ProjectFormDialog({ project, onClose, onSaved }: Props) {
  const editing = project !== null;
  const [name, setName] = useState(project?.name ?? '');
  const [key, setKey] = useState(project?.key ?? '');
  const [startDate, setStartDate] = useState(project?.startDate ?? '');
  const [endDate, setEndDate] = useState(project?.endDate ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [objectives, setObjectives] = useState(project?.objectives ?? '');
  const [fieldErrors, setFieldErrors] = useState<ProjectFormErrors>({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);

  // Shows the errors and moves focus to the first field that has one, so a
  // keyboard user lands on it and a screen reader reads its message.
  // flushSync: the message must be on screen before the field gets focus.
  function showFieldErrors(errors: ProjectFormErrors) {
    flushSync(() => setFieldErrors(errors));
    const first = FIELD_ORDER.find((field) => errors[field]);
    const refs = {
      name: nameRef,
      key: keyRef,
      startDate: startRef,
      endDate: endRef,
    };
    if (first) {
      refs[first].current?.focus();
    }
  }

  // Clears the message of a field as soon as the user edits it.
  function clear(field: keyof ProjectFormErrors) {
    setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  // Edit: only the fields that changed are sent.
  function changes(current: Project): ProjectChanges {
    const out: ProjectChanges = {};
    if (name.trim() !== current.name) out.name = name.trim();
    if (startDate !== current.startDate) out.startDate = startDate;
    if (endDate !== current.endDate) out.endDate = endDate;
    if (description !== current.description) out.description = description;
    if (objectives !== current.objectives) out.objectives = objectives;
    return out;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError('');
    const errors = projectFormProblems(
      { name, key, startDate, endDate },
      !editing,
    );
    showFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    const changed = editing ? changes(project) : {};
    if (editing && Object.keys(changed).length === 0) {
      onClose(); // nothing changed, nothing to save
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        const saved = await updateProject(project.key, changed);
        onSaved(saved, `${saved.name} was updated.`);
      } else {
        const saved = await createProject({
          name: name.trim(),
          key: key.trim(),
          startDate,
          endDate,
          description,
          objectives,
        });
        onSaved(saved, `${saved.name} was created.`);
      }
    } catch (e) {
      setSaving(false);
      if (e instanceof ProjectsError && e.kind === 'key-taken') {
        showFieldErrors({ key: e.message });
      } else {
        setServerError(
          e instanceof ProjectsError
            ? e.message
            : 'Something went wrong. Please try again.',
        );
      }
    }
  }

  return (
    <Dialog
      title={editing ? 'Edit project' : 'New project'}
      busy={saving}
      onClose={onClose}
    >
      <form className="form" onSubmit={handleSubmit} noValidate>
        {serverError && (
          <p className="form-error" role="alert">
            {serverError}
          </p>
        )}

        <label htmlFor="project-name">Project name *</label>
        <input
          id="project-name"
          ref={nameRef}
          value={name}
          maxLength={PROJECT_NAME_MAX + 20}
          required
          onChange={(e) => {
            setName(e.target.value);
            clear('name');
          }}
          aria-invalid={Boolean(fieldErrors.name)}
          aria-describedby={fieldErrors.name ? 'project-name-error' : undefined}
        />
        {fieldErrors.name && (
          <p id="project-name-error" className="field-error">
            {fieldErrors.name}
          </p>
        )}

        <label htmlFor="project-key">Project key *</label>
        <input
          id="project-key"
          ref={keyRef}
          value={key}
          maxLength={20}
          required
          autoComplete="off"
          disabled={editing}
          onChange={(e) => {
            setKey(e.target.value.toUpperCase());
            clear('key');
          }}
          aria-invalid={Boolean(fieldErrors.key)}
          aria-describedby={
            fieldErrors.key ? 'project-key-error' : 'project-key-hint'
          }
        />
        {fieldErrors.key ? (
          <p id="project-key-error" className="field-error">
            {fieldErrors.key}
          </p>
        ) : (
          <p id="project-key-hint" className="field-hint">
            {editing
              ? 'The key cannot be changed.'
              : '2 to 10 letters. Issues are numbered from it, for example ECOM-1.'}
          </p>
        )}

        <div className="form-row">
          <div>
            <label htmlFor="project-start">Start date *</label>
            <input
              id="project-start"
              ref={startRef}
              type="date"
              value={startDate}
              required
              onChange={(e) => {
                setStartDate(e.target.value);
                clear('startDate');
                clear('endDate');
              }}
              aria-invalid={Boolean(fieldErrors.startDate)}
              aria-describedby={
                fieldErrors.startDate ? 'project-start-error' : undefined
              }
            />
            {fieldErrors.startDate && (
              <p id="project-start-error" className="field-error">
                {fieldErrors.startDate}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="project-end">End date *</label>
            <input
              id="project-end"
              ref={endRef}
              type="date"
              value={endDate}
              required
              onChange={(e) => {
                setEndDate(e.target.value);
                clear('endDate');
              }}
              aria-invalid={Boolean(fieldErrors.endDate)}
              aria-describedby={
                fieldErrors.endDate ? 'project-end-error' : undefined
              }
            />
            {fieldErrors.endDate && (
              <p id="project-end-error" className="field-error">
                {fieldErrors.endDate}
              </p>
            )}
          </div>
        </div>

        <label htmlFor="project-description">Description</label>
        <textarea
          id="project-description"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />

        <label htmlFor="project-objectives">Objectives</label>
        <textarea
          id="project-objectives"
          rows={3}
          value={objectives}
          onChange={(e) => setObjectives(e.target.value)}
        />

        <div className="dialog-actions">
          <button
            type="button"
            className="button"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={saving}
          >
            {saving ? 'Saving...' : editing ? 'Save' : 'Create project'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export default ProjectFormDialog;
