import HelpPopover from "./shared/HelpPopover";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { canCurrentUserManageIntegrations } from "../utils/auth";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiFetch, formatApiErrorMessage } from "../utils/api";
import { formatEuro } from "../utils/format";
import { getGiteColor } from "../utils/giteColors";
import type { Gite, Intervenant } from "../utils/types";
import { computeProfessionalExpenseOverview } from "./professionalExpenses/professionalExpenseUtils";

type Category = { id: string; name: string; color: string };
type RecurringLine = {
  id: string;
  label: string;
  category_id: string;
  monthly_amount: number;
  annual_amount: number;
  notes: string;
};
type ExpenseManagement = { version: 1; categories: Category[]; expenses: RecurringLine[] };
type DynamicRule = {
  id: string;
  label: string;
  category_id: string;
  basis: "urssaf_revenue";
  rate: number;
  enabled: boolean;
};
type OneOffExpense = {
  id: string;
  label: string;
  intervenant_id: string | null;
  intervenant_nom: string | null;
  scope: "all_gites" | "gite";
  gite_id: string | null;
  gite_nom: string | null;
  year: number;
  month: number;
  amount: number;
  notes: string;
};
type OneOffDraft = {
  label: string;
  month: string;
  amount: string;
  gite_id: string;
  intervenant_id: string;
  notes: string;
};
type Section = "overview" | "recurring" | "one-off" | "rules";

const DEFAULT_CATEGORIES: Category[] = [
  { id: "energie", name: "Énergie", color: "#2d8cff" },
  { id: "entretien", name: "Entretien", color: "#43b77d" },
  { id: "taxes", name: "Taxes", color: "#f5a623" },
  { id: "assurance", name: "Assurance", color: "#7e5bef" },
];
const COLORS = ["#2d8cff", "#43b77d", "#f5a623", "#7e5bef", "#fe5c73", "#14b8a6"];
const MONTH_NAMES = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Août", "Sep", "Oct", "Nov", "Déc"];
const formatEuroCompact = (value: number) => new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  notation: "compact",
  maximumFractionDigits: 1,
}).format(value || 0);
const formatPercent = (value: number) => new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 1,
}).format(value || 0);
const formatExpenseMonth = (year: number, month: number) => new Intl.DateTimeFormat("fr-FR", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
}).format(new Date(Date.UTC(year, month - 1, 1)));
const localId = (prefix: string) => globalThis.crypto?.randomUUID?.() ?? `${prefix}-${Date.now()}`;
const monthValue = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
};
const normalizeMoney = (value: unknown) => {
  const amount = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) / 100 : 0;
};
const normalizeManagement = (gite: Gite, categories: Category[]): ExpenseManagement => ({
  version: 1,
  categories,
  expenses: (gite.frais_gestion?.expenses ?? []).map((line) => ({
    id: line.id,
    label: line.label ?? "",
    category_id: categories.some((category) => category.id === line.category_id)
      ? line.category_id
      : categories[0]?.id ?? "",
    monthly_amount: normalizeMoney(line.monthly_amount),
    annual_amount: normalizeMoney(line.annual_amount),
    notes: line.notes ?? "",
  })),
});
const buildOneOffPayload = (draft: OneOffDraft) => {
  const [year, month] = draft.month.split("-").map(Number);
  return {
    label: draft.label.trim(),
    year,
    month,
    amount: normalizeMoney(draft.amount),
    scope: draft.gite_id ? "gite" : "all_gites",
    gite_id: draft.gite_id || null,
    intervenant_id: draft.intervenant_id || null,
    notes: draft.notes.trim(),
  };
};
const draftFromOneOff = (expense: OneOffExpense): OneOffDraft => ({
  label: expense.label,
  month: `${expense.year}-${String(expense.month).padStart(2, "0")}`,
  amount: String(expense.amount),
  gite_id: expense.scope === "gite" ? expense.gite_id ?? "" : "",
  intervenant_id: expense.intervenant_id ?? "",
  notes: expense.notes,
});

