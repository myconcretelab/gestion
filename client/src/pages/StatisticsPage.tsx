import HelpPopover from "./shared/HelpPopover";
import { groupStaysByOccupiedGite, isVirtualGite } from "../utils/giteOccupancy";
import { type CSSProperties, useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, isApiError } from "../utils/api";
import { formatEuro } from "../utils/format";
import { getGiteColor } from "../utils/giteColors";
import { DEFAULT_PAYMENT_SOURCE_COLORS } from "../utils/paymentColors";
import {
  computeAverageCA,
  computeAverageNights,
  computeAveragePrice,
  computeAverageReservations,
  computeChequeVirementNightsByGite,
  computeExpenseReport,
  computeOccupation,
  computeGiteStats,
  computeGlobalStats,
  computeUrssafByManager,
  getMonthlyAverageCA,
  getMonthlyCAByGiteForYear,
  getMonthlyCAByYear,
  getOccupationPerYear,
  parseStatisticsPayload,
  type ParsedStatisticsEntry,
  type ParsedStatisticsPayload,
  type StatisticsGite,
  type StatisticsPayload,
} from "./statistics/statisticsUtils";
import GlobalRevenueChart, { type RevenueChartGroup } from "./statistics/components/GlobalRevenueChart";
import RevenueBreakdown from "./statistics/components/RevenueBreakdown";
import ExpenseReport from "./statistics/components/ExpenseReport";
import IntervenantExpenseReport from "./statistics/components/IntervenantExpenseReport";
import OccupationGauge from "./statistics/components/OccupationGauge";
import PaymentPieChart from "./statistics/components/PaymentPieChart";
import StatSwitch from "./statistics/components/StatSwitch";

type PeriodYear = number | "all";
type PeriodMonth = number | "";
type ChartSelection = "Tous" | string | number;
type AverageMode = "current" | "full";
type SourceColorSettings = {
  colors: Record<string, string>;
};
type LegacyRevenueImportReport = {
  year: number;
  gites: Array<{ giteName: string; stays: number; nights: number; revenue: number }>;
  totalStays: number;
  totalNights: number;
  totalRevenue: number;
  skippedRows: number;
  warnings: string[];
  conflicts: string[];
  createCount: number;
  updateCount: number;
  applied: boolean;
};
type LegacyRevenueUpload = {
  filename: string;
  data: string;
};

const MONTHS = [
  { value: "", label: "-- année entière --" },
  { value: 1, label: "Janvier" },
  { value: 2, label: "Février" },
  { value: 3, label: "Mars" },
  { value: 4, label: "Avril" },
  { value: 5, label: "Mai" },
  { value: 6, label: "Juin" },
  { value: 7, label: "Juillet" },
  { value: 8, label: "Août" },
  { value: 9, label: "Septembre" },
  { value: 10, label: "Octobre" },
  { value: 11, label: "Novembre" },
  { value: 12, label: "Décembre" },
] as const;

const renderTrend = (value: number, average: number, isCurrency = false) => {
  if (!Number.isFinite(average) || average <= 0) return null;
  const up = value >= average;
  return (
    <span className={`stats-trend ${up ? "up" : "down"}`}>
      {up ? "▲" : "▼"} {isCurrency ? formatEuro(average) : average.toFixed(1)}
    </span>
  );
};

const getPeriodLabel = (year: PeriodYear, month: PeriodMonth) => {
  if (month) return `Mois ${month}${year === "all" ? "" : `/${year}`}`;
  return year === "all" ? "Toutes les années" : String(year);
};

const getReportPeriodLabel = (year: PeriodYear, month: PeriodMonth) => {
  const label = getPeriodLabel(year, month);
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  const includesCurrentOpenPeriod =
    year === "all" || (year === currentYear && (!month || Number(month) === currentMonth));
  if (!includesCurrentOpenPeriod) return label;
  const dateLabel = now.toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    year: year === "all" ? "numeric" : undefined,
    timeZone: "UTC",
  });
  return `${label} · au ${dateLabel}`;
};

