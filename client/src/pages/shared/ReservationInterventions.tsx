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
type HourEntry = EntryDetails & { minutes: number; updated_at: string; editable: boolean };
type Entry = HourEntry | (EntryDetails & { minutes: null; editable?: false });
type Result = { entries: Entry[]; workers: { id: string; name: string }[] };
type Submission = { id: string; workerId: string; worked_on: string; minutes: number };
type RowAction = { kind: "edit" | "delete"; entry: HourEntry };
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
  const [editMinutes, setEditMinutes] = useState(0);
  const submitting = useRef(false);
  const loadController = useRef<AbortController>();
  const lastSubmission = useRef<Submission>();
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const actionHeading = useRef<HTMLHeadingElement>(null);
  const workedOn = selectedDate ?? defaultDate;
  const workerId = data?.workers.some((worker) => worker.id === selectedWorker)
    ? selectedWorker : data?.workers.length === 1 ? data.workers[0].id : "";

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
    if (active && rowAction) actionHeading.current?.focus();
  }, [active, rowAction]);

  const closeRowAction = () => {
    setRowAction(undefined);
    historyHeading.current?.focus({ preventScroll: true });
  };

  const openRowAction = (kind: RowAction["kind"], entry: HourEntry) => {
    setFeedback(undefined);
    setEditMinutes(entry.minutes);
    setRowAction({ kind, entry });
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
          .sort((a, b) => b.date.localeCompare(a.date)),
      }));
      lastSubmission.current = undefined;
      return `Intervention enregistrée pour ${entry.person_name}.`;
    });
  };

  const submitRowAction = (event: FormEvent<HTMLFormElement>, { kind, entry }: RowAction) => {
    event.preventDefault();
    void mutate(kind, async () => {
      const entryPath = `${path}/${encodeURIComponent(entry.id)}`;
      const version = { expected_updated_at: entry.updated_at };
      if (kind === "delete") {
        await apiFetch(entryPath, { method: "DELETE", json: version });
        setData((current) => current && ({
          ...current, entries: current.entries.filter((item) => item.id !== entry.id || item.minutes === null),
        }));
      } else {
        const updated = await apiFetch<HourEntry>(entryPath, { method: "PATCH", json: { ...version, minutes: editMinutes } });
        setData((current) => current && ({
          ...current, entries: current.entries.map((item) => item.id === entry.id && item.minutes !== null ? updated : item),
        }));
      }
      closeRowAction();
      return kind === "delete" ? "Intervention supprimée." : "Durée de l’intervention modifiée.";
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
              Ajustez la durée par quarts d’heure. Pour corriger une saisie manuelle avant règlement, ouvrez son menu dans l’historique.
            </HelpPopover>
          </div>
          {data.workers.length === 0 ? <p className="reservation-interventions__muted">Aucun intervenant actif disponible.</p> : (
            <form onSubmit={add}>
              <fieldset disabled={waiting}>
                <div className="reservation-interventions__fields">
                  <label>
                    Intervenant
                    <select required value={workerId} onChange={(event) => {
                      setSelectedWorker(event.target.value);
                      setFeedback(undefined);
                    }}>
                      <option value="" disabled>Choisir une personne</option>
                      {data.workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}</option>)}
                    </select>
                  </label>
                  <label>
                    Date
                    <input type="date" required value={workedOn} onChange={(event) => {
                      setSelectedDate(event.target.value);
                      setFeedback(undefined);
                    }} />
                  </label>
                </div>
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
                        { id: "edit", label: "Modifier la durée", icon: "edit", onSelect: () => openRowAction("edit", entry) },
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
                      {rowAction.kind === "edit" ? "Modifier la durée" : "Supprimer cette intervention ?"}
                    </h4>
                    <fieldset disabled={waiting}>
                      {rowAction.kind === "edit" ? (
                        <DurationControl minutes={editMinutes} minimum={rowAction.entry.minutes % quarterHour ? 1 : quarterHour} onChange={setEditMinutes} />
                      ) : (
                        <p>Cette saisie de {formatWorkMinutes(rowAction.entry.minutes)} sera retirée du suivi des heures.</p>
                      )}
                      {historyFeedback?.error && <p role="alert" className="reservation-dialog__error">{historyFeedback.message}</p>}
                      <div className="reservation-interventions__editor-actions">
                        <button type="button" className="secondary" onClick={closeRowAction}>Annuler</button>
                        {rowAction.kind === "edit" ? (
                          <button type="submit" disabled={editMinutes === rowAction.entry.minutes}>
                            {pending === "edit" ? "Enregistrement…" : "Enregistrer la durée"}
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
