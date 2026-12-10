import HelpPopover from "../../../pages/shared/HelpPopover";
import helpDocumentation from "../../../pages/shared/helpDocumentation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import type { ReportWorkspace } from "./ReportsPage";
import AccommodationBreakdown from "./AccommodationBreakdown";
import ReportCopyAmount from "./ReportCopyAmount";
import ReportPlatformAmounts from "./ReportPlatformAmounts";
import ReportPageHeader from "./ReportPageHeader";
import ReportProgressActions from "./ReportProgressActions";
import ReportNightRegister, {
  useReportNightRegister,
} from "./ReportNightRegister";
import ReportNightRegisterIssues from "./ReportNightRegisterIssues";
import ReportDiscrepancy, { resolutionLabel } from "./ReportDiscrepancy";
import ReportPaymentAlerts from "./ReportPaymentAlerts";
import ReservationPaymentPopover from "../../../pages/shared/ReservationPaymentPopover";
import { canCurrentUserAccessPage } from "../../../utils/auth";
import { reservationPaymentsHref } from "../../../utils/reservationNavigation";
import {
  nightGuestGroupsLabel,
  reportHasPendingChanges,
  reportReference,
  reportPaymentReviewRequired,
  reportReviewCount,
} from "@contrats/shared";
import useReportPaymentReservations from "./useReportPaymentReservations";
import { canAccessReportSource, sourceCorrectionHref } from "./reportSources";
import {
  categoryLabel,
  evaluateWorkspaceReport,
  paymentMethodLabel,
  formatReportValue,
  getReportPeriod,
  reportCsv,
  reportPeriodKey,
  reportStatus,
  reportAmountBasisLabel,
  operationAmountBasisLabel,
  reportTotalLabel,
  reportBookingSourcesLabel,
  type ReportDefinition,
  type EvaluatedOperation,
  type OperationOverride,
  type OperationStatus,
} from "./reportModel";
import {
  ReportBadge,
  ReportDialog,
  ReportEmpty,
  ReportIcon,
  ReportKindIcon,
} from "./ReportUi";

const statusLabels: Record<OperationStatus, string> = {
  included: "Inclus",
  review: "À vérifier",
  excluded: "Hors périmètre",
};
const dateLabel = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("fr-FR", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: value.includes("T") ? "Europe/Paris" : "UTC",
      }).format(new Date(value.includes("T") ? value : value + "T12:00:00Z"))
    : "Date à vérifier";