const getChartTitle = (selectedItem: ChartSelection, giteById: Map<string, StatisticsGite>, year: number) => {
  if (selectedItem === "Tous") return `Chiffre d'affaire ${year}`;
  if (typeof selectedItem === "string") return `Chiffre d'affaire ${giteById.get(selectedItem)?.nom ?? "Gîte"} ${year}`;
  return `Chiffre d'affaire ${year}`;
};

const buildChartGroups = (params: {
  entriesByGite: Record<string, ParsedStatisticsEntry[]>;
  gites: StatisticsGite[];
  selectedItem: ChartSelection;
  avgMode: AverageMode;
}): RevenueChartGroup[] => {
  const { entriesByGite, gites, selectedItem, avgMode } = params;
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth();
  const giteById = new Map(gites.map((gite) => [gite.id, gite]));
  const excludeFutureMonthsInCurrentYear = avgMode === "current";

  if (typeof selectedItem === "number") {
    const byGite = getMonthlyCAByGiteForYear(entriesByGite, gites, selectedItem);
    return gites.map((gite) => {
      const stats = byGite[gite.id];
      const avgMonths = getMonthlyAverageCA(
        { [gite.id]: entriesByGite[gite.id] ?? [] },
        {
          excludeFutureMonthsInCurrentYear,
          activityStart: gite.date_debut_activite,
        }
      );
      return {
        key: gite.id,
        title: `Chiffre d'affaire ${gite.nom} ${selectedItem}`,
        total: stats.total,
        totalWithoutOptions: stats.totalWithoutOptions,
        totalOptions: stats.totalOptions,
        months: stats.months.map((month, idx) => ({
          month: month.month,
          ca: month.ca,
          avg: avgMonths[idx]?.ca ?? 0,
          isFuture: selectedItem === currentYear && idx > currentMonth,
        })),
      };
    });
  }

  const filteredEntriesByGite = selectedItem === "Tous" ? entriesByGite : { [selectedItem]: entriesByGite[selectedItem] ?? [] };
  const selectedGite = typeof selectedItem === "string" ? giteById.get(selectedItem) : null;
  const byYear = getMonthlyCAByYear(filteredEntriesByGite);
  const average = getMonthlyAverageCA(filteredEntriesByGite, {
    excludeFutureMonthsInCurrentYear,
    activityStart: selectedGite?.date_debut_activite,
  });
  const years = Object.keys(byYear)
    .map(Number)
    .sort((a, b) => b - a);

  return years.map((year) => ({
    key: String(year),
    title: getChartTitle(selectedItem, giteById, year),
    total: byYear[year]?.total ?? 0,
    totalWithoutOptions: byYear[year]?.totalWithoutOptions ?? 0,
    totalOptions: byYear[year]?.totalOptions ?? 0,
    months:
      byYear[year]?.months.map((month, idx) => ({
        month: month.month,
        ca: month.ca,
        avg: average[idx]?.ca ?? 0,
        isFuture: year === currentYear && idx > currentMonth,
      })) ?? [],
  }));
};


const readFileAsBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const separatorIndex = result.indexOf(",");
      if (separatorIndex < 0) reject(new Error("Le fichier n'a pas pu être lu."));
      else resolve(result.slice(separatorIndex + 1));
    };
    reader.onerror = () => reject(new Error("Le fichier n'a pas pu être lu."));
    reader.readAsDataURL(file);
  });

