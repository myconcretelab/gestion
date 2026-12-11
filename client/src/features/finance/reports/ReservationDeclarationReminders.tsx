import { useId, useState } from "react";
import { Link } from "react-router-dom";
import {
  formatReportValue,
  type ReportReminder,
} from "@contrats/shared";
import { dispatchAppNotice } from "../../../utils/appNotices";
import { ReportIcon } from "./ReportUi";
import { reportReminderHref, reportReminderStatus, useReportReminders } from "./reportReminders";
import "./reservationReminders.css";

export default function ReservationDeclarationReminders({
  year,
  propertyId,
  refreshKey,
  currentTimeMs,
}: {
  year: number;
  propertyId?: string;
  refreshKey: unknown;
  currentTimeMs: number;
}) {
  const headingId = useId();
  const { data, error, retry } = useReportReminders({ year, refreshKey, currentTimeMs });
  const { reminders = [], stale, calculatedAt } = data ?? {};
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<{
    key: string;
    pending: boolean;
  } | null>(null);
  const copyKey = (item: ReportReminder) => `${item.id}:${item.total}`;
  const copy = async (item: ReportReminder) => {
    if (stale || !item.canCopy) return;
    const key = copyKey(item);
    setCopyState({ key, pending: true });
    try {
      const value =
        item.kind === "tourist"
          ? String(item.total)
          : new Intl.NumberFormat("fr-FR", {
              useGrouping: false,
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }).format(item.total / 100);
      await navigator.clipboard.writeText(value);
      setCopyState({ key, pending: false });
      dispatchAppNotice({
        label: "Copie",
        message:
          item.kind === "tourist"
            ? "Nombre de nuitées copié."
            : "Montant copié.",
        tone: "success",
        timeoutMs: 2500,
      });
    } catch {
      setCopyState(null);
      dispatchAppNotice({
        label: "Copie",
        message: "Copie impossible. Sélectionnez le montant pour le copier.",
        tone: "error",
        timeoutMs: 4500,
      });
    }
  };
  const visible = reminders.filter(
    (item) => !propertyId || item.propertyIds.includes(propertyId),
  );
  if (error)
    return (
      <div className="reservation-declarations-error" role="status">
        <span>Les rappels de déclaration sont indisponibles.</span>
        <button
          className="secondary"
          type="button"
          onClick={retry}
        >
          Réessayer
        </button>
      </div>
    );
  if (!visible.length && !stale) return null;
  return (
    <section className="reservation-declarations" aria-labelledby={headingId}>
      <div className="reservation-declarations__heading">
        <span className="reservation-declarations__icon">
          <ReportIcon name="clock" />
        </span>
        <h2 id={headingId}>
          Déclarations à traiter{" "}
          {visible.length > 0 && (
            <span className="reservation-declarations__count">
              {visible.length}
            </span>
          )}
        </h2>
        <Link
          className="reservation-declarations__all"
          to={
            visible[0] ? `/rapports?periode=${visible[0].month}` : "/rapports"
          }
        >
          Tous les rapports <ReportIcon name="arrow" />
        </Link>
      </div>
      {stale && (
        <p className="reservation-declarations__stale" role="status">
          <strong>À actualiser.</strong>{" "}
          {calculatedAt
            ? "Les réservations, les règlements ou la période ont changé depuis le dernier calcul. Les montants affichés sont ceux du dernier calcul enregistré."
            : "Les déclarations n’ont pas encore été calculées."}{" "}
          <Link to="/rapports">Ouvrir les rapports pour actualiser</Link>
        </p>
      )}
      <ul className="reservation-declarations__list">
        {(expanded ? visible : visible.slice(0, 3)).map((item) => (
          <li key={item.id}>
            <div className="reservation-declarations__identity">
              <strong>{item.name}</strong>
              <span>
                {item.period} · {item.recipient}
              </span>
            </div>
            <div className="reservation-declarations__value">
              <strong>{formatReportValue(item, item.total)}</strong>
              {!item.canCopy && <span>Total inclus · à vérifier</span>}
            </div>
            <span
              className={`reservation-declarations__status${item.status === "review" || item.status === "changed" ? " is-review" : ""}`}
            >
              {reportReminderStatus(item)}
            </span>
            <div className="reservation-declarations__actions">
              {!stale && item.canCopy && (
                <button
                  type="button"
                  className="reservation-declarations__copy"
                  disabled={
                    copyState?.key === copyKey(item) && copyState.pending
                  }
                  aria-label={`Copier ${item.kind === "tourist" ? "le nombre de nuitées" : "le montant"} : ${item.name}, ${item.period}, ${item.recipient}`}
                  onClick={() => void copy(item)}
                >
                  <ReportIcon
                    name={
                      copyState?.key === copyKey(item) && !copyState.pending
                        ? "check"
                        : "copy"
                    }
                  />
                  {copyState?.key === copyKey(item) && !copyState.pending
                    ? "Copié"
                    : "Copier"}
                </button>
              )}
              <Link
                className="reservation-declarations__open"
                to={reportReminderHref(item)}
                aria-label={`Ouvrir ${item.name}, ${item.period}, ${item.recipient}`}
              >
                Ouvrir <ReportIcon name="arrow" />
              </Link>
            </div>
          </li>
        ))}
      </ul>
      {visible.length > 3 && (
        <button
          className="reservation-declarations__more"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? "Réduire la liste"
            : `Voir ${visible.length - 3} autre${visible.length - 3 > 1 ? "s" : ""} déclaration${visible.length - 3 > 1 ? "s" : ""}`}
        </button>
      )}
    </section>
  );
}