const ProfessionalExpensesPage = () => {
  const [section, setSection] = useState<Section>("overview");
  const [gites, setGites] = useState<Gite[]>([]);
  const [intervenants, setIntervenants] = useState<Intervenant[]>([]);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [rules, setRules] = useState<DynamicRule[]>([]);
  const [recurringDrafts, setRecurringDrafts] = useState<Record<string, ExpenseManagement>>({});
  const [oneOffExpenses, setOneOffExpenses] = useState<OneOffExpense[]>([]);
  const [oneOffDrafts, setOneOffDrafts] = useState<Record<string, OneOffDraft>>({});
  const [newOneOff, setNewOneOff] = useState<OneOffDraft>({
    label: "", month: monthValue(), amount: "", gite_id: "", intervenant_id: "", notes: "",
  });
  const [year, setYear] = useState(new Date().getFullYear());
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [editingOneOffId, setEditingOneOffId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [gitesData, settings, workers, oneOff] = await Promise.all([
        apiFetch<Gite[]>("/gites"),
        apiFetch<{ categories: Category[]; dynamic_expenses: DynamicRule[] }>("/gites/expense-categories"),
        apiFetch<Intervenant[]>("/intervenants"),
        apiFetch<OneOffExpense[]>("/professional-expenses/one-off"),
      ]);
      const nextCategories = settings.categories.length ? settings.categories : DEFAULT_CATEGORIES;
      setGites(gitesData);
      setCategories(nextCategories);
      setRules(settings.dynamic_expenses ?? []);
      setIntervenants(workers);
      setOneOffExpenses(oneOff);
      setRecurringDrafts(Object.fromEntries(gitesData.map((gite) => [gite.id, normalizeManagement(gite, nextCategories)])));
      setOneOffDrafts(Object.fromEntries(oneOff.map((expense) => [expense.id, draftFromOneOff(expense)])));
      setError(null);
    } catch (caught) {
      setError(formatApiErrorMessage(caught, "Impossible de charger les frais professionnels."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filteredOneOff = useMemo(
    () => oneOffExpenses.filter((expense) => expense.year === year),
    [oneOffExpenses, year],
  );
  const overviewReport = useMemo(() => computeProfessionalExpenseOverview({
    year,
    categories,
    gites,
    recurringByGite: recurringDrafts,
    oneOffExpenses,
  }), [categories, gites, oneOffExpenses, recurringDrafts, year]);
  const currentYear = new Date().getFullYear();
  const years = [...new Set([currentYear - 1, currentYear, currentYear + 1, ...oneOffExpenses.map((expense) => expense.year)])].sort((a, b) => b - a);

  const updateRecurring = (giteId: string, updater: (current: ExpenseManagement) => ExpenseManagement) =>
    setRecurringDrafts((current) => ({ ...current, [giteId]: updater(current[giteId]) }));
  const addRecurring = (giteId: string) => updateRecurring(giteId, (current) => ({
    ...current,
    expenses: [...current.expenses, {
      id: localId("fee"), label: "", category_id: categories[0]?.id ?? "",
      monthly_amount: 0, annual_amount: 0, notes: "",
    }],
  }));
  const patchRecurring = (giteId: string, expenseId: string, patch: Partial<RecurringLine>) =>
    updateRecurring(giteId, (current) => ({
      ...current,
      expenses: current.expenses.map((line) => line.id === expenseId ? { ...line, ...patch } : line),
    }));
  const saveRecurring = async (giteId: string) => {
    setSavingId(giteId); setError(null); setNotice(null);
    try {
      await apiFetch(`/gites/${giteId}/expenses`, {
        method: "PUT", json: { frais_gestion: { ...recurringDrafts[giteId], categories } },
      });
      setNotice("Frais récurrents enregistrés.");
    } catch (caught) { setError(formatApiErrorMessage(caught, "Enregistrement impossible.")); }
    finally { setSavingId(null); }
  };

  const validateOneOff = (draft: OneOffDraft) => {
    if (!draft.label.trim()) { setError("Le libellé est obligatoire."); return false; }
    if (!/^\d{4}-\d{2}$/.test(draft.month)) { setError("Choisissez un mois valide."); return false; }
    if (normalizeMoney(draft.amount) <= 0) { setError("Le montant doit être supérieur à zéro."); return false; }
    return true;
  };
  const createOneOff = async () => {
    if (!validateOneOff(newOneOff)) return;
    setSavingId("new-one-off"); setError(null); setNotice(null);
    try {
      await apiFetch("/professional-expenses/one-off", { method: "POST", json: buildOneOffPayload(newOneOff) });
      setNewOneOff({ label: "", month: newOneOff.month, amount: "", gite_id: "", intervenant_id: "", notes: "" });
      await load(); setNotice("Frais ponctuel ajouté.");
    } catch (caught) { setError(formatApiErrorMessage(caught, "Ajout impossible.")); }
    finally { setSavingId(null); }
  };
  const saveOneOff = async (expense: OneOffExpense) => {
    const draft = oneOffDrafts[expense.id]; if (!draft || !validateOneOff(draft)) return;
    setSavingId(expense.id); setError(null); setNotice(null);
    try {
      await apiFetch(`/professional-expenses/one-off/${expense.id}`, { method: "PATCH", json: buildOneOffPayload(draft) });
      await load(); setEditingOneOffId(null); setNotice("Frais ponctuel modifié.");
    } catch (caught) { setError(formatApiErrorMessage(caught, "Modification impossible.")); }
    finally { setSavingId(null); }
  };
  const deleteOneOff = async (expense: OneOffExpense) => {
    if (!confirm(`Supprimer « ${expense.label} » ?`)) return;
    setSavingId(expense.id);
    try { await apiFetch(`/professional-expenses/one-off/${expense.id}`, { method: "DELETE" }); await load(); setEditingOneOffId((current) => current === expense.id ? null : current); setNotice("Frais supprimé."); }
    catch (caught) { setError(formatApiErrorMessage(caught, "Suppression impossible.")); }
    finally { setSavingId(null); }
  };
  const editOneOff = (expense: OneOffExpense) => {
    setOneOffDrafts((current) => ({ ...current, [expense.id]: draftFromOneOff(expense) }));
    setEditingOneOffId(expense.id);
    setError(null);
    setNotice(null);
  };
  const cancelOneOffEdit = (expense: OneOffExpense) => {
    setOneOffDrafts((current) => ({ ...current, [expense.id]: draftFromOneOff(expense) }));
    setEditingOneOffId(null);
  };
  const saveRules = async () => {
    setSavingId("rules"); setError(null); setNotice(null);
    try {
      await apiFetch("/gites/expense-categories", { method: "PUT", json: { categories, dynamic_expenses: rules } });
      setNotice("Catégories et règles enregistrées.");
    } catch (caught) { setError(formatApiErrorMessage(caught, "Enregistrement impossible.")); }
    finally { setSavingId(null); }
  };

  if (loading) return <div className="card">Chargement des frais professionnels...</div>;

  return (
    <div className="professional-expenses-page">
      {canCurrentUserManageIntegrations() && <p><Link to="/factures-achat">Factures d’achat SuperPDP de test</Link></p>}
      <header className="professional-expenses-hero">
        <div><span>Gestion financière</span><h1>
          Frais professionnels
          <HelpPopover label="Frais professionnels">
            Centralisez les charges récurrentes, les règles automatiques et les dépenses
            ponctuelles de tous les gîtes.
          </HelpPopover>
        </h1></div>
        <label className="field">Année<select value={year} onChange={(event) => setYear(Number(event.target.value))}>{years.map((item) => <option key={item}>{item}</option>)}</select></label>
      </header>
      <nav className="professional-expenses-tabs" aria-label="Rubriques des frais professionnels">
        {([
          ["overview", "Vue d’ensemble"], ["recurring", "Frais récurrents"],
          ["one-off", "Frais ponctuels"], ["rules", "Catégories et règles"],
        ] as Array<[Section, string]>).map(([id, label]) => <button key={id} type="button" className={section === id ? "is-active" : ""} onClick={() => setSection(id)}>{label}</button>)}
      </nav>
      {notice ? <div className="note note--success">{notice}</div> : null}
      {error ? <div className="note">{error}</div> : null}

      {section === "overview" ? <div className="professional-expenses-dashboard">
        <section className="professional-expenses-overview">
          <article className="card"><span>Frais récurrents</span><strong>{formatEuro(overviewReport.recurringAnnual)}</strong><small>{formatEuro(overviewReport.recurringMonthly)} / mois</small></article>
          <article className="card"><span>Frais ponctuels {year}</span><strong>{formatEuro(overviewReport.oneOffTotal)}</strong><small>{filteredOneOff.length} dépense(s) enregistrée(s)</small></article>
          <article className="card professional-expenses-overview__total"><span>Total professionnel</span><strong>{formatEuro(overviewReport.total)}</strong><small>Récurrents + ponctuels</small></article>
          <article className="card"><span>Moyenne mensuelle</span><strong>{formatEuro(overviewReport.monthlyAverage)}</strong><small>{rules.filter((rule) => rule.enabled).length} règle(s) automatique(s) active(s)</small></article>
        </section>

        <section className="card professional-expenses-report">
          <header className="professional-expenses-report__header">
            <div><span>Rapport annuel</span><h2>
              Analyse des frais professionnels
              <HelpPopover label="Analyse des frais professionnels">
                Lecture consolidée des frais récurrents et ponctuels, sans impact sur les
                résultats financiers des gîtes.
              </HelpPopover>
            </h2></div>
            <strong>{year}</strong>
          </header>

          <div className="professional-expenses-charts">
            <article className="professional-expenses-panel">
              <header><h3>Évolution mensuelle</h3><span>Budget récurrent et dépenses ponctuelles</span></header>
              {overviewReport.total > 0 ? <ResponsiveContainer width="100%" height={300}>
                <BarChart data={overviewReport.months} margin={{ top: 15, right: 8, left: 4, bottom: 2 }}>
                  <CartesianGrid vertical={false} stroke="#eef2f7" />
                  <XAxis dataKey="month" tickFormatter={(month) => MONTH_NAMES[Number(month) - 1]} tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={(value) => formatEuroCompact(Number(value))} tick={{ fontSize: 11 }} />
                  <Tooltip labelFormatter={(month) => MONTH_NAMES[Number(month) - 1]} formatter={(value) => formatEuro(Number(value))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="recurring" name="Frais récurrents" stackId="fees" fill="#2D8CFF" isAnimationActive={false} />
                  <Bar dataKey="oneOff" name="Frais ponctuels" stackId="fees" fill="#43B77D" radius={[5, 5, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer> : <div className="stats-empty-chart">Aucun frais à représenter pour {year}.</div>}
            </article>

            <article className="professional-expenses-panel professional-expenses-panel--distribution">
              <header><h3>Répartition des frais</h3><span>Par catégorie récurrente et frais ponctuels</span></header>
              {overviewReport.distribution.length ? <>
                <ResponsiveContainer width="100%" height={190}>
                  <PieChart>
                    <Pie data={overviewReport.distribution} dataKey="total" nameKey="name" innerRadius={48} outerRadius={78} paddingAngle={2} isAnimationActive={false}>
                      {overviewReport.distribution.map((item) => <Cell key={item.id} fill={item.color} />)}
                    </Pie>
                    <Tooltip formatter={(value) => formatEuro(Number(value))} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="professional-expenses-legend">
                  {overviewReport.distribution.map((item) => <div key={item.id} style={{ "--expense-color": item.color } as CSSProperties}>
                    <span /><span>{item.name}</span><strong>{formatEuro(item.total)}</strong>
                  </div>)}
                </div>
              </> : <div className="stats-empty-chart">Aucune répartition disponible.</div>}
            </article>
          </div>

          <div className="professional-expenses-reports">
            <article className="professional-expenses-table-card">
              <header><h3>Rapport par gîte</h3><span>Les frais globaux restent séparés</span></header>
              <div className="professional-expenses-table-wrap"><table>
                <thead><tr><th>Périmètre</th><th>Récurrents</th><th>Ponctuels</th><th>Total</th><th>Part</th></tr></thead>
                <tbody>{overviewReport.scopes.map((scope) => <tr key={scope.id}>
                  <td><strong>{scope.name}</strong></td><td>{formatEuro(scope.recurring)}</td><td>{formatEuro(scope.oneOff)}</td><td><strong>{formatEuro(scope.total)}</strong></td>
                  <td><div className="professional-expenses-share"><span style={{ width: `${Math.max(scope.share * 100, 2)}%` }} /><strong>{formatPercent(scope.share)}</strong></div></td>
                </tr>)}</tbody>
                <tfoot><tr><th>Total</th><th>{formatEuro(overviewReport.recurringAnnual)}</th><th>{formatEuro(overviewReport.oneOffTotal)}</th><th>{formatEuro(overviewReport.total)}</th><th>{overviewReport.total > 0 ? "100 %" : "—"}</th></tr></tfoot>
              </table></div>
            </article>

            <article className="professional-expenses-table-card">
              <header><h3>Rapport mensuel</h3><span>Détail du budget sur {year}</span></header>
              <div className="professional-expenses-table-wrap"><table>
                <thead><tr><th>Mois</th><th>Récurrents</th><th>Ponctuels</th><th>Total</th></tr></thead>
                <tbody>{overviewReport.months.map((month) => <tr key={month.month} className={month.oneOff > 0 ? "has-one-off" : ""}>
                  <td><strong>{MONTH_NAMES[month.month - 1]}</strong></td><td>{formatEuro(month.recurring)}</td><td>{formatEuro(month.oneOff)}</td><td><strong>{formatEuro(month.total)}</strong></td>
                </tr>)}</tbody>
                <tfoot><tr><th>Total</th><th>{formatEuro(overviewReport.recurringAnnual)}</th><th>{formatEuro(overviewReport.oneOffTotal)}</th><th>{formatEuro(overviewReport.total)}</th></tr></tfoot>
              </table></div>
            </article>
          </div>
        </section>
      </div> : null}

      {section === "recurring" ? <section className="professional-expenses-list">{gites.map((gite, giteIndex) => {
        const management = recurringDrafts[gite.id];
        const monthlyTotal = management.expenses.reduce((sum, line) => sum + line.monthly_amount, 0);
        const annualTotal = management.expenses.reduce((sum, line) => sum + line.annual_amount, 0);
        return <article key={gite.id} className="card professional-expenses-gite" style={{ "--gite-expense-color": getGiteColor(gite, giteIndex) } as CSSProperties}>
          <header><div className="professional-expenses-gite__identity"><span>Gîte</span><h2>{gite.nom}</h2><small>{management.expenses.length} frais récurrent(s)</small></div><div className="professional-expenses-gite__totals"><div><span>Mensuel</span><strong>{formatEuro(monthlyTotal)}</strong></div><div><span>Annuel</span><strong>{formatEuro(annualTotal)}</strong></div></div></header>
          <div className="professional-recurring-list">
            {management.expenses.length === 0 ? <div className="professional-recurring-empty">Aucun frais récurrent configuré pour ce gîte.</div> : null}
            {management.expenses.map((line) => {
              const category = categories.find((item) => item.id === line.category_id);
              return <div key={line.id} className="professional-recurring-line" style={{ "--recurring-category-color": category?.color ?? "#94a3b8", "--reservation-control-accent": category?.color ?? "#94a3b8" } as CSSProperties}>
                <label><span>Libellé</span><input className="reservation-control" placeholder="Assurance, énergie..." value={line.label} onChange={(event) => patchRecurring(gite.id, line.id, { label: event.target.value })} /></label>
                <label><span>Catégorie</span><select className="reservation-control" value={line.category_id} onChange={(event) => patchRecurring(gite.id, line.id, { category_id: event.target.value })}>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label><span>Mensuel</span><div className="professional-recurring-money"><input className="reservation-control" aria-label="Montant mensuel" type="number" min="0" step="0.01" inputMode="decimal" value={line.monthly_amount} onChange={(event) => { const monthly = normalizeMoney(event.target.value); patchRecurring(gite.id, line.id, { monthly_amount: monthly, annual_amount: normalizeMoney(monthly * 12) }); }} /><i>€</i></div></label>
                <label><span>Annuel</span><div className="professional-recurring-money"><input className="reservation-control" aria-label="Montant annuel" type="number" min="0" step="0.01" inputMode="decimal" value={line.annual_amount} onChange={(event) => { const annual = normalizeMoney(event.target.value); patchRecurring(gite.id, line.id, { annual_amount: annual, monthly_amount: normalizeMoney(annual / 12) }); }} /><i>€</i></div></label>
                <label><span>Notes</span><input className="reservation-control" placeholder="Facultatif" value={line.notes} onChange={(event) => patchRecurring(gite.id, line.id, { notes: event.target.value })} /></label>
                <button type="button" className="table-action table-action--danger professional-recurring-delete" onClick={() => updateRecurring(gite.id, (current) => ({ ...current, expenses: current.expenses.filter((item) => item.id !== line.id) }))}>Supprimer</button>
              </div>;
            })}
          </div>
          <footer><button type="button" className="table-action table-action--neutral" onClick={() => addRecurring(gite.id)}>+ Ajouter un frais</button><button type="button" className="table-action professional-recurring-save" onClick={() => void saveRecurring(gite.id)} disabled={savingId === gite.id}>{savingId === gite.id ? "Enregistrement..." : "Enregistrer ce gîte"}</button></footer>
        </article>;
      })}</section> : null}

      {section === "one-off" ? <section className="professional-expenses-list">
        <article className="card professional-one-off-create"><h2>Ajouter un frais ponctuel</h2><div className="professional-one-off-grid">
          <label className="field">Libellé<input value={newOneOff.label} onChange={(event) => setNewOneOff((current) => ({ ...current, label: event.target.value }))} placeholder="Petit matériel, intervention..." /></label>
          <label className="field">Mois<input type="month" value={newOneOff.month} onChange={(event) => setNewOneOff((current) => ({ ...current, month: event.target.value }))} /></label>
          <label className="field">Montant (€)<input type="number" min="0.01" step="0.01" value={newOneOff.amount} onChange={(event) => setNewOneOff((current) => ({ ...current, amount: event.target.value }))} /></label>
          <label className="field">Portée<select value={newOneOff.gite_id} onChange={(event) => setNewOneOff((current) => ({ ...current, gite_id: event.target.value }))}><option value="">Tous les gîtes</option>{gites.map((gite) => <option key={gite.id} value={gite.id}>{gite.nom}</option>)}</select></label>
          <label className="field">Intervenant (facultatif)<select value={newOneOff.intervenant_id} onChange={(event) => setNewOneOff((current) => ({ ...current, intervenant_id: event.target.value }))}><option value="">Aucun</option>{intervenants.map((item) => <option key={item.id} value={item.id}>{item.nom}</option>)}</select></label>
          <label className="field">Note<input value={newOneOff.notes} onChange={(event) => setNewOneOff((current) => ({ ...current, notes: event.target.value }))} /></label>
        </div><button type="button" onClick={() => void createOneOff()} disabled={savingId === "new-one-off"}>{savingId === "new-one-off" ? "Ajout..." : "Ajouter le frais"}</button></article>
        <article className="card professional-one-off-table-card">
          <header><div><h2>Frais ponctuels de {year}</h2><span>{filteredOneOff.length} dépense(s)</span></div><strong>{formatEuro(filteredOneOff.reduce((sum, expense) => sum + expense.amount, 0))}</strong></header>
          {filteredOneOff.length === 0 ? <div className="stats-empty-chart">Aucun frais ponctuel enregistré pour {year}.</div> : <div className="professional-one-off-table-wrap"><table className="professional-one-off-table">
            <thead><tr><th>Libellé</th><th>Mois</th><th>Portée</th><th>Intervenant</th><th>Note</th><th>Montant</th><th>Actions</th></tr></thead>
            <tbody>{filteredOneOff.map((expense) => {
              const draft = oneOffDrafts[expense.id] ?? draftFromOneOff(expense);
              const editing = editingOneOffId === expense.id;
              const busy = savingId === expense.id;
              return <tr key={expense.id} className={editing ? "is-editing" : ""}>
                <td data-label="Libellé">{editing ? <input aria-label="Libellé" value={draft.label} onChange={(event) => setOneOffDrafts((current) => ({ ...current, [expense.id]: { ...draft, label: event.target.value } }))} /> : <strong>{expense.label}</strong>}</td>
                <td data-label="Mois">{editing ? <input aria-label="Mois" type="month" value={draft.month} onChange={(event) => setOneOffDrafts((current) => ({ ...current, [expense.id]: { ...draft, month: event.target.value } }))} /> : <span className="professional-one-off-month">{formatExpenseMonth(expense.year, expense.month)}</span>}</td>
                <td data-label="Portée">{editing ? <select aria-label="Portée" value={draft.gite_id} onChange={(event) => setOneOffDrafts((current) => ({ ...current, [expense.id]: { ...draft, gite_id: event.target.value } }))}><option value="">Tous les gîtes</option>{gites.map((gite) => <option key={gite.id} value={gite.id}>{gite.nom}</option>)}</select> : <span className="professional-one-off-scope">{expense.scope === "gite" ? expense.gite_nom || "Gîte supprimé" : "Tous les gîtes"}</span>}</td>
                <td data-label="Intervenant">{editing ? <select aria-label="Intervenant" value={draft.intervenant_id} onChange={(event) => setOneOffDrafts((current) => ({ ...current, [expense.id]: { ...draft, intervenant_id: event.target.value } }))}><option value="">Aucun</option>{intervenants.map((item) => <option key={item.id} value={item.id}>{item.nom}</option>)}</select> : expense.intervenant_nom || "—"}</td>
                <td data-label="Note" className="professional-one-off-note">{editing ? <input aria-label="Note" value={draft.notes} onChange={(event) => setOneOffDrafts((current) => ({ ...current, [expense.id]: { ...draft, notes: event.target.value } }))} /> : expense.notes || "—"}</td>
                <td data-label="Montant" className="professional-one-off-amount">{editing ? <input aria-label="Montant" type="number" min="0.01" step="0.01" value={draft.amount} onChange={(event) => setOneOffDrafts((current) => ({ ...current, [expense.id]: { ...draft, amount: event.target.value } }))} /> : <strong>{formatEuro(expense.amount)}</strong>}</td>
                <td data-label="Actions" className="professional-one-off-actions">{editing ? <div className="table-actions">
                  <button type="button" className="table-action professional-one-off-save" onClick={() => void saveOneOff(expense)} disabled={busy}>{busy ? "Enregistrement..." : "Enregistrer"}</button>
                  <button type="button" className="table-action table-action--neutral" onClick={() => cancelOneOffEdit(expense)} disabled={busy}>Annuler</button>
                </div> : <div className="table-actions">
                  <button type="button" className="table-action table-action--neutral" onClick={() => editOneOff(expense)} disabled={savingId !== null}>Modifier</button>
                  <button type="button" className="table-action table-action--danger" onClick={() => void deleteOneOff(expense)} disabled={savingId !== null}>Supprimer</button>
                </div>}</td>
              </tr>;
            })}</tbody>
          </table></div>}
        </article>
      </section> : null}

      {section === "rules" ? <section className="professional-expenses-list"><article className="card"><h2>Catégories</h2><div className="professional-categories">{categories.map((category) => <div key={category.id}><input type="color" value={category.color} onChange={(event) => setCategories((current) => current.map((item) => item.id === category.id ? { ...item, color: event.target.value } : item))} /><input value={category.name} onChange={(event) => setCategories((current) => current.map((item) => item.id === category.id ? { ...item, name: event.target.value } : item))} /></div>)}<button type="button" className="secondary" onClick={() => setCategories((current) => [...current, { id: localId("cat"), name: "Nouvelle catégorie", color: COLORS[current.length % COLORS.length] }])}>Ajouter une catégorie</button></div></article>
        <article className="card"><h2>Règles automatiques</h2>{rules.map((rule) => <div key={rule.id} className="professional-rule"><label><input type="checkbox" checked={rule.enabled} onChange={(event) => setRules((current) => current.map((item) => item.id === rule.id ? { ...item, enabled: event.target.checked } : item))} /> Active</label><input value={rule.label} onChange={(event) => setRules((current) => current.map((item) => item.id === rule.id ? { ...item, label: event.target.value } : item))} /><select value={rule.category_id} onChange={(event) => setRules((current) => current.map((item) => item.id === rule.id ? { ...item, category_id: event.target.value } : item))}>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select><label><input type="number" min="0" max="100" step="0.1" value={rule.rate * 100} onChange={(event) => setRules((current) => current.map((item) => item.id === rule.id ? { ...item, rate: Number(event.target.value) / 100 } : item))} /> % du CA</label></div>)}<button type="button" onClick={() => void saveRules()} disabled={savingId === "rules"}>{savingId === "rules" ? "Enregistrement..." : "Enregistrer les catégories et règles"}</button></article>
      </section> : null}
    </div>
  );
};

export default ProfessionalExpensesPage;
