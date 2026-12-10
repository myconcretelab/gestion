import { useLayoutEffect, useRef, useState } from "react";
import HelpPopover from "./shared/HelpPopover";
import helpDocumentation from "./shared/helpDocumentation";

export function TodayCleaningActions({ status, startsAt, hasTask, busy, onStatusChange, onValidate }: {
  status?: string | null;
  startsAt?: string | null;
  hasTask: boolean;
  busy: boolean;
  onStatusChange: (status: "in_progress" | "done") => void;
  onValidate?: () => void;
}) {
  const buttons = useRef<HTMLDivElement>(null);
  const statusText = useRef<HTMLParagraphElement>(null);
  const lastAction = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const previous = lastAction.current;
    if (busy || !previous) return;
    if (document.activeElement === document.body) {
      const next = previous.isConnected && !previous.disabled
        ? previous
        : buttons.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
      (next ?? statusText.current)?.focus({ preventScroll: true });
    }
    lastAction.current = null;
  }, [busy, status]);

  const changeStatus = (button: HTMLButtonElement, nextStatus: "in_progress" | "done") => {
    lastAction.current = button;
    onStatusChange(nextStatus);
  };

  const canStart = !startsAt && hasTask && status === "planned";
  const canFinish = !startsAt && hasTask && (status === "planned" || status === "in_progress");
  const description = startsAt ? `Ménage prévu à partir du ${new Date(startsAt).toLocaleString("fr-FR", {
    day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris",
  })}.` : status === "in_progress" ? "Ménage en cours."
    : status === "done" ? "Ménage terminé, en attente de contrôle."
    : !hasTask ? "Aucun ménage n’est planifié pour ce départ."
    : status === "planned" ? "Ménage à faire." : null;

  return (
    <>
      {description ? <p className="today-action-bar__detail-status" role="status" ref={statusText} tabIndex={-1}>{description}</p> : null}
      {canStart || canFinish || onValidate ? (
        <div className="today-action-bar__detail-actions" ref={buttons}>
          {canStart ? (
            <button type="button" data-primary disabled={busy} onClick={(event) => changeStatus(event.currentTarget, "in_progress")}>Commencer le ménage</button>
          ) : null}
          {canFinish ? (
            <button type="button" data-primary={!canStart || undefined} disabled={busy} onClick={(event) => changeStatus(event.currentTarget, "done")}>Ménage terminé</button>
          ) : null}
          {onValidate ? (
            <button type="button" data-primary disabled={busy} onClick={onValidate}>Valider le contrôle</button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export function TodayCleaningPerformer({ assignees, currentUserId, assignedName, busy, onValidate }: {
  assignees: Array<{ id: string; name: string }>;
  currentUserId?: string;
  assignedName?: string;
  busy: boolean;
  onValidate: (assigneeId: string) => void;
}) {
  const [selectedId, setSelectedId] = useState("");

  return (
    <form className="today-action-bar__performer" onSubmit={(event) => {
      event.preventDefault();
      if (selectedId && !busy) onValidate(selectedId);
    }}>
      {assignedName ? <p className="today-action-bar__detail-status">Ménage initialement attribué à <strong>{assignedName}</strong>.</p> : null}
      <div className="help-field">
        <label className="field">Qui a réalisé le ménage ?
          <select required disabled={busy} value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
            <option value="">Choisir l’intervenant…</option>
            {assignees.map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}{assignee.id === currentUserId ? " (moi)" : ""}</option>)}
          </select>
        </label>
        <HelpPopover label="Attribution du ménage" documentationHref={helpDocumentation("README.md", "ménages")}>
          Le forfait est comptabilisé pour cette personne. Le contrôle est enregistré au nom de l’utilisateur connecté.
        </HelpPopover>
      </div>
      <div className="today-action-bar__detail-actions">
        <button type="submit" data-primary disabled={busy || !selectedId}>{busy ? "Validation…" : "Valider le ménage"}</button>
      </div>
    </form>
  );
}
