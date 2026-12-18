import { Building2, FolderKanban, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { computeProjectBudgetStatus, formatMoney } from '../kimai/calculations';
import {
  CURRENCY_SYMBOLS,
  KIMAI_COLOR_SWATCHES,
  type BudgetHealth,
  type CurrencyCode,
  type Customer,
  type KimaiState,
  type Project,
} from '../kimai/types';

export interface CustomersProjectsViewProps {
  readonly state: KimaiState;
  readonly onSaveCustomer: (customer: Omit<Customer, 'id'>, editingId: string | null) => void;
  readonly onDeleteCustomer: (customerId: string) => void;
  readonly onSaveProject: (project: Omit<Project, 'id'>, editingId: string | null) => void;
  readonly onDeleteProject: (projectId: string) => void;
}

const CURRENCIES = Object.keys(CURRENCY_SYMBOLS) as CurrencyCode[];

function healthBarClass(health: BudgetHealth): string {
  if (health === 'over') return 'bg-[var(--kimai-red)]';
  if (health === 'warning') return 'bg-[var(--kimai-amber)]';
  return 'bg-[var(--kimai-green)]';
}

function healthTextClass(health: BudgetHealth): string {
  if (health === 'over') return 'text-[var(--kimai-red)]';
  if (health === 'warning') return 'text-[var(--kimai-amber)]';
  return 'text-[var(--kimai-green)]';
}

export function CustomersProjectsView({
  state,
  onSaveCustomer,
  onDeleteCustomer,
  onSaveProject,
  onDeleteProject,
}: CustomersProjectsViewProps) {
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [custName, setCustName] = useState('');
  const [custCompany, setCustCompany] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custCurrency, setCustCurrency] = useState<CurrencyCode>('USD');
  const [custRate, setCustRate] = useState('135');
  const [custColor, setCustColor] = useState<string>(KIMAI_COLOR_SWATCHES[0]);
  const [custComment, setCustComment] = useState('');

  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [projCustomerId, setProjCustomerId] = useState(state.customers[0]?.id ?? '');
  const [projName, setProjName] = useState('');
  const [projOrderNumber, setProjOrderNumber] = useState('');
  const [projRate, setProjRate] = useState('');
  const [projTimeBudget, setProjTimeBudget] = useState('');
  const [projMoneyBudget, setProjMoneyBudget] = useState('');
  const [projColor, setProjColor] = useState<string>(KIMAI_COLOR_SWATCHES[0]);
  const [projComment, setProjComment] = useState('');

  const openCreateCustomer = () => {
    setEditingCustomer(null);
    setCustName('');
    setCustCompany('');
    setCustEmail('');
    setCustCurrency(state.settings.defaultCurrency);
    setCustRate(String(state.settings.defaultHourlyRate));
    setCustColor(KIMAI_COLOR_SWATCHES[state.customers.length % KIMAI_COLOR_SWATCHES.length]);
    setCustComment('');
    setCustomerModalOpen(true);
  };

  const openEditCustomer = (c: Customer) => {
    setEditingCustomer(c);
    setCustName(c.name);
    setCustCompany(c.company);
    setCustEmail(c.contactEmail);
    setCustCurrency(c.currency);
    setCustRate(String(c.hourlyRate));
    setCustColor(c.color);
    setCustComment(c.comment);
    setCustomerModalOpen(true);
  };

  const submitCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!custName.trim()) return;
    onSaveCustomer(
      {
        name: custName.trim(),
        company: custCompany.trim() || custName.trim(),
        contactEmail: custEmail.trim(),
        currency: custCurrency,
        hourlyRate: Math.max(0, Number.parseFloat(custRate) || 0),
        color: custColor,
        visible: editingCustomer?.visible ?? true,
        comment: custComment.trim(),
      },
      editingCustomer?.id ?? null,
    );
    setCustomerModalOpen(false);
  };

  const openCreateProject = (customerId?: string) => {
    const cid = customerId ?? state.customers[0]?.id ?? '';
    const cust = state.customers.find((c) => c.id === cid);
    setEditingProject(null);
    setProjCustomerId(cid);
    setProjName('');
    setProjOrderNumber('');
    setProjRate('');
    setProjTimeBudget('');
    setProjMoneyBudget('');
    setProjColor(cust?.color ?? KIMAI_COLOR_SWATCHES[0]);
    setProjComment('');
    setProjectModalOpen(true);
  };

  const openEditProject = (p: Project) => {
    setEditingProject(p);
    setProjCustomerId(p.customerId);
    setProjName(p.name);
    setProjOrderNumber(p.orderNumber);
    setProjRate(p.hourlyRate !== null ? String(p.hourlyRate) : '');
    setProjTimeBudget(p.timeBudgetHours !== null ? String(p.timeBudgetHours) : '');
    setProjMoneyBudget(p.moneyBudget !== null ? String(p.moneyBudget) : '');
    setProjColor(p.color);
    setProjComment(p.comment);
    setProjectModalOpen(true);
  };

  const submitProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim() || !projCustomerId) return;
    const rateVal = projRate.trim() !== '' ? Number.parseFloat(projRate) : null;
    const hoursVal = projTimeBudget.trim() !== '' ? Number.parseFloat(projTimeBudget) : null;
    const moneyVal = projMoneyBudget.trim() !== '' ? Number.parseFloat(projMoneyBudget) : null;

    onSaveProject(
      {
        customerId: projCustomerId,
        name: projName.trim(),
        orderNumber: projOrderNumber.trim(),
        hourlyRate: rateVal !== null && Number.isFinite(rateVal) ? Math.max(0, rateVal) : null,
        timeBudgetHours:
          hoursVal !== null && Number.isFinite(hoursVal) && hoursVal > 0 ? hoursVal : null,
        moneyBudget:
          moneyVal !== null && Number.isFinite(moneyVal) && moneyVal > 0 ? moneyVal : null,
        color: projColor,
        visible: editingProject?.visible ?? true,
        comment: projComment.trim(),
      },
      editingProject?.id ?? null,
    );
    setProjectModalOpen(false);
  };

  return (
    <div className="space-y-6" data-testid="kimai-projects-view">
      {/* Customers Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[var(--kimai-brand)]" aria-hidden="true" />
            <h2 className="text-sm font-bold">Customers ({state.customers.length})</h2>
          </div>
          <button
            type="button"
            data-testid="kimai-add-customer-btn"
            onClick={openCreateCustomer}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--kimai-brand)] px-3 text-xs font-semibold text-white hover:bg-[var(--kimai-brand-hover)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Customer</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {state.customers.map((customer) => {
            const projectCount = state.projects.filter(
              (p) => p.customerId === customer.id,
            ).length;
            return (
              <div
                key={customer.id}
                data-testid={`kimai-customer-card-${customer.id}`}
                className="flex flex-col justify-between rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: customer.color }}
                        aria-hidden="true"
                      />
                      <h3 className="text-sm font-bold leading-snug">{customer.name}</h3>
                    </div>
                    <span className="tabular-nums shrink-0 rounded bg-[var(--kimai-surface-subtle)] px-2 py-0.5 text-[11px] font-semibold">
                      {formatMoney(customer.hourlyRate, customer.currency)}/h
                    </span>
                  </div>
                  {customer.contactEmail && (
                    <div className="mt-1 pl-5 text-[11px] text-[var(--kimai-muted)]">
                      {customer.contactEmail}
                    </div>
                  )}
                  {customer.comment && (
                    <p className="mt-2 text-xs text-[var(--kimai-muted)]">{customer.comment}</p>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-[var(--kimai-border)] pt-2.5 text-[11px]">
                  <span className="text-[var(--kimai-muted)]">
                    {projectCount} project{projectCount === 1 ? '' : 's'} · {customer.currency}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openCreateProject(customer.id)}
                      className="rounded px-2 py-1 font-medium text-[var(--kimai-brand)] hover:bg-[var(--kimai-brand)]/10"
                    >
                      + Project
                    </button>
                    <button
                      type="button"
                      data-testid={`kimai-customer-edit-${customer.id}`}
                      onClick={() => openEditCustomer(customer)}
                      aria-label={`Edit ${customer.name}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-brand)]/10 hover:text-[var(--kimai-brand)]"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-testid={`kimai-customer-delete-${customer.id}`}
                      disabled={state.customers.length <= 1}
                      onClick={() => onDeleteCustomer(customer.id)}
                      aria-label={`Delete ${customer.name}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-red)]/10 hover:text-[var(--kimai-red)] disabled:opacity-35"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Projects & Budgets Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderKanban className="h-4 w-4 text-[var(--kimai-green)]" aria-hidden="true" />
            <h2 className="text-sm font-bold">
              Projects &amp; Budgets ({state.projects.length})
            </h2>
          </div>
          <button
            type="button"
            data-testid="kimai-add-project-btn"
            onClick={() => openCreateProject()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--kimai-green)] px-3 text-xs font-semibold text-white hover:bg-[var(--kimai-green-hover)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Project</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {state.projects.map((project) => {
            const customer = state.customers.find((c) => c.id === project.customerId);
            const budget = computeProjectBudgetStatus(project, state);
            const effectiveRate =
              project.hourlyRate ?? customer?.hourlyRate ?? state.settings.defaultHourlyRate;

            return (
              <div
                key={project.id}
                data-testid={`kimai-project-budget-${project.id}`}
                className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: project.color }}
                        aria-hidden="true"
                      />
                      <h3 className="text-sm font-bold">{project.name}</h3>
                    </div>
                    <div className="mt-0.5 pl-5 text-xs text-[var(--kimai-muted)]">
                      {customer?.name ?? 'Unknown Client'}
                      {project.orderNumber ? ` · ${project.orderNumber}` : ''} ·{' '}
                      <span className="tabular-nums font-medium">
                        {formatMoney(effectiveRate, budget.currency)}/h
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid={`kimai-project-edit-${project.id}`}
                      onClick={() => openEditProject(project)}
                      aria-label={`Edit ${project.name}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-brand)]/10 hover:text-[var(--kimai-brand)]"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-testid={`kimai-project-delete-${project.id}`}
                      disabled={state.projects.length <= 1}
                      onClick={() => onDeleteProject(project.id)}
                      aria-label={`Delete ${project.name}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-red)]/10 hover:text-[var(--kimai-red)] disabled:opacity-35"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {project.comment && (
                  <p className="mt-2 text-xs text-[var(--kimai-muted)]">{project.comment}</p>
                )}

                {/* Dual Hours + Money Budget Progress Bars */}
                <div className="mt-3.5 grid grid-cols-1 gap-3 border-t border-[var(--kimai-border)] pt-3 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[var(--kimai-muted)]">Hours Budget</span>
                      {budget.hoursBudget !== null && budget.hoursPct !== null ? (
                        <span className={`tabular-nums font-bold ${healthTextClass(budget.hoursHealth)}`}>
                          {budget.hoursUsed.toFixed(1)} / {budget.hoursBudget} h ({budget.hoursPct.toFixed(0)}%)
                        </span>
                      ) : (
                        <span className="tabular-nums text-[var(--kimai-muted)]">
                          {budget.hoursUsed.toFixed(1)} h (open)
                        </span>
                      )}
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--kimai-surface-subtle)]">
                      {budget.hoursPct !== null && (
                        <div
                          className={`h-full rounded-full transition-all ${healthBarClass(budget.hoursHealth)}`}
                          style={{ width: `${Math.min(100, budget.hoursPct)}%` }}
                        />
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[var(--kimai-muted)]">Money Budget</span>
                      {budget.moneyBudget !== null && budget.moneyPct !== null ? (
                        <span className={`tabular-nums font-bold ${healthTextClass(budget.moneyHealth)}`}>
                          {formatMoney(budget.moneyUsed, budget.currency)} /{' '}
                          {formatMoney(budget.moneyBudget, budget.currency)} ({budget.moneyPct.toFixed(0)}%)
                        </span>
                      ) : (
                        <span className="tabular-nums text-[var(--kimai-muted)]">
                          {formatMoney(budget.moneyUsed, budget.currency)} (open)
                        </span>
                      )}
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--kimai-surface-subtle)]">
                      {budget.moneyPct !== null && (
                        <div
                          className={`h-full rounded-full transition-all ${healthBarClass(budget.moneyHealth)}`}
                          style={{ width: `${Math.min(100, budget.moneyPct)}%` }}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Customer CRUD Modal */}
      {customerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="kimai-customer-modal-title"
            data-testid="kimai-customer-modal"
            className="w-full max-w-md rounded-xl border border-[var(--kimai-border)] bg-[var(--kimai-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--kimai-border)] px-5 py-3.5">
              <h3 id="kimai-customer-modal-title" className="text-sm font-bold">
                {editingCustomer ? 'Edit Customer' : 'New Customer'}
              </h3>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                aria-label="Close customer dialog"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--kimai-muted)] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={submitCustomer} className="space-y-3 px-5 py-4 text-xs">
              <div>
                <label htmlFor="cust-name" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Customer Name
                </label>
                <input
                  id="cust-name"
                  data-testid="kimai-customer-name-input"
                  type="text"
                  required
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cust-company" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Company
                  </label>
                  <input
                    id="cust-company"
                    type="text"
                    value={custCompany}
                    onChange={(e) => setCustCompany(e.target.value)}
                    className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="cust-email" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Billing Email
                  </label>
                  <input
                    id="cust-email"
                    type="email"
                    value={custEmail}
                    onChange={(e) => setCustEmail(e.target.value)}
                    className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cust-currency" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Currency
                  </label>
                  <select
                    id="cust-currency"
                    data-testid="kimai-customer-currency-input"
                    value={custCurrency}
                    onChange={(e) => setCustCurrency(e.target.value as CurrencyCode)}
                    className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c} ({CURRENCY_SYMBOLS[c].trim()})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="cust-rate" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Default Hourly Rate
                  </label>
                  <input
                    id="cust-rate"
                    data-testid="kimai-customer-rate-input"
                    type="number"
                    min="0"
                    step="0.5"
                    value={custRate}
                    onChange={(e) => setCustRate(e.target.value)}
                    className="tabular-nums w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div>
                <span className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Badge Color
                </span>
                <div className="flex flex-wrap gap-2">
                  {KIMAI_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      aria-label={`Select color ${swatch}`}
                      onClick={() => setCustColor(swatch)}
                      className={`h-6 w-6 rounded-full border-2 ${
                        custColor === swatch ? 'border-[var(--kimai-text)] scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: swatch }}
                    />
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor="cust-comment" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Notes
                </label>
                <input
                  id="cust-comment"
                  type="text"
                  value={custComment}
                  onChange={(e) => setCustComment(e.target.value)}
                  className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCustomerModalOpen(false)}
                  className="rounded-md border border-[var(--kimai-border)] px-3 py-1.5 font-semibold text-[var(--kimai-muted)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="kimai-customer-save-btn"
                  className="rounded-md bg-[var(--kimai-brand)] px-4 py-1.5 font-semibold text-white hover:bg-[var(--kimai-brand-hover)]"
                >
                  Save Customer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Project CRUD Modal */}
      {projectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="kimai-project-modal-title"
            data-testid="kimai-project-modal"
            className="w-full max-w-md rounded-xl border border-[var(--kimai-border)] bg-[var(--kimai-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--kimai-border)] px-5 py-3.5">
              <h3 id="kimai-project-modal-title" className="text-sm font-bold">
                {editingProject ? 'Edit Project' : 'New Project'}
              </h3>
              <button
                type="button"
                onClick={() => setProjectModalOpen(false)}
                aria-label="Close project dialog"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--kimai-muted)] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={submitProject} className="space-y-3 px-5 py-4 text-xs">
              <div>
                <label htmlFor="proj-customer" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Customer
                </label>
                <select
                  id="proj-customer"
                  data-testid="kimai-project-customer-input"
                  value={projCustomerId}
                  onChange={(e) => setProjCustomerId(e.target.value)}
                  className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                >
                  {state.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="proj-name" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Project Name
                  </label>
                  <input
                    id="proj-name"
                    data-testid="kimai-project-name-input"
                    type="text"
                    required
                    value={projName}
                    onChange={(e) => setProjName(e.target.value)}
                    className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="proj-order" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    PO / Order #
                  </label>
                  <input
                    id="proj-order"
                    type="text"
                    value={projOrderNumber}
                    onChange={(e) => setProjOrderNumber(e.target.value)}
                    className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label htmlFor="proj-rate" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Rate Override
                  </label>
                  <input
                    id="proj-rate"
                    data-testid="kimai-project-rate-input"
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="Inherit"
                    value={projRate}
                    onChange={(e) => setProjRate(e.target.value)}
                    className="tabular-nums w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2 py-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="proj-hours-budget" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Hours Budget
                  </label>
                  <input
                    id="proj-hours-budget"
                    data-testid="kimai-project-hours-budget-input"
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="e.g. 40"
                    value={projTimeBudget}
                    onChange={(e) => setProjTimeBudget(e.target.value)}
                    className="tabular-nums w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2 py-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="proj-money-budget" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Money Budget
                  </label>
                  <input
                    id="proj-money-budget"
                    data-testid="kimai-project-money-budget-input"
                    type="number"
                    min="0"
                    step="10"
                    placeholder="e.g. 6000"
                    value={projMoneyBudget}
                    onChange={(e) => setProjMoneyBudget(e.target.value)}
                    className="tabular-nums w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2 py-1.5"
                  />
                </div>
              </div>
              <div>
                <span className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Badge Color
                </span>
                <div className="flex flex-wrap gap-2">
                  {KIMAI_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      aria-label={`Select project color ${swatch}`}
                      onClick={() => setProjColor(swatch)}
                      className={`h-6 w-6 rounded-full border-2 ${
                        projColor === swatch ? 'border-[var(--kimai-text)] scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: swatch }}
                    />
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor="proj-comment" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Notes
                </label>
                <input
                  id="proj-comment"
                  type="text"
                  value={projComment}
                  onChange={(e) => setProjComment(e.target.value)}
                  className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProjectModalOpen(false)}
                  className="rounded-md border border-[var(--kimai-border)] px-3 py-1.5 font-semibold text-[var(--kimai-muted)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="kimai-project-save-btn"
                  className="rounded-md bg-[var(--kimai-green)] px-4 py-1.5 font-semibold text-white hover:bg-[var(--kimai-green-hover)]"
                >
                  Save Project
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