const StatisticsPage = () => {
  const currentYear = new Date().getUTCFullYear();
  const [dataset, setDataset] = useState<ParsedStatisticsPayload | null>(null);
  const [allYearsDataset, setAllYearsDataset] = useState<ParsedStatisticsPayload | null>(null);
  const [allYearsLoading, setAllYearsLoading] = useState(false);
  const [allYearsError, setAllYearsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState<PeriodYear>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<PeriodMonth>("");
  const [selectedItem, setSelectedItem] = useState<ChartSelection>("Tous");
  const [showUrssaf, setShowUrssaf] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [avgMode, setAvgMode] = useState<AverageMode>("current");
  const [sourceColors, setSourceColors] = useState<Record<string, string>>(DEFAULT_PAYMENT_SOURCE_COLORS);
  const [legacyUpload, setLegacyUpload] = useState<LegacyRevenueUpload | null>(null);
  const [legacyReport, setLegacyReport] = useState<LegacyRevenueImportReport | null>(null);
  const [legacyImportBusy, setLegacyImportBusy] = useState(false);
  const [legacyImportMessage, setLegacyImportMessage] = useState<string | null>(null);
  const [legacyImportError, setLegacyImportError] = useState<string | null>(null);
  const [legacyConflictsApproved, setLegacyConflictsApproved] = useState(false);
  const chartUsesAllYears = typeof selectedItem === "string";

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const statisticsYear = selectedYear === "all" ? "all" : String(selectedYear);
      const [payload, colorSettings] = await Promise.all([
        apiFetch<StatisticsPayload>(`/statistics?year=${statisticsYear}`),
        apiFetch<SourceColorSettings>("/settings/source-colors"),
      ]);
      const parsedPayload = parseStatisticsPayload(payload);
      setDataset(parsedPayload);
      if (selectedYear === "all") {
        setAllYearsDataset(parsedPayload);
        setAllYearsError(null);
      }
      setSourceColors(colorSettings.colors ?? DEFAULT_PAYMENT_SOURCE_COLORS);
    } catch (err) {
      if (isApiError(err)) setError(err.message);
      else setError("Impossible de charger les statistiques.");
    } finally {
      setLoading(false);
    }
  }, [selectedYear]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const loadAllYearsData = useCallback(async () => {
    try {
      setAllYearsLoading(true);
      setAllYearsError(null);
      const payload = await apiFetch<StatisticsPayload>("/statistics?year=all");
      setAllYearsDataset(parseStatisticsPayload(payload));
    } catch (err) {
      setAllYearsError(isApiError(err) ? err.message : "Impossible de charger l'historique du graphique.");
    } finally {
      setAllYearsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!chartUsesAllYears || allYearsDataset || allYearsLoading || allYearsError) return;
    void loadAllYearsData();
  }, [allYearsDataset, allYearsError, allYearsLoading, chartUsesAllYears, loadAllYearsData]);

  const previewLegacyImport = async (file: File) => {
    setLegacyImportError(null);
    setLegacyImportMessage(null);
    setLegacyReport(null);
    setLegacyConflictsApproved(false);
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setLegacyImportError("Choisissez un fichier Excel au format .xlsx.");
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setLegacyImportError("Le fichier doit peser moins de 12 Mo.");
      return;
    }

    try {
      setLegacyImportBusy(true);
      const upload = { filename: file.name, data: await readFileAsBase64(file) };
      const report = await apiFetch<LegacyRevenueImportReport>("/statistics/legacy-revenue-import", {
        method: "POST",
        json: { ...upload, apply: false },
      });
      setLegacyUpload(upload);
      setLegacyReport(report);
    } catch (err) {
      setLegacyUpload(null);
      setLegacyImportError(isApiError(err) ? err.message : "Impossible d'analyser ce fichier.");
    } finally {
      setLegacyImportBusy(false);
    }
  };

  const applyLegacyImport = async () => {
    if (
      !legacyUpload ||
      !legacyReport ||
      (legacyReport.conflicts.length > 0 && !legacyConflictsApproved)
    ) return;
    try {
      setLegacyImportBusy(true);
      setLegacyImportError(null);
      const report = await apiFetch<LegacyRevenueImportReport>("/statistics/legacy-revenue-import", {
        method: "POST",
        json: {
          ...legacyUpload,
          apply: true,
          allowExistingConflicts: legacyConflictsApproved,
        },
      });
      setLegacyReport(null);
      setLegacyUpload(null);
      setLegacyImportMessage(
        `Revenus ${report.year} importés : ${report.createCount} création(s), ${report.updateCount} mise(s) à jour.`
      );
      setAllYearsDataset(null);
      await loadData();
    } catch (err) {
      setLegacyImportError(isApiError(err) ? err.message : "L'import n'a pas pu être appliqué.");
    } finally {
      setLegacyImportBusy(false);
    }
  };

  useEffect(() => {
    if (!dataset) return;
    if (selectedItem === "Tous" || typeof selectedItem === "number") return;
    const exists = dataset.gites.some((gite) => gite.id === selectedItem);
    if (!exists) setSelectedItem("Tous");
  }, [dataset, selectedItem]);

  const gites = useMemo(() => dataset?.gites ?? [], [dataset?.gites]);
  const entriesByGite = useMemo(() => dataset?.entriesByGite ?? {}, [dataset?.entriesByGite]);
  const availableYears = useMemo(
    () => [...new Set([currentYear, ...(dataset?.availableYears ?? [])])].sort((left, right) => right - left),
    [currentYear, dataset?.availableYears]
  );
  const allEntries = useMemo(() => Object.values(entriesByGite).flat(), [entriesByGite]);
  const occupancyEntriesByGite = useMemo(
    () => groupStaysByOccupiedGite(gites, allEntries, (entry) => entry.giteId),
    [gites, allEntries],
  );
  const componentIds = useMemo(() => new Set(gites.flatMap((gite) => gite.component_gite_ids ?? [])), [gites]);

  const globalStats = useMemo(() => computeGlobalStats(entriesByGite, selectedYear, selectedMonth), [entriesByGite, selectedMonth, selectedYear]);
  const reservedYearStats = useMemo(() => {
    if (typeof selectedYear !== "number") return null;
    return getMonthlyCAByYear(entriesByGite)[selectedYear] ?? { total: 0, totalWithoutOptions: 0, totalOptions: 0 };
  }, [entriesByGite, selectedYear]);
  const realizedCALabel = selectedYear === currentYear && !selectedMonth
    ? "CA réalisé à ce jour"
    : "CA réalisé";
  const averageReservations = useMemo(() => computeAverageReservations(allEntries, selectedYear, selectedMonth), [allEntries, selectedMonth, selectedYear]);
  const averageNights = useMemo(() => computeAverageNights(allEntries, selectedYear, selectedMonth), [allEntries, selectedMonth, selectedYear]);
  const averageCA = useMemo(() => computeAverageCA(allEntries, selectedYear, selectedMonth), [allEntries, selectedMonth, selectedYear]);
  const expenseReport = useMemo(
    () =>
      dataset
        ? computeExpenseReport({
            entriesByGite,
            gites,
            expenseSettings: dataset.expenseSettings,
            selectedYear,
            selectedMonth,
            availableYears,
          })
        : null,
    [availableYears, dataset, entriesByGite, gites, selectedMonth, selectedYear]
  );
  const expenseRowsByGite = useMemo(
    () => new Map(expenseReport?.rowsByGite.map((row) => [row.id, row]) ?? []),
    [expenseReport]
  );
  const dynamicExpenseLabel = useMemo(() => {
    const labels = dataset?.expenseSettings.dynamic_expenses
      .filter((rule) => rule.enabled)
      .map((rule) => rule.label) ?? [];
    return labels.join(", ") || "Frais dynamiques";
  }, [dataset?.expenseSettings.dynamic_expenses]);
  const intervenantExpenses = useMemo(
    () =>
      (dataset?.intervenantExpenses ?? []).filter((expense) => {
        if (selectedYear !== "all" && expense.year !== selectedYear) return false;
        return !selectedMonth || expense.month === Number(selectedMonth);
      }),
    [dataset?.intervenantExpenses, selectedMonth, selectedYear],
  );

  const urssafByManager = useMemo(
    () => computeUrssafByManager(entriesByGite, gites, selectedYear, selectedMonth),
    [entriesByGite, gites, selectedMonth, selectedYear]
  );
  const chequeVirementNights = useMemo(
    () => computeChequeVirementNightsByGite(entriesByGite, gites, selectedYear, selectedMonth),
    [entriesByGite, gites, selectedMonth, selectedYear]
  );
  const topOccupationGiteId = useMemo(() => {
    if (!selectedMonth || selectedYear === "all") return null;

    let bestOccupation = -1;
    let leaderId: string | null = null;

    for (const [index, gite] of gites.entries()) {
      if (isVirtualGite(gite)) continue;
      const occupation = computeOccupation(
        occupancyEntriesByGite.get(gite.id) ?? [],
        selectedYear,
        selectedMonth,
        gite.date_debut_activite
      );

      if (occupation > bestOccupation + 1e-6) {
        bestOccupation = occupation;
        leaderId = gite.id;
        continue;
      }

      if (Math.abs(occupation - bestOccupation) <= 1e-6 && leaderId) {
        const currentLeader = gites.find((item) => item.id === leaderId);
        const currentLeaderOrder =
          typeof currentLeader?.ordre === "number" ? currentLeader.ordre : gites.findIndex((item) => item.id === leaderId) + 1;
        const challengerOrder = typeof gite.ordre === "number" ? gite.ordre : index + 1;

        if (challengerOrder < currentLeaderOrder) {
          leaderId = gite.id;
        }
      }
    }

    if (bestOccupation <= 0) {
      return null;
    }

    return leaderId;
  }, [occupancyEntriesByGite, gites, selectedMonth, selectedYear]);

  const chartGroups = useMemo(
    () =>
      buildChartGroups({
        entriesByGite: chartUsesAllYears ? allYearsDataset?.entriesByGite ?? {} : entriesByGite,
        gites,
        selectedItem,
        avgMode,
      }),
    [allYearsDataset?.entriesByGite, avgMode, chartUsesAllYears, entriesByGite, gites, selectedItem]
  );

  const selectedItemValue = typeof selectedItem === "number" ? `year:${selectedItem}` : selectedItem;

  if (loading) {
    return (
      <div className="card">
        <div className="section-title">Statistiques</div>
        <p>Chargement des statistiques...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="card">
        <div className="section-title">Statistiques</div>
        <p style={{ color: "#b91c1c" }}>{error}</p>
        <button type="button" onClick={loadData}>
          Recharger
        </button>
      </div>
    );
  }

  return (
    <div className="stats-page">
      <section className="card stats-header-card">
        <div className="stats-toolbar">
          <div className="stats-filters">
            <label className="field">
              <span>Année</span>
              <select
                value={selectedYear}
                onChange={(event) => {
                  const nextYear = event.target.value === "all" ? "all" : Number(event.target.value);
                  setSelectedYear(nextYear);
                  if (typeof selectedItem === "number" && nextYear !== "all") {
                    setSelectedItem(nextYear);
                  }
                }}
              >
                <option value="all">Toutes les années</option>
                {availableYears.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>Mois</span>
              <select value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value ? Number(event.target.value) : "")}>
                {MONTHS.map((month) => (
                  <option key={month.value || "all"} value={month.value}>
                    {month.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="stats-switches">
            <StatSwitch label="Ancien calcul fiscal" checked={showUrssaf} onChange={setShowUrssaf} />
            <StatSwitch label="Stats" checked={showStats} onChange={setShowStats} />
            <label className={`stats-import-button${legacyImportBusy ? " is-disabled" : ""}`}>
              {legacyImportBusy ? "Analyse…" : "Importer un Excel"}
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={legacyImportBusy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void previewLegacyImport(file);
                }}
              />
            </label>
          </div>
        </div>

        {legacyImportError ? <div className="stats-import-alert stats-import-alert--error">{legacyImportError}</div> : null}
        {legacyImportMessage ? <div className="stats-import-alert stats-import-alert--success">{legacyImportMessage}</div> : null}
        {legacyReport ? (
          <section className="stats-import-preview" aria-label={`Aperçu de l'import ${legacyReport.year}`}>
            <div className="stats-import-preview__header">
              <div>
                <strong>Aperçu des revenus {legacyReport.year}</strong>
                <span>
                  {legacyReport.totalStays} séjours · {legacyReport.totalNights} nuits ·{" "}
                  {formatEuro(legacyReport.totalRevenue)}
                </span>
              </div>
              <span className="stats-import-preview__changes">
                {legacyReport.createCount} créations · {legacyReport.updateCount} mises à jour
              </span>
            </div>
            <div className="stats-import-preview__gites">
              {legacyReport.gites.map((gite) => (
                <article key={gite.giteName}>
                  <strong>{gite.giteName}</strong>
                  <span>
                    {gite.stays} séjours · {gite.nights} nuits
                  </span>
                  <span>{formatEuro(gite.revenue)}</span>
                </article>
              ))}
            </div>
            {legacyReport.warnings.length > 0 ? (
              <details className="stats-import-details">
                <summary>{legacyReport.warnings.length} avertissement(s) dans le fichier</summary>
                <ul>
                  {legacyReport.warnings.map((warning, index) => (
                    <li key={`${index}-${warning}`}>{warning}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            {legacyReport.conflicts.length > 0 ? (
              <div className="stats-import-alert stats-import-alert--error">
                <strong>{legacyReport.conflicts.length} chevauchement(s) avec la base.</strong>
                <ul>
                  {legacyReport.conflicts.map((conflict, index) => (
                    <li key={`${index}-${conflict}`}>{conflict}</li>
                  ))}
                </ul>
                <label className="stats-import-conflict-approval">
                  <input
                    type="checkbox"
                    checked={legacyConflictsApproved}
                    onChange={(event) => setLegacyConflictsApproved(event.target.checked)}
                  />
                  J’ai vérifié ces chevauchements et je souhaite tout de même importer.
                </label>
              </div>
            ) : null}
            <div className="stats-import-preview__actions">
              <button
                type="button"
                className="button-secondary"
                disabled={legacyImportBusy}
                onClick={() => {
                  setLegacyReport(null);
                  setLegacyUpload(null);
                  setLegacyConflictsApproved(false);
                }}
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={
                  legacyImportBusy ||
                  (legacyReport.conflicts.length > 0 && !legacyConflictsApproved)
                }
                onClick={() => void applyLegacyImport()}
              >
                {legacyImportBusy ? "Import en cours…" : `Confirmer l'import ${legacyReport.year}`}
              </button>
            </div>
          </section>
        ) : null}

        {showUrssaf ? (
          <div className="stats-urssaf">
            <p>Ancien calcul selon les dates de séjour et les anciens indicateurs d’options. <a href={`/rapports?periode=${typeof selectedYear === "number" ? selectedYear : currentYear}-${String(selectedMonth || 1).padStart(2, "0")}`}>Ouvrir les rapports sur encaissements →</a></p>
            <div className="stats-urssaf-managers">
              {urssafByManager.map((manager, index) => (
                <div key={manager.managerId} className="stats-urssaf-manager">
                  <span className={`stats-urssaf-owner stats-urssaf-owner--${index % 4}`}>Ancienne base · {manager.manager}</span>
                  <span className="stats-urssaf-value">{formatEuro(manager.amount)}</span>
                </div>
              ))}
              {urssafByManager.length === 0 ? <div>Aucun ancien montant sur la période.</div> : null}
            </div>
            <div className="stats-urssaf-nights">
              {gites.map((gite) => (
                <div key={gite.id} className="stats-urssaf-night-item">
                  <strong>{gite.nom}</strong>
                  <span>{Math.round(chequeVirementNights[gite.id] ?? 0)} nuitées</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className={`stats-global-cards${reservedYearStats !== null ? " stats-global-cards--with-reserved" : ""}`}>
          <article>
            <p>Total réservations</p>
            <strong>{globalStats.totalReservations}</strong>
            {showStats ? renderTrend(globalStats.totalReservations, averageReservations) : null}
          </article>
          <article>
            <p>Total nuits réservées</p>
            <strong>{globalStats.totalNights}</strong>
            {showStats ? renderTrend(globalStats.totalNights, averageNights) : null}
          </article>
          <article>
            <p>{realizedCALabel}</p>
            <strong>{formatEuro(globalStats.totalCA)}</strong>
            <RevenueBreakdown withoutOptions={globalStats.totalWithoutOptions} options={globalStats.totalOptions} />
            {selectedYear !== "all" && !selectedMonth ? (
              <span className="stats-monthly-average">
                Moyenne par mois : {formatEuro(globalStats.totalCA / Math.max(expenseReport?.monthCount ?? 12, 1))}
              </span>
            ) : null}
            {showStats ? renderTrend(globalStats.totalCA, averageCA, true) : null}
          </article>
          {reservedYearStats !== null ? (
            <article className="stats-global-cards__reserved">
              <p>CA réservé sur toute l’année {selectedYear}</p>
              <strong>{formatEuro(reservedYearStats.total)}</strong>
              <RevenueBreakdown withoutOptions={reservedYearStats.totalWithoutOptions} options={reservedYearStats.totalOptions} />
              <span className="stats-monthly-average">Inclut les séjours à venir</span>
            </article>
          ) : null}
        </div>

        <div className="stats-tax-bar stats-tax-bar--header">
          <div className="stats-tax-track-wrap">
            <div className="stats-tax-track">
              <div className="stats-tax-fill" style={{ width: `${globalStats.totalCA > 0 ? 94 : 0}%` }} />
            </div>
            <span className="stats-tax-percent">6% impôt</span>
          </div>
          <div className="stats-tax-values">
            <span>CA net: {formatEuro(globalStats.totalCA * 0.94)}</span>
            <span>Impôt : {formatEuro(globalStats.totalCA * 0.06)}</span>
          </div>
        </div>
      </section>

      {expenseReport ? (
        <ExpenseReport
          report={expenseReport}
          periodLabel={getReportPeriodLabel(selectedYear, selectedMonth)}
          dynamicLabel={dynamicExpenseLabel}
        />
      ) : null}

      <IntervenantExpenseReport
        expenses={intervenantExpenses}
        periodLabel={getReportPeriodLabel(selectedYear, selectedMonth)}
      />

      <section className="stats-gites-grid">
        {gites.map((gite, index) => {
          const giteColor = getGiteColor(gite, index);
          const entries = entriesByGite[gite.id] ?? [];
          const stats = computeGiteStats(entries, selectedYear, selectedMonth);
          const expenseRow = expenseRowsByGite.get(gite.id);
          const virtual = isVirtualGite(gite);
          const occupations = virtual ? [] : getOccupationPerYear(
            occupancyEntriesByGite.get(gite.id) ?? [],
            selectedYear === "all" ? availableYears : [selectedYear],
            selectedMonth,
            gite.date_debut_activite
          );
          if (stats.reservations === 0 && !expenseRow?.expenses && !occupations.some(({ occupation }) => occupation > 0)) {
            return null;
          }
          const avgReservations = computeAverageReservations(
            entries,
            selectedYear,
            selectedMonth,
            gite.date_debut_activite
          );
          const avgNightsByGite = computeAverageNights(
            entries,
            selectedYear,
            selectedMonth,
            gite.date_debut_activite
          );
          const avgCAByGite = computeAverageCA(
            entries,
            selectedYear,
            selectedMonth,
            gite.date_debut_activite
          );
          const avgPriceByGite = computeAveragePrice(
            entries,
            selectedYear,
            selectedMonth,
            gite.date_debut_activite
          );
          return (
            <article
              key={gite.id}
              className="card stats-gite-card gite-accent"
              style={{ "--gite-accent-color": giteColor } as CSSProperties}
            >
              <header>
                <h3>{gite.nom}</h3>
                <span>{getPeriodLabel(selectedYear, selectedMonth)}</span>
              </header>

              <div className="stats-gite-metrics">
                <div>
                  <p>Réservations</p>
                  <strong>{stats.reservations}</strong>
                  {showStats ? renderTrend(stats.reservations, avgReservations) : null}
                </div>
                <div>
                  <p>{virtual || componentIds.has(gite.id) ? "Nuits vendues" : "Nuits"}</p>
                  <strong>{stats.totalNights}</strong>
                  {showStats ? renderTrend(stats.totalNights, avgNightsByGite) : null}
                </div>
                <div>
                  <p>CA brut</p>
                  <strong>{formatEuro(stats.totalCA)}</strong>
                  {selectedYear !== "all" && !selectedMonth ? (
                    <span className="stats-monthly-average stats-monthly-average--compact">
                      {formatEuro(stats.totalCA / Math.max(expenseReport?.monthCount ?? 12, 1))} / mois
                    </span>
                  ) : null}
                  {showStats ? renderTrend(stats.totalCA, avgCAByGite, true) : null}
                </div>
                <div>
                  <p>Frais</p>
                  <strong>{formatEuro(expenseRow?.expenses ?? 0)}</strong>
                </div>
                <div>
                  <p>Résultat après frais</p>
                  <strong className={(expenseRow?.net ?? 0) < 0 ? "stats-value-negative" : "stats-value-positive"}>
                    {formatEuro(expenseRow?.net ?? stats.totalCA)}
                  </strong>
                </div>
                <div>
                  <p>Durée moy.</p>
                  <strong>{stats.meanStay.toFixed(1)} nuits</strong>
                </div>
                <div>
                  <p>Prix moy./nuit</p>
                  <strong>{formatEuro(stats.meanPrice)}</strong>
                  {showStats ? renderTrend(stats.meanPrice, avgPriceByGite, true) : null}
                </div>
              </div>

              <div className="stats-tax-bar compact">
                <div className="stats-tax-track">
                  <div className="stats-tax-fill" style={{ width: `${stats.totalCA > 0 ? 94 : 0}%` }} />
                </div>
                <div className="stats-tax-values">
                  <span>Net: {formatEuro(stats.totalCA * 0.94)}</span>
                  <span>Impôt: {formatEuro(stats.totalCA * 0.06)}</span>
                </div>
              </div>

              <div className="stats-gite-bottom charty">
                <div>
                  <p className="stats-subtitle">Origine des réservations</p>
                  <PaymentPieChart payments={stats.payments} sourceColors={sourceColors} />
                </div>
                {!virtual && (
                  <div>
                    <p className="stats-subtitle">
                      Taux d’occupation
                      {componentIds.has(gite.id) && (
                        <HelpPopover label="Taux d’occupation">
                          Ce taux inclut les nuits occupées via une réservation d’un hébergement virtuel qui comprend cette chambre.
                        </HelpPopover>
                      )}
                    </p>
                    <OccupationGauge
                      occupations={occupations}
                      selectedYear={selectedYear}
                      crownedYear={selectedMonth && selectedYear !== "all" && topOccupationGiteId === gite.id ? selectedYear : null}
                    />
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </section>

      <section className="card stats-chart-card">
        <div className="stats-chart-toolbar">
          <label className="field">
            <span>Gîte ou année</span>
            <select
              value={selectedItemValue}
              onChange={(event) => {
                const next = event.target.value;
                if (next.startsWith("year:")) {
                  const nextYear = Number(next.slice(5));
                  setSelectedItem(nextYear);
                  setSelectedYear(nextYear);
                } else {
                  setSelectedItem(next);
                }
              }}
            >
              <option value="Tous">Tous les gîtes</option>
              {gites.map((gite) => (
                <option key={gite.id} value={gite.id}>
                  {gite.nom}
                </option>
              ))}
              {availableYears.map((year) => (
                <option key={year} value={`year:${year}`}>
                  {year}
                </option>
              ))}
            </select>
          </label>
        </div>

        {allYearsLoading && chartUsesAllYears ? (
          <p>Chargement des années disponibles...</p>
        ) : allYearsError && chartUsesAllYears ? (
          <div className="stats-chart-load-error">
            <p>{allYearsError}</p>
            <button type="button" className="button-secondary" onClick={() => void loadAllYearsData()}>
              Réessayer
            </button>
          </div>
        ) : (
          <GlobalRevenueChart groups={chartGroups} avgMode={avgMode} onAvgModeChange={setAvgMode} />
        )}
      </section>
    </div>
  );
};

export default StatisticsPage;
