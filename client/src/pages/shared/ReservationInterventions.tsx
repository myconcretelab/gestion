import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { apiFetch, isApiError } from "../../utils/api";
import { formatWorkMinutes } from "../../utils/intervenantHours";
import ActionMenu from "./ActionMenu";
import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import "./reservationInterventions.css";

type EntryDetails = {
  id: string;
  kind: string;
  person_name: string;
  date: string;
  paid: boolean;
};
type HourEntry = EntryDetails & { minutes: number; worker_id: string | null; updated_at: string; editable: boolean };
type Entry = HourEntry | (EntryDetails & { minutes: null; editable?: false });
type WorkerOption = { id: string; name: string };
type Result = { entries: Entry[]; workers: WorkerOption[] };
type HourDraft = { workerId: string; worked_on: string; minutes: number };
type Submission = HourDraft & { id: string };
type RowAction = { kind: "edit"; entry: HourEntry; draft: HourDraft } | { kind: "delete"; entry: HourEntry };
type Operation = "add" | RowAction["kind"];
type Feedback = { area: "add" | "history"; message: string; error?: boolean };

const quarterHour = 15;
const maxDuration = 24 * 60;
const labels: Record<string, string> = {
  hours: "Temps travaillé",
  cleaning_check: "Contrôle ménage",
  full_cleaning: "Ménage complet",
  task: "Tâche au forfait",
};
const workDateFormat: Intl.DateTimeFormatOptions = {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
};
const byLatestDate = (a: Entry, b: Entry) => b.date.localeCompare(a.date);