export default function ReportDetail({
  workspace,
}: {
  workspace: ReportWorkspace;
}) {
  const { reportId } = useParams();
  const {
    state,
    mutate,
    saving,
    loading,
    refresh,
    propertyName,
    month,
    href,
    canEdit: workspaceCanEdit,
    notify,
  } = workspace;
  const [filter, setFilter] = useState<OperationStatus>("included");
  const [search, setSearch] = useState("");
  const operationsSection = useRef<HTMLElement>(null);
  const [selectedRow, setSelectedRow] = useState<EvaluatedOperation | null>(
    null,
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [snapshotKey, setSnapshotKey] = useState<string | null>(null);
  const [resolutionIndex, setResolutionIndex] = useState<number | null>(null);
  const [lastCorrection, setLastCorrection] = useState<{
    key: string;
    id: string;
    previous?: OperationOverride;
  } | null>(null);
  useEffect(() => {
    setLastCorrection(null);
    setSnapshotKey(null);
    setResolutionIndex(null);
    setSelectedRow(null);
    setHistoryOpen(false);
  }, [reportId, month]);
  const activeReport = state.reports.find((item) => item.id === reportId);
  const archivedReport = state.archivedReports?.find(
    (item) => item.id === reportId,
  );
  const archived = !activeReport && Boolean(archivedReport);
  const report = activeReport ?? archivedReport;
  const canEdit = workspaceCanEdit && !archived;
  const snapshots = Object.entries(state.progress)
    .filter(
      ([entryKey, value]) =>
        report && entryKey.startsWith(`${report.id}:`) && value.snapshot,
    )
    .sort((a, b) =>
      b[1].snapshot!.confirmedAt.localeCompare(a[1].snapshot!.confirmedAt),
    );
  const effectiveSnapshotKey =
    snapshotKey && report && snapshotKey.startsWith(`${report.id}:`)
      ? snapshotKey
      : archived
        ? (snapshots[0]?.[0] ?? null)
        : null;
  const result = report ? evaluateWorkspaceReport(state, report, month) : null;
  const showPayments =
    filter === "review" &&
    !effectiveSnapshotKey &&
    report?.kind !== "tourist" &&
    canCurrentUserAccessPage("reservations");
  const paymentReservations = useReportPaymentReservations(
    showPayments
      ? (result?.rows.flatMap((row) =>
          row.status === "review" && row.reservationId
            ? [row.reservationId]
            : [],
        ) ?? [])
      : [],
    `${state.organizationId}:${state.factsRevision}:${state.revision}`,
  );
  const selectedProgress = effectiveSnapshotKey
    ? state.progress[effectiveSnapshotKey]
    : undefined;
  const resolution =
    resolutionIndex !== null
      ? selectedProgress?.resolutions?.[resolutionIndex]
      : undefined;
  const snapshot = resolution
    ? { ...resolution, confirmedAt: resolution.resolvedAt }
    : selectedProgress?.snapshot;
  const displayedMonth =
    snapshot && effectiveSnapshotKey && report
      ? effectiveSnapshotKey.slice(report.id.length + 1, report.id.length + 8)
      : month;
  const archive =
    snapshot && effectiveSnapshotKey
      ? { key: effectiveSnapshotKey, resolution: resolutionIndex ?? undefined }
      : undefined;
  const registerReportId =
    (snapshot?.definition ?? report)?.kind === "tourist" &&
    (!snapshot || snapshot.nightRegister)
      ? report?.id
      : undefined;
  const nightRegister = useReportNightRegister({
    reportId: registerReportId,
    month: displayedMonth,
    workspace,
    archive,
  });
  if (!report || !result)
    return (
      <div className="rp-empty">
        <h1>Rapport introuvable</h1>
        <Link to={href()}>Revenir aux rapports</Link>
      </div>
    );
  const key = reportPeriodKey(report, month);
  const progress = state.progress[key];
  const displayedReport = snapshot?.definition ?? report;
  const displayedResult = snapshot?.result ?? result;
  const currentStatus = reportStatus(progress, result);
  const differs = reportHasPendingChanges(progress, result);
  const reference = reportReference(progress);
  const lastResolution = progress?.resolutions?.at(-1);
  const draft = state.drafts[report.id];
  const unappliedBasis =
    !snapshot &&
    draft &&
    report.dateBasis === "payment" &&
    (draft.otaAmountBasis ?? "gross") !== (report.otaAmountBasis ?? "gross");
  const rows = displayedResult.rows.filter(
    (row) =>
      row.status === filter &&
      `${row.guest} ${row.reservation} ${propertyName(row.propertyId)} ${categoryLabel(row.category)} ${row.bookingSource ?? row.channel}`
        .toLocaleLowerCase("fr")
        .includes(search.toLocaleLowerCase("fr")),
  );
  const manager = state.managers?.find(
    (item) => item.id === displayedReport.managerId,
  );
  const identity = {
    name: manager?.name ?? displayedReport.recipient,
    label: manager
      ? "Gestionnaire"
      : displayedReport.kind === "social"
        ? "Exploitant"
        : "Destinataire ou usage",
    detail:
      manager &&
      displayedReport.kind === "social" &&
      manager.name !== displayedReport.recipient
        ? `Exploitant : ${displayedReport.recipient}`
        : undefined,
  };
  const exportCsv = () => {
    const url = URL.createObjectURL(
      new Blob([reportCsv(displayedReport, displayedResult)], {
        type: "text/csv;charset=utf-8;",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `rapport-${report.kind}-${getReportPeriod(displayedMonth, displayedReport.cadence).start}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("Export CSV généré.");
  };
  const correct = async (
    row: EvaluatedOperation,
    override?: OperationOverride,
  ) => {
    if (!canEdit || snapshot) return;
    const previous = state.overrides[key]?.[row.id];
    if (
      !(await mutate({
        type: "override",
        reportId: report.id,
        operationId: row.id,
        override: override ?? null,
      }))
    )
      return;
    setLastCorrection({ key, id: row.id, previous });
    setSelectedRow(null);
    notify("Correction enregistrée pour ce rapport et cette période.");
  };
  const undo = async () => {
    if (!lastCorrection || !canEdit) return;
    if (
      !(await mutate({
        type: "override",
        reportId: report.id,
        operationId: lastCorrection.id,
        override: lastCorrection.previous ?? null,
      }))
    )
      return;
    setLastCorrection(null);
    notify("La dernière correction a été annulée.");
  };
  return (
    <>
      <ReportPageHeader
        title={displayedReport.name}
        identity={identity}
        back={{ to: href(), label: "Tous les rapports" }}
        status={
          <ReportBadge
            tone={
              snapshot
                ? "complete"
                : differs || reportReviewCount(result)
                  ? "attention"
                  : progress?.ready
                    ? "primary"
                    : progress?.snapshot
                      ? "complete"
                      : "neutral"
            }
          >
            {snapshot
              ? resolution
                ? "Résolution enregistrée"
                : "Copie confirmée"
              : currentStatus}
          </ReportBadge>
        }
        meta={
          <>
            {archived && <span>Rapport retiré</span>}
            <span>
              {getReportPeriod(displayedMonth, displayedReport.cadence).label}
            </span>
            {displayedReport.kind === "tourist" && (
              <span>
                {displayedReport.nightDeclaration
                  ? "Adultes taxables après exonérations"
                  : snapshot && !displayedReport.nightGuests
                    ? "Occupants selon la copie confirmée"
                    : nightGuestGroupsLabel(displayedReport.nightGuests)}
              </span>
            )}
            {snapshot && !archived ? (
              <button
                className="rp-text-button"
                type="button"
                onClick={() => {
                  setSnapshotKey(null);
                  setFilter("included");
                }}
              >
                Revenir au calcul courant
              </button>
            ) : !snapshot ? (
              progress?.snapshot && (
                <button
                  className="rp-text-button"
                  type="button"
                  onClick={() => {
                    setSnapshotKey(key);
                    setResolutionIndex(null);
                    setFilter("included");
                  }}
                >
                  Voir la copie confirmée
                </button>
              )
            ) : null}
          </>
        }
        actions={
          <>
            {!archived && (
              <button
                type="button"
                className="rp-icon-button"
                aria-label="Actualiser les données"
                disabled={saving || loading}
                onClick={refresh}
              >
                <ReportIcon name="refresh" />
              </button>
            )}
            <button
              type="button"
              className="rp-button rp-button--secondary"
              onClick={() => setHistoryOpen(true)}
            >
              <ReportIcon name="clock" />
              Historique{snapshots.length ? ` (${snapshots.length})` : ""}
            </button>
            <button
              type="button"
              className="rp-button rp-button--secondary"
              onClick={exportCsv}
            >
              <ReportIcon name="download" />
              Exporter
            </button>
            {canEdit && (
              <Link
                className="rp-button rp-button--secondary"
                to={href(`/${report.id}/modifier`)}
              >
                <ReportIcon name="settings" />
                Réglages
              </Link>
            )}
          </>
        }
      />
      {unappliedBasis && (
        <div className="rp-notice rp-basis-draft">
          <ReportIcon name="info" />
          <div>
            <strong>
              Votre choix « {reportAmountBasisLabel(draft)} » n’est pas encore
              appliqué.
            </strong>
            <p>
              La règle enregistrée est « {reportAmountBasisLabel(report)} ».
              Appliquez les règles dans les réglages pour enregistrer votre
              choix.
            </p>
            {canEdit && (
              <Link
                className="rp-text-button"
                to={href(`/${report.id}/modifier`)}
              >
                Reprendre les réglages <ReportIcon name="arrow" />
              </Link>
            )}
          </div>
        </div>
      )}
      {snapshot && (
        <div className="rp-notice rp-notice--primary">
          <ReportIcon name="check" />
          <p>
            {resolution ? `${resolutionLabel(resolution.outcome)} · ` : ""}Copie
            figée le {dateLabel(snapshot.confirmedAt)}. Les corrections
            ultérieures ne modifient pas ce contenu.
            {resolution && (
              <>
                <br />
                Justification : {resolution.note}
              </>
            )}
          </p>
        </div>
      )}
      {!snapshot && differs && (
        <div className="rp-notice">
          <ReportIcon name="info" />
          <div>
            <strong>
              Les données ont évolué depuis{" "}
              {lastResolution ? "la dernière résolution" : "votre confirmation"}
              .
            </strong>
            <p>
              Écart du calcul courant :{" "}
              {result.total - reference!.result.total > 0 ? "+" : ""}
              {formatReportValue(
                report,
                result.total - reference!.result.total,
              )}
              .{" "}
              <button
                type="button"
                className="rp-text-button"
                onClick={() => {
                  setSnapshotKey(key);
                  setResolutionIndex(
                    lastResolution ? progress!.resolutions!.length - 1 : null,
                  );
                  setFilter("included");
                }}
              >
                {lastResolution
                  ? "Consulter la dernière résolution"
                  : "Consulter la copie confirmée"}
              </button>
            </p>
          </div>
        </div>
      )}
      {!snapshot && !differs && lastResolution && (
        <div className="rp-notice rp-notice--primary">
          <ReportIcon name="check" />
          <div>
            <strong>
              Écart résolu le {dateLabel(lastResolution.resolvedAt)}
            </strong>
            <p>
              {resolutionLabel(lastResolution.outcome)}. {lastResolution.note}
            </p>
            <p>
              Ce rapport est retiré des rapports à traiter. La confirmation
              d’origine et les résolutions restent disponibles dans
              l’historique.
            </p>
          </div>
        </div>
      )}
      <section className="rp-report-summary" aria-label="Synthèse du rapport">
        <div className="rp-total-card">
          <span className="rp-overline">
            {snapshot
              ? resolution
                ? "Résolution enregistrée · "
                : "Copie confirmée · "
              : ""}
            {reportTotalLabel(displayedReport, displayedResult)}
          </span>
          <strong className="rp-total-value">
            {formatReportValue(displayedReport, displayedResult.total)}
          </strong>
          {displayedReport.kind !== "tourist" && (
            <ReportCopyAmount
              totalCents={displayedResult.total}
              disabled={!snapshot && reportPaymentReviewRequired(result)}
            />
          )}
          <ReportPlatformAmounts
            report={displayedReport}
            result={displayedResult}
          />
          <span>
            {displayedReport.kind === "tourist"
              ? "Une personne hébergée pendant une nuit = une nuitée. Les séjours sont répartis entre les mois concernés."
              : "Les opérations à vérifier et hors périmètre sont présentées séparément."}
          </span>
          <div className="rp-total-rule">
            <ReportIcon name="filter" />
            {displayedReport.propertyIds.length} logement
            {displayedReport.propertyIds.length > 1 ? "s" : ""} ·{" "}
            {displayedReport.categories.length} catégorie
            {displayedReport.categories.length > 1 ? "s" : ""} ·{" "}
            {displayedReport.dateBasis === "payment"
              ? "Date d’encaissement"
              : displayedReport.kind === "tourist"
                ? "Nuits occupées"
                : "Début du séjour"}
            {" · "}
            {reportBookingSourcesLabel(displayedReport)}
            {displayedReport.managerId && (
              <>
                {" "}
                · Gestionnaire :{" "}
                {state.managers?.find(
                  (manager) => manager.id === displayedReport.managerId,
                )?.name ?? displayedReport.recipient}
              </>
            )}
          </div>
          <AccommodationBreakdown
            report={displayedReport}
            result={displayedResult}
          />
        </div>
        <div className="rp-next-step">
          <span className="rp-overline">État du rapport</span>
          <h2>
            {snapshot
              ? "Copie enregistrée"
              : differs
                ? "Écart à résoudre"
                : reportReviewCount(result)
                  ? "Vérifications nécessaires"
                  : progress?.snapshot
                    ? lastResolution
                      ? "Écart résolu"
                      : "Transmission confirmée"
                    : progress?.ready
                      ? "Rapport prêt"
                      : "Préparation du rapport"}
          </h2>
          <p>
            {snapshot
              ? resolution
                ? "Cette copie et son export reprennent les opérations examinées au moment de cette résolution."
                : "Cette copie et son export reprennent les opérations au moment de votre confirmation."
              : differs
                ? "Comparez les opérations modifiées, puis enregistrez la manière dont vous avez traité cet écart."
                : reportPaymentReviewRequired(result)
                  ? "Vérifiez les règlements des séjours terminés ou justifiez les sommes encore impayées avant de préparer votre copie."
                  : result.reviewCount
                    ? `${result.reviewCount} opération${result.reviewCount > 1 ? "s demandent" : " demande"} une vérification avant de préparer votre copie.`
                    : progress?.snapshot
                      ? lastResolution
                        ? "La résolution est enregistrée. Une nouvelle modification des données fera réapparaître ce rapport dans les rapports à traiter."
                        : "Votre confirmation et les chiffres correspondants sont disponibles dans l’historique."
                      : progress?.ready
                        ? "Après votre démarche sur le service concerné, vous pourrez en confirmer la transmission ici."
                        : "Examinez les opérations incluses, puis marquez ce rapport comme prêt."}
          </p>
          {!snapshot && reportPaymentReviewRequired(result) && (
            <a className="rp-button" href="#rp-payment-alerts">
              Examiner les règlements des séjours terminés
              <ReportIcon name="arrow" />
            </a>
          )}
          {!snapshot && result.reviewCount > 0 && (
            <button
              type="button"
              className="rp-button"
              onClick={() => {
                setFilter("review");
                setSearch("");
                window.requestAnimationFrame(() => {
                  operationsSection.current?.scrollIntoView({
                    block: "start",
                    behavior: window.matchMedia(
                      "(prefers-reduced-motion: reduce)",
                    ).matches
                      ? "instant"
                      : "smooth",
                  });
                  operationsSection.current?.focus({ preventScroll: true });
                });
              }}
            >
              {result.reviewCount === 1
                ? "Examiner l’opération"
                : `Examiner les ${result.reviewCount} opérations`}
              <ReportIcon name="arrow" />
            </button>
          )}
          {!snapshot && (
            <ReportDiscrepancy
              key={`discrepancy:${report.id}:${month}`}
              workspace={workspace}
              report={report}
              result={result}
              progress={progress}
              month={month}
            />
          )}
          {!snapshot && (
            <ReportProgressActions
              key={`${report.id}:${month}`}
              workspace={workspace}
              report={report}
              result={result}
              progress={progress}
              month={month}
            />
          )}
        </div>
      </section>
      <ReportPaymentAlerts
        key={`payment-alerts:${report.id}:${displayedMonth}:${effectiveSnapshotKey}:${resolutionIndex}`}
        workspace={workspace}
        reportId={report.id}
        month={displayedMonth}
        result={displayedResult}
        archived={Boolean(snapshot)}
      />
      {registerReportId && (
        <ReportNightRegister
          key={`${report.id}:${displayedMonth}:${effectiveSnapshotKey}:${resolutionIndex}`}
          reportId={report.id}
          month={displayedMonth}
          workspace={workspace}
          archive={archive}
          register={nightRegister}
        />
      )}
      <section
        ref={operationsSection}
        tabIndex={-1}
        className="rp-panel rp-operations-panel"
        aria-labelledby="rp-operations-heading"
      >
        <div className="rp-panel-heading">
          <div>
            <h2 id="rp-operations-heading">Opérations</h2>
          </div>
          <label className="rp-search">
            <ReportIcon name="search" />
            <span className="rp-sr-only">Rechercher une opération</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Voyageur, logement, source…"
            />
          </label>
        </div>
        <div className="rp-operations-toolbar">
          <div className="rp-filter-tabs" aria-label="Filtrer les opérations">
            {(["included", "review", "excluded"] as const).map((status) => (
              <button
                key={status}
                type="button"
                className={filter === status ? "is-active" : ""}
                aria-pressed={filter === status}
                onClick={() => setFilter(status)}
              >
                {statusLabels[status]}
                <span>
                  {
                    displayedResult.rows.filter((row) => row.status === status)
                      .length
                  }
                </span>
              </button>
            ))}
          </div>
          {lastCorrection && canEdit && !snapshot && (
            <button
              className="rp-text-button"
              type="button"
              onClick={() => void undo()}
            >
              <ReportIcon name="undo" />
              Annuler la dernière correction
            </button>
          )}
        </div>
        <div className="rp-operations-table">
          <div className="rp-operation-head" aria-hidden="true">
            <span>Opération</span>
            <span>Logement et catégorie</span>
            <span>Source de réservation</span>
            <span>Date retenue</span>
            <span>
              {displayedReport.kind === "tourist"
                ? "Nuitées"
                : "Montant retenu"}
            </span>
            <span />
          </div>
          {rows.map((row) => {
            const reservation = row.reservationId
              ? paymentReservations.reservations[row.reservationId]
              : undefined;
            const amount = (
              <>
                <strong>{formatReportValue(displayedReport, row.value)}</strong>
                {(row.ota || row.paymentMethod === "platform") && (
                  <small>
                    {operationAmountBasisLabel(displayedReport, row)}
                  </small>
                )}
              </>
            );
            return (
              <div className="rp-operation-row" key={row.id}>
                <button
                  type="button"
                  className="rp-operation-open"
                  aria-label={`Détail de l’opération : ${row.guest} · ${categoryLabel(row.category)} · ${formatReportValue(displayedReport, row.value)}`}
                  onClick={() => setSelectedRow(row)}
                />
                <span className="rp-operation-person">
                  <span className="rp-avatar">
                    {row.guest
                      .split(" ")
                      .map((part) => part[0])
                      .join("")}
                  </span>
                  <span>
                    <strong>{row.guest}</strong>
                    <small>
                      {row.reservation} ·{" "}
                      {paymentMethodLabel(row.paymentMethod)}
                    </small>
                  </span>
                </span>
                <span className="rp-operation-category">
                  <strong>{propertyName(row.propertyId)}</strong>
                  <small>{categoryLabel(row.category)}</small>
                </span>
                <span className="rp-operation-source">
                  <span className="rp-operation-source-label">Source : </span>
                  {row.bookingSource ?? row.channel}
                </span>
                <span className="rp-operation-date">
                  {dateLabel(row.effectiveDate)}
                  {displayedReport.dateBasis === "payment" &&
                    row.paymentDateEstimated && <small>Date estimée</small>}
                </span>
                <div className="rp-operation-value">
                  {showPayments && row.reservationId ? (
                    <div className="rp-operation-payments">
                      {reservation ? (
                        <ReservationPaymentPopover
                          reservation={reservation}
                          triggerHeader={
                            <>
                              <span className="rp-operation-retained">
                                {amount}
                              </span>
                              <span className="rp-operation-payments__label">
                                Reste à payer · séjour
                              </span>
                            </>
                          }
                          onUpdated={(tracking, bookingSource) => {
                            paymentReservations.update(
                              reservation,
                              tracking,
                              bookingSource,
                            );
                            void refresh();
                          }}
                        />
                      ) : (
                        <>
                          {amount}
                          {paymentReservations.errors[row.reservationId] ? (
                            <button
                              type="button"
                              className="rp-text-button"
                              title={
                                paymentReservations.errors[row.reservationId]
                              }
                              onClick={paymentReservations.retry}
                            >
                              Règlements indisponibles · Réessayer
                            </button>
                          ) : (
                            <span className="rp-muted" role="status">
                              Chargement…
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  ) : (
                    amount
                  )}
                </div>
                <ReportIcon name="arrow" />
              </div>
            );
          })}
          {!rows.length && (
            <ReportEmpty
              title={
                search
                  ? "Aucune opération correspondante"
                  : filter === "review"
                    ? "Aucune opération à vérifier"
                    : "Aucune opération dans cette sélection"
              }
            >
              {search
                ? "Essayez un autre nom, logement, catégorie ou source."
                : "Les autres onglets présentent le reste des opérations de la période."}
            </ReportEmpty>
          )}
        </div>
        {!snapshot &&
          nightRegister.data &&
          nightRegister.data.incompleteCount > 0 && (
            <ReportNightRegisterIssues
              data={nightRegister.data}
              operations={result.rows}
              workspace={workspace}
              month={month}
              onSaved={nightRegister.reload}
            />
          )}
      </section>
      {selectedRow && (
        <OperationDialog
          key={selectedRow.id}
          row={selectedRow}
          report={displayedReport}
          formattedValue={formatReportValue(displayedReport, selectedRow.value)}
          canEdit={canEdit && !snapshot}
          canOverride={
            report.kind !== "social" && report.kind !== "tourist" && !saving
          }
          sourceHref={
            selectedRow.reservationId
              ? reservationPaymentsHref(
                  selectedRow.reservationId,
                  selectedRow.stayDate,
                )
              : undefined
          }
          existingOverride={state.overrides[key]?.[selectedRow.id]}
          correctionLinks={selectedRow.issues
            .filter((issue) => issue.kind !== "correction")
            .map((issue) => ({
              issue,
              href: canAccessReportSource(issue, selectedRow)
                ? sourceCorrectionHref(workspace, report.id, selectedRow, issue)
                : "",
            }))}
          onClose={() => setSelectedRow(null)}
          onSave={(override) => void correct(selectedRow, override)}
        />
      )}
      {historyOpen && (
        <ReportDialog
          title="Historique du rapport"
          onClose={() => setHistoryOpen(false)}
        >
          {!snapshots.length ? (
            <ReportEmpty title="Aucune copie enregistrée">
              Une copie apparaîtra lorsque vous confirmerez la transmission
              d’une période.
            </ReportEmpty>
          ) : (
            <div className="rp-history-list">
              {snapshots.map(([entryKey, entry]) => {
                const item = entry.snapshot!;
                const itemMonth = entryKey.slice(
                  report.id.length + 1,
                  report.id.length + 8,
                );
                return (
                  <div key={entryKey}>
                    <button
                      type="button"
                      onClick={() => {
                        setSnapshotKey(entryKey);
                        setResolutionIndex(null);
                        setHistoryOpen(false);
                        setFilter("included");
                      }}
                    >
                      <ReportIcon name="document" />
                      <span>
                        <strong>
                          {
                            getReportPeriod(itemMonth, item.definition.cadence)
                              .label
                          }
                        </strong>
                        <small>Confirmé le {dateLabel(item.confirmedAt)}</small>
                      </span>
                      <b>
                        {formatReportValue(item.definition, item.result.total)}
                      </b>
                      <ReportIcon name="arrow" />
                    </button>
                    {(entry.resolutions ?? []).map((record, index) => (
                      <button
                        type="button"
                        key={index}
                        onClick={() => {
                          setSnapshotKey(entryKey);
                          setResolutionIndex(index);
                          setHistoryOpen(false);
                          setFilter("included");
                        }}
                      >
                        <ReportIcon name="check" />
                        <span>
                          <strong>
                            {
                              getReportPeriod(
                                itemMonth,
                                record.definition.cadence,
                              ).label
                            }{" "}
                            · {resolutionLabel(record.outcome)}
                          </strong>
                          <small>
                            Résolu le {dateLabel(record.resolvedAt)}
                          </small>
                          <small>{record.note}</small>
                        </span>
                        <b>
                          {formatReportValue(
                            record.definition,
                            record.result.total,
                          )}
                        </b>
                        <ReportIcon name="arrow" />
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </ReportDialog>
      )}
    </>
  );
}

function OperationDialog({
  row,
  report,
  formattedValue,
  canEdit,
  canOverride,
  sourceHref,
  existingOverride,
  correctionLinks,
  onClose,
  onSave,
}: {
  row: EvaluatedOperation;
  report: ReportDefinition;
  formattedValue: string;
  canEdit: boolean;
  canOverride: boolean;
  sourceHref?: string;
  existingOverride?: OperationOverride;
  correctionLinks: Array<{
    issue: EvaluatedOperation["issues"][number];
    href: string;
  }>;
  onClose: () => void;
  onSave: (override?: OperationOverride) => void;
}) {
  const [status, setStatus] = useState(row.status);
  const [note, setNote] = useState(existingOverride?.note ?? "");
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (canEdit && note.trim()) onSave({ status, note: note.trim() });
  };
  return (
    <ReportDialog title="Détail de l’opération" onClose={onClose}>
      <div className="rp-operation-detail-heading">
        <div>
          <strong>{row.guest}</strong>
          <span>
            {row.reservation} · {categoryLabel(row.category)}
          </span>
        </div>
        <b>{formattedValue}</b>
      </div>
      <dl className="rp-operation-facts">
        <div>
          <dt>Logement</dt>
          <dd>{row.propertyLabel ?? row.propertyId}</dd>
        </div>
        <div>
          <dt>
            {row.basis === "nights"
              ? "Première nuit de la période"
              : "Début du séjour"}
          </dt>
          <dd>{dateLabel(row.stayDate)}</dd>
        </div>
        <div>
          <dt>Encaissement</dt>
          <dd>
            {dateLabel(row.paymentDate)}
            {row.paymentDateEstimated
              ? " · Date estimée (arrivée + 1 jour)"
              : ""}
          </dd>
        </div>
        <div>
          <dt>Mode de paiement</dt>
          <dd>{paymentMethodLabel(row.paymentMethod)}</dd>
        </div>
        <div>
          <dt>Canal de réservation</dt>
          <dd>{row.bookingSource ?? row.channel}</dd>
        </div>
        <div>
          <dt>Rapport</dt>
          <dd>{report.name}</dd>
        </div>
        <div>
          <dt>Montant retenu dans ce rapport</dt>
          <dd>
            {formattedValue} · {operationAmountBasisLabel(report, row)}
          </dd>
        </div>
      </dl>
      {row.ota && (
        <dl className="rp-source-details rp-platform-amounts__details">
          <div
            className={
              report.otaAmountBasis !== "net" ? "is-selected" : undefined
            }
          >
            <dt>Brut avant commissions</dt>
            <dd>{formatReportValue({ kind: "custom" }, row.ota.grossCents)}</dd>
          </div>
          <div>
            <dt>Commissions prélevées</dt>
            <dd>{formatReportValue({ kind: "custom" }, -row.ota.feeCents)}</dd>
          </div>
          <div
            className={
              report.otaAmountBasis === "net" ? "is-selected" : undefined
            }
          >
            <dt>Net après commissions</dt>
            <dd>{formatReportValue({ kind: "custom" }, row.ota.netCents)}</dd>
          </div>
        </dl>
      )}
      {sourceHref && (
        <Link className="rp-text-button" to={sourceHref}>
          Voir les règlements dans le listing <ReportIcon name="arrow" />
        </Link>
      )}
      {row.allocationNote && <p className="rp-muted">{row.allocationNote}</p>}
      <div className="rp-operation-explanation">
        <ReportBadge
          tone={
            row.status === "review"
              ? "attention"
              : row.status === "included"
                ? "primary"
                : "neutral"
          }
        >
          {statusLabels[row.status]}
        </ReportBadge>
        <p>{row.reason}</p>
        {canEdit &&
          correctionLinks
            .filter((item) => Boolean(item.href))
            .filter(
              (item, index, items) =>
                items.findIndex((other) => other.href === item.href) === index,
            )
            .map(({ issue, href }) => (
              <Link
                className="rp-button rp-button--secondary"
                key={href}
                to={href}
              >
                {issue.actionLabel}
                <ReportIcon name="arrow" />
              </Link>
            ))}
      </div>
      {canEdit &&
      canOverride &&
      row.issues.every((issue) => issue.kind === "correction") ? (
        <form onSubmit={save} className="rp-correction-form">
          <h3>
            Corriger pour cette période
            <HelpPopover
              label="Corriger pour cette période"
              documentationHref={helpDocumentation(
                "docs/reports.md",
                "historique-et-conservation",
              )}
            >
              Cette correction concerne uniquement cette opération dans ce rapport. Les règles
              générales restent identiques.
            </HelpPopover>
          </h3>
          <label className="rp-field">
            Traitement
            <select
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as OperationStatus)
              }
            >
              <option value="included">Inclure dans ce rapport</option>
              <option value="review">Garder à vérifier</option>
              <option value="excluded">Mettre hors périmètre</option>
            </select>
          </label>
          <label className="rp-field">
            Explication de votre correction
            <textarea
              required
              maxLength={500}
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Précisez pourquoi vous ajustez cette opération…"
            />
          </label>
          <div className="rp-dialog__actions">
            {existingOverride && (
              <button
                type="button"
                className="rp-text-button"
                onClick={() => onSave()}
              >
                Rétablir la règle
              </button>
            )}
            <button
              type="button"
              className="rp-button rp-button--secondary"
              onClick={onClose}
            >
              Fermer
            </button>
            <button
              className="rp-button"
              type="submit"
              disabled={note.trim().length < 3}
            >
              <ReportIcon name="check" />
              Appliquer la correction
            </button>
          </div>
        </form>
      ) : (
        <div className="rp-dialog__actions">
          <button
            type="button"
            className="rp-button rp-button--secondary"
            onClick={onClose}
          >
            Fermer le détail
          </button>
        </div>
      )}
    </ReportDialog>
  );
}
