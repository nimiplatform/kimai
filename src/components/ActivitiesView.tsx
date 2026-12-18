import { Layers, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { formatMoney } from '../kimai/calculations';
import { KIMAI_COLOR_SWATCHES, type Activity, type KimaiState } from '../kimai/types';

export interface ActivitiesViewProps {
  readonly state: KimaiState;
  readonly onSaveActivity: (activity: Omit<Activity, 'id'>, editingId: string | null) => void;
  readonly onDeleteActivity: (activityId: string) => void;
}

export function ActivitiesView({
  state,
  onSaveActivity,
  onDeleteActivity,
}: ActivitiesViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState<string>('');
  const [hourlyRate, setHourlyRate] = useState('');
  const [billableDefault, setBillableDefault] = useState(true);
  const [color, setColor] = useState<string>(KIMAI_COLOR_SWATCHES[0]);
  const [comment, setComment] = useState('');

  const openCreate = () => {
    setEditing(null);
    setName('');
    setProjectId('');
    setHourlyRate('');
    setBillableDefault(true);
    setColor(KIMAI_COLOR_SWATCHES[state.activities.length % KIMAI_COLOR_SWATCHES.length]);
    setComment('');
    setModalOpen(true);
  };

  const openEdit = (activity: Activity) => {
    setEditing(activity);
    setName(activity.name);
    setProjectId(activity.projectId ?? '');
    setHourlyRate(activity.hourlyRate !== null ? String(activity.hourlyRate) : '');
    setBillableDefault(activity.billableDefault);
    setColor(activity.color);
    setComment(activity.comment);
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const rateVal = hourlyRate.trim() !== '' ? Number.parseFloat(hourlyRate) : null;
    onSaveActivity(
      {
        name: name.trim(),
        projectId: projectId || null,
        hourlyRate: rateVal !== null && Number.isFinite(rateVal) ? Math.max(0, rateVal) : null,
        billableDefault,
        color,
        visible: editing?.visible ?? true,
        comment: comment.trim(),
      },
      editing?.id ?? null,
    );
    setModalOpen(false);
  };

  const projectById = new Map(state.projects.map((p) => [p.id, p]));

  return (
    <div className="space-y-4" data-testid="kimai-activities-view">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[var(--kimai-brand)]" aria-hidden="true" />
          <h2 className="text-sm font-bold">Activities ({state.activities.length})</h2>
        </div>
        <button
          type="button"
          data-testid="kimai-add-activity-btn"
          onClick={openCreate}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--kimai-brand)] px-3 text-xs font-semibold text-white hover:bg-[var(--kimai-brand-hover)]"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New Activity</span>
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)]">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
              <th className="px-4 py-2.5">Activity</th>
              <th className="px-4 py-2.5">Scope</th>
              <th className="px-4 py-2.5">Default Billable</th>
              <th className="px-4 py-2.5 text-right">Rate Override</th>
              <th className="px-4 py-2.5">Notes</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--kimai-border)]">
            {state.activities.map((activity) => {
              const scopedProject = activity.projectId
                ? projectById.get(activity.projectId)
                : null;
              return (
                <tr key={activity.id} className="hover:bg-[var(--kimai-surface-subtle)]/60">
                  <td className="px-4 py-2.5 font-semibold">
                    <span className="inline-flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: activity.color }}
                        aria-hidden="true"
                      />
                      {activity.name}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-[var(--kimai-muted)]">
                    {scopedProject ? scopedProject.name : 'Global (All Projects)'}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        activity.billableDefault
                          ? 'bg-[var(--kimai-green)]/15 text-[var(--kimai-green)]'
                          : 'bg-[var(--kimai-surface-subtle)] text-[var(--kimai-muted)]'
                      }`}
                    >
                      {activity.billableDefault ? 'Billable' : 'Non-billable'}
                    </span>
                  </td>
                  <td className="tabular-nums px-4 py-2.5 text-right text-[var(--kimai-muted)]">
                    {activity.hourlyRate !== null
                      ? `${formatMoney(activity.hourlyRate, state.settings.defaultCurrency)}/h`
                      : 'Inherit'}
                  </td>
                  <td className="px-4 py-2.5 text-[var(--kimai-muted)]">
                    {activity.comment || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        data-testid={`kimai-activity-edit-${activity.id}`}
                        onClick={() => openEdit(activity)}
                        aria-label={`Edit ${activity.name}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-brand)]/10 hover:text-[var(--kimai-brand)]"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        data-testid={`kimai-activity-delete-${activity.id}`}
                        disabled={state.activities.length <= 1}
                        onClick={() => onDeleteActivity(activity.id)}
                        aria-label={`Delete ${activity.name}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-red)]/10 hover:text-[var(--kimai-red)] disabled:opacity-35"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="kimai-activity-modal-title"
            data-testid="kimai-activity-modal"
            className="w-full max-w-md rounded-xl border border-[var(--kimai-border)] bg-[var(--kimai-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--kimai-border)] px-5 py-3.5">
              <h3 id="kimai-activity-modal-title" className="text-sm font-bold">
                {editing ? 'Edit Activity' : 'New Activity'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close activity dialog"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--kimai-muted)] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-3 px-5 py-4 text-xs">
              <div>
                <label htmlFor="act-name" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Activity Name
                </label>
                <input
                  id="act-name"
                  data-testid="kimai-activity-name-input"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="act-project" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Project Scope
                  </label>
                  <select
                    id="act-project"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  >
                    <option value="">Global (All Projects)</option>
                    {state.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="act-rate" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Rate Override
                  </label>
                  <input
                    id="act-rate"
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="Inherit"
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(e.target.value)}
                    className="tabular-nums w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  />
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={billableDefault}
                  onChange={(e) => setBillableDefault(e.target.checked)}
                />
                <span>Billable by default</span>
              </label>
              <div>
                <span className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Badge Color
                </span>
                <div className="flex flex-wrap gap-2">
                  {KIMAI_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      aria-label={`Select activity color ${swatch}`}
                      onClick={() => setColor(swatch)}
                      className={`h-6 w-6 rounded-full border-2 ${
                        color === swatch ? 'border-[var(--kimai-text)] scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: swatch }}
                    />
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor="act-comment" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Notes
                </label>
                <input
                  id="act-comment"
                  type="text"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-md border border-[var(--kimai-border)] px-3 py-1.5 font-semibold text-[var(--kimai-muted)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="kimai-activity-save-btn"
                  className="rounded-md bg-[var(--kimai-brand)] px-4 py-1.5 font-semibold text-white hover:bg-[var(--kimai-brand-hover)]"
                >
                  Save Activity
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
