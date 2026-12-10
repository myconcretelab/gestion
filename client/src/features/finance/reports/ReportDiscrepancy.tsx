import HelpPopover from "../../../pages/shared/HelpPopover";
import helpDocumentation from "../../../pages/shared/helpDocumentation";
import { useId, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  categoryLabel,
  formatReportValue,
  getReportPeriod,
  paymentMethodLabel,
  reportChanges,
  reportHasPendingChanges,
  reportPaymentReviewRequired,
  reportReference,
  type EvaluatedOperation,
  type ReportDefinition,
  type ReportProgress,
  type ReportResolution,
  type ReportResult,
} from "@contrats/shared";
import { canCurrentUserAccessPage } from "../../../utils/auth";
import { reservationPaymentsHref } from "../../../utils/reservationNavigation";
import type { ReportWorkspace } from "./ReportsPage";
import { ReportDialog, ReportIcon } from "./ReportUi";
import { automaticResolutionNote } from "./reportAutomaticResolution";

export const resolutionLabel = (outcome: ReportResolution["outcome"]) =>
  outcome === "corrected"
    ? "Déclaration rectifiée"
    : "Écart examiné, déclaration conservée";

const dateLabel = (date: string | null) =>
  date
    ? new Date(`${date}T12:00:00Z`).toLocaleDateString("fr-FR", {
        timeZone: "UTC",
      })
    : "Sans date";

