import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../utils/api";
import type { CleaningTask } from "./CleaningPage";
import HelpPopover from "./shared/HelpPopover";
import OperationsPeriod from "./shared/OperationsPeriod";
import { addDays, displayDate, parisDay, type ActionTask } from "./tasks/types";

type PlannedCleaning = Pick<CleaningTask, "id" | "gite_name" | "assignee_name" | "starts_at" | "due_at" | "status">;
type PlannedTask = Pick<ActionTask, "id" | "gite_name" | "assignee_name" | "starts_at" | "due_at" | "status" | "title">;
type Row = (PlannedCleaning & { kind: "cleaning" }) | (PlannedTask & { kind: "task" });

export default function PlanningPage({ canManage }: { canManage: boolean }) {
  const [from, setFrom] = useState(parisDay);
  const [to, setTo] = useState(() => addDays(parisDay(), 13));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const query = new URLSearchParams({ from, to });
    setRows(null);
    setError(null);
    void Promise.all([
      apiFetch<{ tasks: PlannedCleaning[] }>(`/cleaning-tasks?${query}`, options),
      apiFetch<{ tasks: PlannedTask[] }>(`/action-tasks?${query}`, options),
    ]).then(([cleanings, tasks]) => {
      if (controller.signal.aborted) return;
      const planned: Row[] = [
        ...cleanings.tasks.filter(({ status }) => status !== "verified").map((row) => ({ ...row, kind: "cleaning" as const })),
        ...tasks.tasks.filter(({ status }) => status !== "done").map((row) => ({ ...row, kind: "task" as const })),
      ];
      setRows(planned.sort((left, right) => left.starts_at.localeCompare(right.starts_at)));
    }).catch(() => {
      if (!controller.signal.aborted) setError("Impossible de charger le planning.");
    });
    return () => controller.abort();
  }, [from, to]);

  return (
    <div className="cleaning-page">
      <header className="cleaning-page__header">
        <div>
          <h1>
            Plannings
            <HelpPopover label="Plannings">Cette vue réunit les ménages et les tâches à effectuer sur la période choisie.</HelpPopover>
          </h1>
          {canManage ? <Link to="/plannings/partages">Plannings partagés et PDF</Link> : null}
        </div>
        <OperationsPeriod from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
      </header>
      <section className="card cleaning-page__section" aria-label="Travail prévu" aria-busy={!rows && !error}>
        {error ? <p role="alert">{error}</p> : null}
        {!rows && !error ? <p>Chargement du planning…</p> : null}
        {rows?.length === 0 ? <p className="field-hint">Aucun ménage ni tâche à effectuer sur cette période.</p> : null}
        {rows?.map((row) => (
          <article className="cleaning-task" key={`${row.kind}-${row.id}`}>
            <div className="cleaning-task__main">
              <h3>{row.kind === "cleaning" ? "Ménage" : row.title}</h3>
              <p>{row.gite_name} · {row.assignee_name ?? "À attribuer"}</p>
            </div>
            <div className="cleaning-task__main">
              <time dateTime={row.starts_at}>{displayDate(row.starts_at)}</time>
              {row.due_at ? <small>Échéance le <time dateTime={row.due_at}>{displayDate(row.due_at)}</time></small> : null}
              {row.status === "in_progress" ? <small>En cours</small> : null}
              {row.kind === "cleaning" && row.status === "done" ? <small>À contrôler</small> : null}
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
