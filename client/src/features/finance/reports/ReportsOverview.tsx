import HelpPopover from "../../../pages/shared/HelpPopover";
import helpDocumentation from "../../../pages/shared/helpDocumentation";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { reportWorkItem, reportReviewCount } from "@contrats/shared";
import ReportPageHeader from "./ReportPageHeader";
import ReportsToDo from "./ReportsToDo";
import ReportGroupedList from "./ReportGroupedList";
import { groupReportWorkItems, reportManagerGroup } from "./reportGrouping";
import type { ReportWorkspace } from "./ReportsPage";
import { formatReportValue } from "./reportModel";
import { ReportEmpty, ReportIcon } from "./ReportUi";

export default function ReportsOverview({
  workspace,
}: {
  workspace: ReportWorkspace;
}) {
  const { state, month, setMonth, href, canEdit, saving, loading, refresh } =
    workspace;
  const [params, setParams] = useSearchParams();
  const view = params.get("vue") === "periode" ? "period" : "todo";
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const summaries = state.reports.map((report) =>
    reportWorkItem(state, report, month),
  );
  const filtered = summaries.filter(
    ({ report, result, status }) =>
      (filter !== "favorites" || report.favorite) &&
      (filter !== "attention" ||
        reportReviewCount(result) ||
        status === "Écart à examiner") &&
      `${report.name} ${report.recipient} ${reportManagerGroup(report, state).name}`
        .toLocaleLowerCase("fr")
        .includes(search.toLocaleLowerCase("fr")),
  );
  const sorted = [...filtered].sort(
    (a, b) => Number(b.report.favorite) - Number(a.report.favorite),
  );
  return (
    <>
      <ReportPageHeader
        title="Rapports et déclarations"
        actions={
          <div className="rp-header-actions">
            <Link
              to={href("/reversements")}
              className="rp-button rp-button--secondary"
            >
              Reversements de taxe de séjour
            </Link>
            {canEdit && (
              <Link
                to={href("/import-airbnb")}
                className="rp-button rp-button--secondary"
              >
                <ReportIcon name="download" />
                Importer un relevé Airbnb
              </Link>
            )}
            <button
              type="button"
              className="rp-icon-button"
              aria-label="Actualiser les données"
              title="Forcer le recalcul des rapports"
              disabled={saving || loading}
              onClick={refresh}
            >
              <ReportIcon name="refresh" />
            </button>
            {canEdit && (
              <Link to={href("/nouveau")} className="rp-button">
                <ReportIcon name="plus" />
                Créer un rapport
              </Link>
            )}
          </div>
        }
      />
      {state.operations.some(
        (row) => row.basis === "payment" && !row.paymentDate,
      ) && (
        <p className="rp-notice">
          Des versements sans date restent hors des totaux.{" "}
          <Link to={href("/versements-a-dater")}>
            Consulter les versements à dater
          </Link>
        </p>
      )}
      <div
        className="rp-overview-views"
        role="group"
        aria-label="Vue des rapports"
      >
        {[
          { id: "todo", label: "À traiter" },
          { id: "period", label: "Par période" },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={view === tab.id ? "is-active" : ""}
            aria-pressed={view === tab.id}
            onClick={() =>
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                if (tab.id === "period") next.set("vue", "periode");
                else next.delete("vue");
                return next;
              })
            }
          >
            {tab.label}
          </button>
        ))}
      </div>
      {view === "todo" ? (
        <ReportsToDo workspace={workspace} />
      ) : (
        <>
          <label className="rp-period-compact">
            <ReportIcon name="clock" />
            <span>Période à consulter</span>
            <input
              aria-label="Période de travail"
              type="month"
              value={month}
              min="2000-01"
              max="2099-12"
              onChange={(event) => setMonth(event.target.value)}
            />
          </label>
          <section className="rp-panel" aria-labelledby="rp-reports-heading">
            <div className="rp-panel-heading">
              <div>
                <h2 id="rp-reports-heading">Rapports</h2>
              </div>
              <label className="rp-search">
                <ReportIcon name="search" />
                <span className="rp-sr-only">Rechercher un rapport</span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Rechercher un rapport…"
                />
              </label>
            </div>
            <div className="rp-filter-tabs" aria-label="Filtrer les rapports">
              {[
                { id: "all", label: "Tous les rapports" },
                { id: "favorites", label: "Favoris" },
                { id: "attention", label: "À examiner" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={filter === tab.id ? "is-active" : ""}
                  aria-pressed={filter === tab.id}
                  onClick={() => setFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {sorted.length > 0 && (
              <ReportGroupedList
                groups={groupReportWorkItems(sorted, state)}
                workspace={workspace}
                showFavorites
              />
            )}
            {!sorted.length && (
              <ReportEmpty title="Aucun rapport dans cette sélection">
                Essayez un autre filtre ou recherchez un autre nom.
              </ReportEmpty>
            )}
          </section>
        </>
      )}
      {Boolean(state.archivedReports?.length) && (
        <details className="rp-panel rp-legacy-history">
          <summary>
            Rapports retirés ({state.archivedReports!.length})
            <HelpPopover
              label="Rapports retirés"
              documentationHref={helpDocumentation(
                "docs/reports.md",
                "historique-et-conservation",
              )}
            >
              Leurs copies confirmées et leurs exports restent consultables.
            </HelpPopover>
          </summary>
          <div className="rp-history-list">
            {state.archivedReports!.map((report) => {
              const copies = Object.entries(state.progress).filter(
                ([key, progress]) =>
                  key.startsWith(`${report.id}:`) && progress.snapshot,
              ).length;
              return (
                <div key={report.id}>
                  <span>
                    <strong>{report.name}</strong>
                    <small>
                      {copies} copie{copies > 1 ? "s" : ""} confirmée
                      {copies > 1 ? "s" : ""}
                    </small>
                  </span>
                  <Link className="rp-text-button" to={href(`/${report.id}`)}>
                    Consulter les copies
                  </Link>
                </div>
              );
            })}
          </div>
        </details>
      )}
      {view === "period" && state.legacyDeclarations.length > 0 && (
        <details className="rp-panel rp-legacy-history">
          <summary>
            Déclarations historiques ({state.legacyDeclarations.length})
            <HelpPopover
              label="Déclarations historiques"
              documentationHref={helpDocumentation(
                "docs/reports.md",
                "historique-et-conservation",
              )}
            >
              Montants enregistrés avant les nouveaux rapports. Les opérations et les règles
              utilisées à l’époque ne sont pas disponibles ; ces montants sont conservés tels
              quels.
            </HelpPopover>
          </summary>
          <div className="rp-history-list">
            {state.legacyDeclarations
              .filter((row) => row.period.startsWith(month.slice(0, 4)))
              .map((row) => (
                <div key={`${row.kind}:${row.id}`}>
                  <span>
                    <strong>{row.subject}</strong>
                    <small>
                      {row.period} ·{" "}
                      {row.kind === "social"
                        ? "Cotisations sociales"
                        : "Nuitées"}
                    </small>
                  </span>
                  <b>{formatReportValue(row, row.value)}</b>
                </div>
              ))}
          </div>
        </details>
      )}
    </>
  );
}
