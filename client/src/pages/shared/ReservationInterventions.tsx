import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { apiFetch, isApiError } from "../../utils/api";
import { formatWorkMinutes } from "../../utils/intervenantHours";
import HelpPopover from "./HelpPopover";
import helpDocumentation from "./helpDocumentation";
import "./reservationInterventions.css";

type Entry = {
  id: string;
  kind: string;
  person_name: string;
  date: string;
  minutes: number | null;
  paid: boolean;
};
type Result = { entries: Entry[]; workers: { id: string; name: string }[] };
type Submission = { id: string; workerId: string; worked_on: string; minutes: number };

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
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedWorker, setSelectedWorker] = useState("");
  const [selectedDate, setSelectedDate] = useState<string>();
  const [minutes, setMinutes] = useState(60);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const lastSubmission = useRef<Submission>();
  const workedOn = selectedDate ?? defaultDate;
  const workerId = data?.workers.some((worker) => worker.id === selectedWorker)
    ? selectedWorker : data?.workers.length === 1 ? data.workers[0].id : "";

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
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

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workerId || !workedOn || submitting.current || disabled) return;
    const previous = lastSubmission.current;
    const submission = previous?.workerId === workerId && previous.worked_on === workedOn && previous.minutes === minutes
      ? previous : { id: crypto.randomUUID(), workerId, worked_on: workedOn, minutes };
    lastSubmission.current = submission;
    submitting.current = true;
    setSaving(true);
    onBusyChange(true);
    setSaveError("");
    setNotice("");
    try {
      const entry = await apiFetch<Entry>(path, { method: "POST", json: submission });
      setData((current) => current && ({
        ...current,
        entries: [entry, ...current.entries.filter((item) => item.id !== entry.id)]
          .sort((a, b) => b.date.localeCompare(a.date)),
      }));
      lastSubmission.current = undefined;
      setRetry((value) => value + 1);
      setNotice(`Intervention enregistrée pour ${entry.person_name}.`);
    } catch (error) {
      setSaveError(isApiError(error) ? error.message : "Enregistrement impossible. Réessayez.");
    } finally {
      submitting.current = false;
      setSaving(false);
      onBusyChange(false);
    }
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
              Ajustez la durée par quarts d’heure. Les heures sont aussi disponibles dans le suivi des intervenants.
            </HelpPopover>
          </div>
          {data.workers.length === 0 ? <p className="reservation-interventions__muted">Aucun intervenant actif disponible.</p> : (
            <form onSubmit={add}>
              <fieldset disabled={disabled || saving}>
                <div className="reservation-interventions__fields">
                  <label>
                    Intervenant
                    <select required value={workerId} onChange={(event) => {
                      setSelectedWorker(event.target.value);
                      setNotice("");
                    }}>
                      <option value="" disabled>Choisir une personne</option>
                      {data.workers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}</option>)}
                    </select>
                  </label>
                  <label>
                    Date
                    <input type="date" required value={workedOn} onChange={(event) => {
                      setSelectedDate(event.target.value);
                      setNotice("");
                    }} />
                  </label>
                </div>
                <div className="reservation-interventions__duration" role="group" aria-labelledby={`${id}-duration`}>
                  <div>
                    <span id={`${id}-duration`}>Durée</span>
                    <small>15 min par appui</small>
                  </div>
                  <div className="reservation-interventions__stepper">
                    <button
                      type="button" aria-label="Retirer 15 minutes" disabled={minutes <= quarterHour}
                      onClick={() => { setMinutes((value) => Math.max(quarterHour, value - quarterHour)); setNotice(""); }}
                    >−</button>
                    <output aria-label="Durée sélectionnée" aria-live="polite" aria-atomic="true">{formatWorkMinutes(minutes)}</output>
                    <button
                      type="button" aria-label="Ajouter 15 minutes" disabled={minutes >= maxDuration}
                      onClick={() => { setMinutes((value) => Math.min(maxDuration, value + quarterHour)); setNotice(""); }}
                    >+</button>
                  </div>
                </div>
                <button className="reservation-interventions__submit" type="submit" disabled={!workerId || !workedOn}>
                  {saving ? "Enregistrement…" : "Enregistrer l’intervention"}
                </button>
              </fieldset>
            </form>
          )}
          {saveError && <p role="alert" className="reservation-dialog__error">{saveError}</p>}
          <p className="reservation-interventions__notice" role="status">{notice}</p>
        </section>
      )}
      <section className="reservation-dialog__section reservation-interventions__history" aria-labelledby={`${id}-history`}>
        <div className="reservation-interventions__heading">
          <h3 id={`${id}-history`}>Interventions enregistrées</h3>
          {total > 0 && <span className="reservation-interventions__total">{formatWorkMinutes(total)} au total</span>}
        </div>
        {loadError && (
          <div className="reservation-interventions__reload">
            <p role="alert">{loadError}</p>
            <button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>Actualiser</button>
          </div>
        )}
        {data.entries.length === 0 ? (
          <p className="reservation-interventions__empty">Aucune intervention enregistrée pour ce séjour.</p>
        ) : (
          <ul className="reservation-interventions__list">
            {data.entries.map((entry) => (
              <li key={`${entry.kind}:${entry.id}`}>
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
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