export default function ReportDiscrepancy({
  workspace,
  report,
  result,
  progress,
  month,
  trigger = "button",
}: {
  workspace: ReportWorkspace;
  report: ReportDefinition;
  result: ReportResult;
  progress: ReportProgress | undefined;
  month: string;
  trigger?: "button" | "badge";
}) {
  const {
    state,
    canEdit,
    saving,
    loading,
    mutate,
    notify,
    propertyName,
    error,
  } = workspace;
  const [opened, setOpened] = useState<{
    revision: number;
    factsRevision: string;
  } | null>(null);
  const [outcome, setOutcome] = useState<ReportResolution["outcome"] | "">("");
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const fieldId = useId();
  const reference = reportReference(progress);
  const pending = reportHasPendingChanges(progress, result);
  if (!reference || (!pending && !opened)) return null;
  const changes = reportChanges(reference, result);
  const automaticNote = automaticResolutionNote(report, reference, result);
  const stale = Boolean(
    opened &&
    (opened.revision !== state.revision ||
      opened.factsRevision !== state.factsRevision),
  );
  const blocked =
    stale ||
    !pending ||
    result.reviewCount > 0 ||
    reportPaymentReviewRequired(result) ||
    saving ||
    loading;
  const reviewCurrent = () => {
    setOpened({
      revision: state.revision,
      factsRevision: state.factsRevision,
    });
    setFailed(false);
  };
  const resolve = async (
    choice: ReportResolution["outcome"],
    reason: string,
  ) => {
    if (blocked || !canEdit || reason.trim().length < 3) return;
    setFailed(false);
    if (
      await mutate(
        {
          type: "resolve",
          reportId: report.id,
          outcome: choice,
          note: reason.trim(),
        },
        month,
      )
    ) {
      setOpened(null);
      notify("Écart résolu. Ce rapport a été retiré des rapports à traiter.");
    } else {
      setFailed(true);
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (outcome) await resolve(outcome, note);
  };
  const operationValue = (row: EvaluatedOperation | undefined) =>
    row ? (
      <>
        <strong>{formatReportValue(report, row.value)}</strong>
        <small>
          {
            {
              included: "Inclus",
              excluded: "Hors périmètre",
              review: "À vérifier",
            }[row.status]
          }
        </small>
        <small>
          {dateLabel(row.effectiveDate)} ·{" "}
          {paymentMethodLabel(row.paymentMethod)}
        </small>
        {row.paymentDateEstimated && <small>Date estimée</small>}
      </>
    ) : (
      <span>Absente</span>
    );
  return (
    <>
      <button
        type="button"
        className={
          trigger === "badge"
            ? "rp-badge rp-badge--attention rp-badge--action"
            : "rp-button"
        }
        disabled={saving || loading}
        title={trigger === "badge" ? "Examiner l’écart" : undefined}
        onClick={() => {
          reviewCurrent();
          setOutcome("");
          setNote("");
        }}
      >
        {trigger === "badge" ? (
          <>
            <span aria-hidden="true" />
            Écart à examiner
          </>
        ) : (
          <>
            <ReportIcon name="check" />
            {canEdit ? "Examiner et résoudre l’écart" : "Examiner l’écart"}
          </>
        )}
      </button>
      {opened && (
        <ReportDialog
          title="Examiner l’écart"
          onClose={() => setOpened(null)}
          wide
        >
          <p>
            <strong>
              {report.name} · {report.recipient}
            </strong>
            <br />
            {getReportPeriod(month, report.cadence).label}
          </p>
          <div className="rp-discrepancy-totals">
            <div>
              <span>
                {progress?.resolutions?.length
                  ? "Dernière résolution"
                  : "Copie confirmée"}
              </span>
              <strong>
                {formatReportValue(report, reference.result.total)}
              </strong>
            </div>
            <div>
              <span>Calcul actuel</span>
              <strong>{formatReportValue(report, result.total)}</strong>
            </div>
            <div>
              <span>Écart</span>
              <strong>
                {result.total > reference.result.total ? "+" : ""}
                {formatReportValue(
                  report,
                  result.total - reference.result.total,
                )}
              </strong>
            </div>
          </div>
          <h3>
            Opérations modifiées ({changes.length})
            <HelpPopover
              label="Opérations modifiées"
              documentationHref={helpDocumentation(
                "docs/reports.md",
                "historique-et-conservation",
              )}
            >
              Les changements de date, de mode de paiement ou de statut apparaissent aussi
              lorsque le total reste identique.
            </HelpPopover>
          </h3>
          <div className="rp-discrepancy-changes">
            {changes.map(({ id, before, after }) => {
              const row = after ?? before!;
              return (
                <article key={id} className="rp-discrepancy-change">
                  <header>
                    <strong>
                      {row.guest} · {row.reservation}
                    </strong>
                    <span>
                      {propertyName(row.propertyId)} ·{" "}
                      {categoryLabel(row.category)} ·{" "}
                      {!before ? "Ajoutée" : !after ? "Retirée" : "Modifiée"}
                    </span>
                    {row.reservationId &&
                      canCurrentUserAccessPage("reservations") && (
                        <Link
                          className="rp-text-button"
                          to={reservationPaymentsHref(
                            row.reservationId,
                            row.stayDate,
                          )}
                        >
                          Voir les règlements
                        </Link>
                      )}
                  </header>
                  {before &&
                    after &&
                    before.declarationSourceSignature !==
                      after.declarationSourceSignature && (
                      <p className="rp-field-help">
                        Les informations du registre de déclaration ont changé.
                        Consultez le registre des séjours pour les vérifier.
                      </p>
                    )}
                  <div className="rp-discrepancy-values">
                    <div>
                      <span>Avant</span>
                      {operationValue(before)}
                    </div>
                    <div>
                      <span>Maintenant</span>
                      {operationValue(after)}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {automaticNote && canEdit && (
            <section className="rp-automatic-resolution">
              <h3>Résolution automatique possible</h3>
              <p>
                Le total, les valeurs retenues et les statuts des opérations
                sont inchangés. Cette action conserve la déclaration et
                enregistre la justification suivante :
              </p>
              <p className="rp-automatic-resolution__note">
                <strong>Justification de la résolution automatique</strong>
                <br />
                {automaticNote}
              </p>
              <button
                type="button"
                className="rp-button"
                disabled={blocked}
                onClick={() => void resolve("kept", automaticNote)}
              >
                Résoudre automatiquement
              </button>
            </section>
          )}
          {stale && (
            <div className="rp-notice">
              <div>
                <p role="alert">
                  {pending
                    ? "Les données ont changé pendant l’examen. Relisez la comparaison actualisée avant d’enregistrer. Votre justification est conservée."
                    : "Cet écart n’est plus à résoudre."}
                </p>
                {pending && canEdit && (
                  <button
                    type="button"
                    className="rp-text-button"
                    disabled={saving || loading}
                    onClick={reviewCurrent}
                  >
                    J’ai relu la comparaison actualisée
                  </button>
                )}
              </div>
            </div>
          )}
          {result.reviewCount > 0 && (
            <p className="rp-notice" role="alert">
              Corrigez les opérations à vérifier avant d’enregistrer la
              résolution.
            </p>
          )}
          {reportPaymentReviewRequired(result) && (
            <p className="rp-notice" role="alert">
              Vérifiez les règlements des séjours terminés dans le rapport avant
              d’enregistrer cette résolution.
            </p>
          )}
          {canEdit ? (
            <form onSubmit={submit}>
              <fieldset className="rp-resolution-choices" disabled={blocked}>
                <legend>
                  Comment avez-vous traité cet écart ?
                  <HelpPopover
                    label="Résolution de l’écart"
                    documentationHref={helpDocumentation(
                      "docs/reports.md",
                      "historique-et-conservation",
                    )}
                  >
                    La copie d’origine est conservée. Le rapport réapparaît dans « À traiter »
                    si les données changent de nouveau. La résolution n’envoie aucune
                    déclaration.
                  </HelpPopover>
                </legend>
                {(["corrected", "kept"] as const).map((value) => (
                  <label
                    key={value}
                    className={outcome === value ? "is-selected" : ""}
                  >
                    <input
                      type="radio"
                      name={`${fieldId}-outcome`}
                      value={value}
                      checked={outcome === value}
                      onChange={() => setOutcome(value)}
                      required
                    />
                    <span>
                      <strong>{resolutionLabel(value)}</strong>
                      <small>
                        {value === "corrected"
                          ? "J’ai effectué la démarche de correction auprès du destinataire avec les chiffres actuels."
                          : "Après examen, je conserve la déclaration déjà effectuée et j’explique mon choix."}
                      </small>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label className="rp-field" htmlFor={`${fieldId}-note`}>
                Justification de la résolution
                <textarea
                  id={`${fieldId}-note`}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  required
                  minLength={3}
                  maxLength={1000}
                  rows={3}
                  disabled={blocked}
                  placeholder="Indiquez la démarche effectuée, sa référence ou la raison de conserver la déclaration…"
                />
              </label>
              {failed && !stale && (
                <p className="rp-notice" role="alert">
                  {error || "La résolution n’a pas été enregistrée. Réessayez."}
                </p>
              )}
              <div className="rp-dialog__actions">
                <button
                  type="button"
                  className="rp-button rp-button--secondary"
                  onClick={() => setOpened(null)}
                >
                  {trigger === "badge" ? "Fermer" : "Revenir au rapport"}
                </button>
                <button
                  type="submit"
                  className="rp-button"
                  disabled={blocked || !outcome || note.trim().length < 3}
                >
                  Enregistrer la résolution
                </button>
              </div>
            </form>
          ) : (
            <p className="rp-muted">
              Un accès en écriture est nécessaire pour enregistrer une
              résolution.
            </p>
          )}
        </ReportDialog>
      )}
    </>
  );
}