function InterventionDetailsFields({ workers, workerId, workedOn, originalWorker, onWorkerChange, onDateChange }: {
  workers: WorkerOption[];
  workerId: string;
  workedOn: string;
  originalWorker?: WorkerOption;
  onWorkerChange: (id: string) => void;
  onDateChange: (date: string) => void;
}) {
  const id = useId();
  return (
    <div className="reservation-interventions__fields">
      <div>
        <label htmlFor={`${id}-worker`}>Intervenant</label>
        <select id={`${id}-worker`} required={!originalWorker} value={workerId} onChange={(event) => onWorkerChange(event.target.value)}>
          {!originalWorker && <option value="" disabled>Choisir une personne</option>}
          {originalWorker && !workers.some((worker) => worker.id === originalWorker.id) && (
            <option value={originalWorker.id}>{originalWorker.name}</option>
          )}
          {workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-date`}>Date</label>
        <input id={`${id}-date`} type="date" required value={workedOn} onChange={(event) => onDateChange(event.target.value)} />
      </div>
    </div>
  );
}

const changedHours = ({ entry, draft }: Extract<RowAction, { kind: "edit" }>): Partial<HourDraft> => ({
  ...(draft.workerId !== (entry.worker_id ?? "") ? { workerId: draft.workerId } : {}),
  ...(draft.worked_on !== entry.date ? { worked_on: draft.worked_on } : {}),
  ...(draft.minutes !== entry.minutes ? { minutes: draft.minutes } : {}),
});

function DurationControl({ minutes, minimum = quarterHour, onChange }: {
  minutes: number;
  minimum?: number;
  onChange: (minutes: number) => void;
}) {
  const labelId = useId();
  return (
    <div className="reservation-interventions__duration" role="group" aria-labelledby={labelId}>
      <div>
        <span id={labelId}>Durée</span>
        <small>15 min par appui</small>
      </div>
      <div className="reservation-interventions__stepper">
        <button
          type="button" aria-label="Retirer 15 minutes" disabled={minutes <= minimum}
          onClick={() => onChange(Math.max(minimum, minutes - quarterHour))}
        >−</button>
        <output aria-label="Durée sélectionnée" aria-live="polite" aria-atomic="true">{formatWorkMinutes(minutes)}</output>
        <button
          type="button" aria-label="Ajouter 15 minutes" disabled={minutes >= maxDuration}
          onClick={() => onChange(Math.min(maxDuration, minutes + quarterHour))}
        >+</button>
      </div>
    </div>
  );
}

export default function ReservationInterventions({
  reservationId, defaultDate, active, canWrite, disabled, onBusyChange,
}: {
  reservationId: string;
  defaultDate: string;
  active: boolean;
  canWrite: boolean;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const id = useId();
  const path = `/reservations/${encodeURIComponent(reservationId)}/interventions`;
  const [data, setData] = useState<Result>();
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [feedback, setFeedback] = useState<Feedback>();
  const [selectedWorker, setSelectedWorker] = useState("");
  const [selectedDate, setSelectedDate] = useState<string>();
  const [minutes, setMinutes] = useState(60);
  const [pending, setPending] = useState<Operation>();
  const [rowAction, setRowAction] = useState<RowAction>();
  const submitting = useRef(false);
  const loadController = useRef<AbortController>();
  const lastSubmission = useRef<Submission>();
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const actionHeading = useRef<HTMLHeadingElement>(null);
  const workedOn = selectedDate ?? defaultDate;
  const workerId = data?.workers.some((worker) => worker.id === selectedWorker)
    ? selectedWorker : data?.workers.length === 1 ? data.workers[0].id : "";
  const actionKind = rowAction?.kind;
  const actionEntryId = rowAction?.entry.id;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    loadController.current = controller;
    setLoadError("");
    void apiFetch<Result>(path, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setLoadError(isApiError(error) ? error.message : "Impossible de charger les interventions.");
      }
    });
    return () => controller.abort();
  }, [active, path, retry]);

  useEffect(() => {
    if (active && actionKind && actionEntryId) actionHeading.current?.focus();
  }, [active, actionKind, actionEntryId]);

  const closeRowAction = () => {
    setRowAction(undefined);
    historyHeading.current?.focus({ preventScroll: true });
  };

  const openRowAction = (kind: RowAction["kind"], entry: HourEntry) => {
    setFeedback(undefined);
    setRowAction(kind === "delete" ? { kind, entry } : {
      kind,
      entry,
      draft: { workerId: entry.worker_id ?? "", worked_on: entry.date, minutes: entry.minutes },
    });
  };

  const updateEditDraft = (change: Partial<HourDraft>) => {
    setRowAction((current) => current?.kind === "edit" ? { ...current, draft: { ...current.draft, ...change } } : current);
  };

  const mutate = async (operation: Operation, perform: () => Promise<string>) => {
    if (!canWrite || submitting.current || disabled) return;
    const area = operation === "add" ? "add" : "history";
    submitting.current = true;
    loadController.current?.abort();
    setPending(operation);
    onBusyChange(true);
    setFeedback(undefined);
    try {
      setFeedback({ area, message: await perform() });
      setRetry((value) => value + 1);
    } catch (error) {
      setFeedback({
        area,
        error: true,
        message: isApiError(error) ? error.message : "Impossible d’enregistrer la demande. Réessayez.",
      });
      if (operation !== "add" && isApiError(error) && error.status === 409) {
        closeRowAction();
        setRetry((value) => value + 1);
      }
    } finally {
      submitting.current = false;
      setPending(undefined);
      onBusyChange(false);
    }
  };

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workerId || !workedOn) return;
    void mutate("add", async () => {
      const previous = lastSubmission.current;
      const submission = previous?.workerId === workerId && previous.worked_on === workedOn && previous.minutes === minutes
        ? previous : { id: crypto.randomUUID(), workerId, worked_on: workedOn, minutes };
      lastSubmission.current = submission;
      const entry = await apiFetch<HourEntry>(path, { method: "POST", json: submission });
      setData((current) => current && ({
        ...current,
        entries: [entry, ...current.entries.filter((item) => item.id !== entry.id || item.minutes === null)]
          .sort(byLatestDate),
      }));
      lastSubmission.current = undefined;
      return `Intervention enregistrée pour ${entry.person_name}.`;
    });
  };

  const submitRowAction = (event: FormEvent<HTMLFormElement>, action: RowAction) => {
    event.preventDefault();
    const { kind, entry } = action;
    const changes = action.kind === "edit" ? changedHours(action) : {};
    if (action.kind === "edit" && (!action.draft.worked_on || !Object.keys(changes).length)) return;
    void mutate(kind, async () => {
      const entryPath = `${path}/${encodeURIComponent(entry.id)}`;
      const version = { expected_updated_at: entry.updated_at };
      if (kind === "delete") {
        await apiFetch(entryPath, { method: "DELETE", json: version });
        setData((current) => current && ({
          ...current, entries: current.entries.filter((item) => item.id !== entry.id || item.minutes === null),
        }));
      } else {
        const updated = await apiFetch<HourEntry>(entryPath, { method: "PATCH", json: { ...version, ...changes } });
        setData((current) => current && ({
          ...current,
          entries: current.entries.map((item) => item.id === entry.id && item.minutes !== null ? updated : item).sort(byLatestDate),
        }));
      }
      closeRowAction();
      return kind === "delete" ? "Intervention supprimée." : "Intervention modifiée.";
    });
  };

  if (!data) return (
    <section className="reservation-dialog__section">
      {loadError ? (
        <>
          <p role="alert">{loadError}</p>
          <div><button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>Réessayer</button></div>
        </>
      ) : <p role="status">Chargement des interventions…</p>}
    </section>
  );

  const total = data.entries.reduce((sum, entry) => sum + (entry.minutes ?? 0), 0);
  const addFeedback = feedback?.area === "add" ? feedback : undefined;
  const historyFeedback = feedback?.area === "history" ? feedback : undefined;
  const waiting = disabled || pending !== undefined;

  return (
    <div className="reservation-interventions">
      {canWrite && (
        <section className="reservation-dialog__section reservation-interventions__add" aria-labelledby={`${id}-add`}>
          <div className="reservation-dialog__section-title">
            <h3 id={`${id}-add`}>Ajouter une intervention</h3>
            <HelpPopover
              label="Saisir une intervention"
              documentationHref={helpDocumentation("docs/intervenant-hours.md", "interventions-sur-une-réservation")}
            >
              Avant règlement, le menu d’une saisie manuelle permet de corriger l’intervenant, la date et la durée.
            </HelpPopover>
          </div>
          {data.workers.length === 0 ? <p className="reservation-interventions__muted">Aucun intervenant actif disponible.</p> : (
            <form onSubmit={add}>
              <fieldset disabled={waiting}>
                <InterventionDetailsFields
                  workers={data.workers}
                  workerId={workerId}
                  workedOn={workedOn}
                  onWorkerChange={(value) => { setSelectedWorker(value); setFeedback(undefined); }}
                  onDateChange={(value) => { setSelectedDate(value); setFeedback(undefined); }}
                />
                <DurationControl minutes={minutes} onChange={(value) => {
                  setMinutes(value);
                  setFeedback(undefined);
                }} />
                <button className="reservation-interventions__submit" type="submit" disabled={!workerId || !workedOn}>
                  {pending === "add" ? "Enregistrement…" : "Enregistrer l’intervention"}
                </button>
              </fieldset>
            </form>
          )}
          {addFeedback?.error && <p role="alert" className="reservation-dialog__error">{addFeedback.message}</p>}
          <p className="reservation-interventions__notice" role="status">{!addFeedback?.error && addFeedback?.message}</p>
        </section>
      )}
      <section className="reservation-dialog__section reservation-interventions__history" aria-labelledby={`${id}-history`}>
        <div className="reservation-interventions__heading">
          <h3 ref={historyHeading} tabIndex={-1} id={`${id}-history`}>Interventions enregistrées</h3>
          {total > 0 && <span className="reservation-interventions__total">{formatWorkMinutes(total)} au total</span>}
        </div>
        {loadError && (
          <div className="reservation-interventions__reload">
            <p role="alert">{loadError}</p>
            <button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>Actualiser</button>
          </div>
        )}
        {historyFeedback?.error && !rowAction && <p role="alert" className="reservation-dialog__error">{historyFeedback.message}</p>}
        <p className="reservation-interventions__notice" role="status">{!historyFeedback?.error && historyFeedback?.message}</p>
        {data.entries.length === 0 ? (
          <p className="reservation-interventions__empty">Aucune intervention enregistrée pour ce séjour.</p>
        ) : (
          <ul className="reservation-interventions__list">
            {data.entries.map((entry) => (
              <li key={`${entry.kind}:${entry.id}`}>
                <div className="reservation-interventions__row">
                  <div className="reservation-interventions__person">
                    <strong>{entry.person_name}</strong>
                    <span>
                      <time dateTime={entry.date}>{new Date(`${entry.date}T12:00:00Z`).toLocaleDateString("fr-FR", workDateFormat)}</time>
                      {" · "}{labels[entry.kind] ?? "Intervention"}
                    </span>
                  </div>
                  {(entry.minutes !== null || entry.paid) && (
                    <div className="reservation-interventions__value">
                      {entry.minutes !== null && <strong>{formatWorkMinutes(entry.minutes)}</strong>}
                      {entry.paid && <small>Réglée</small>}
                    </div>
                  )}
                  {canWrite && entry.editable && (
                    <ActionMenu
                      ariaLabel={`Actions pour l’intervention de ${entry.person_name}`}
                      disabled={waiting}
                      items={[
                        { id: "edit", label: "Modifier l’intervention", icon: "edit", onSelect: () => openRowAction("edit", entry) },
                        { id: "delete", label: "Supprimer l’intervention", icon: "trash", danger: true, onSelect: () => openRowAction("delete", entry) },
                      ]}
                    />
                  )}
                </div>
                {rowAction?.entry.id === entry.id && entry.minutes !== null && (
                  <form
                    className="reservation-interventions__editor"
                    aria-labelledby={`${id}-row-action`}
                    onSubmit={(event) => submitRowAction(event, rowAction)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && !waiting) {
                        event.preventDefault();
                        closeRowAction();
                      }
                    }}
                  >
                    <h4 id={`${id}-row-action`} ref={actionHeading} tabIndex={-1}>
                      {rowAction.kind === "edit" ? "Modifier l’intervention" : "Supprimer cette intervention ?"}
                    </h4>
                    <fieldset disabled={waiting}>
                      {rowAction.kind === "edit" ? (
                        <>
                          <InterventionDetailsFields
                            workers={data.workers}
                            workerId={rowAction.draft.workerId}
                            workedOn={rowAction.draft.worked_on}
                            originalWorker={{ id: rowAction.entry.worker_id ?? "", name: rowAction.entry.person_name }}
                            onWorkerChange={(workerId) => updateEditDraft({ workerId })}
                            onDateChange={(worked_on) => updateEditDraft({ worked_on })}
                          />
                          <DurationControl
                            minutes={rowAction.draft.minutes}
                            minimum={rowAction.entry.minutes % quarterHour ? 1 : quarterHour}
                            onChange={(minutes) => updateEditDraft({ minutes })}
                          />
                        </>
                      ) : (
                        <p>Cette saisie de {formatWorkMinutes(rowAction.entry.minutes)} sera retirée du suivi des heures.</p>
                      )}
                      {historyFeedback?.error && <p role="alert" className="reservation-dialog__error">{historyFeedback.message}</p>}
                      <div className="reservation-interventions__editor-actions">
                        <button type="button" className="secondary" onClick={closeRowAction}>Annuler</button>
                        {rowAction.kind === "edit" ? (
                          <button type="submit" disabled={!rowAction.draft.worked_on || !Object.keys(changedHours(rowAction)).length}>
                            {pending === "edit" ? "Enregistrement…" : "Enregistrer la saisie"}
                          </button>
                        ) : (
                          <button type="submit" className="reservation-interventions__delete">
                            {pending === "delete" ? "Suppression…" : "Confirmer la suppression"}
                          </button>
                        )}
                      </div>
                    </fieldset>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
