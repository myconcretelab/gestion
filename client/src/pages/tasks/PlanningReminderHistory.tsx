import { useCallback, useEffect, useState } from "react";
import { apiFetch, isAbortError } from "../../utils/api";
import HelpPopover from "../shared/HelpPopover";
import helpDocumentation from "../shared/helpDocumentation";
import ReservationDetailsDrawer from "../shared/ReservationDetailsDrawer";
import "./planning.css";

type ReminderAttempt = {
  id: string;
  recipient_name: string | null;
  channel: "sms" | "telegram" | null;
  target_date: string;
  attempt_number: number;
  attempted_at: string;
  status: "sent" | "failed" | "uncertain";
  error: string | null;
};

type HistoryPage = {
  attempts: ReminderAttempt[];
  next_cursor: string | null;
};

const statusLabels = {
  sent: "Transmis au prestataire",
  failed: "Échec",
  uncertain: "Résultat à vérifier",
};

const channelLabels = { sms: "SMS", telegram: "Telegram" };
const dateTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Paris",
});
const programmeDate = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export default function PlanningReminderHistory({
  period,
  onClose,
}: {
  period: { id: string; label: string };
  onClose: () => void;
}) {
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (cursor?: string | null, signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const path = `/planning-relay-periods/${period.id}/reminder-history`;
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const page = await apiFetch<HistoryPage>(path + query, { signal });
      setHistory((previous) => ({
        attempts: cursor ? [...(previous?.attempts ?? []), ...page.attempts] : page.attempts,
        next_cursor: page.next_cursor,
      }));
    } catch (reason) {
      if (!isAbortError(reason)) setError("Impossible de charger l’historique des rappels.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [period.id]);

  useEffect(() => {
    const request = new AbortController();
    void load(null, request.signal);
    return () => request.abort();
  }, [load]);

  return (
    <ReservationDetailsDrawer
      open
      className="po-reminder-history-drawer"
      title="Historique des rappels"
      eyebrow="Tâches & plannings"
      summary={[period.label]}
      onClose={onClose}
      headerAside={
        <HelpPopover
          label="À propos de l’historique des rappels"
          documentationHref={helpDocumentation("README.md", "ménages")}
        >
          Chaque ligne correspond à une tentative automatique. « Transmis au
          prestataire » indique que le canal a accepté le message. L’historique
          reprend le dernier résultat encore disponible pour les anciens envois.
        </HelpPopover>
      }
    >
      <div className="po-reminder-history" aria-busy={loading}>
        <div className="po-reminder-history-actions">
          <button type="button" className="tw-secondary" disabled={loading} onClick={() => void load()}>
            Actualiser
          </button>
        </div>
        {error && <p className="tw-error" role="alert">{error}</p>}
        {loading && <p role="status">Chargement des rappels…</p>}
        {!loading && history?.attempts.length === 0 && (
          <p className="po-empty">Aucune tentative d’envoi enregistrée pour ce planning.</p>
        )}
        {history && history.attempts.length > 0 && (
          <ul className="po-reminder-history-list">
            {history.attempts.map((attempt) => (
              <li key={attempt.id}>
                <div className="po-reminder-history-row">
                  <strong>{attempt.recipient_name ?? "Intervenant inconnu"}</strong>
                  <span className={attempt.status === "sent" ? "po-chip" : "tw-error"}>
                    {statusLabels[attempt.status]}
                  </span>
                </div>
                <div className="po-reminder-history-meta">
                  <span>{attempt.channel ? channelLabels[attempt.channel] : "Canal non enregistré"}</span>
                  <time dateTime={attempt.attempted_at}>{dateTime.format(new Date(attempt.attempted_at))}</time>
                  <span>Tentative {attempt.attempt_number}</span>
                  <span>Programme du <time dateTime={attempt.target_date}>{programmeDate.format(new Date(attempt.target_date))}</time></span>
                </div>
                {attempt.error && <p>{attempt.error}</p>}
              </li>
            ))}
          </ul>
        )}
        {history?.next_cursor && (
          <button type="button" className="tw-secondary" disabled={loading} onClick={() => void load(history.next_cursor)}>
            Afficher les tentatives précédentes
          </button>
        )}
      </div>
    </ReservationDetailsDrawer>
  );
}
