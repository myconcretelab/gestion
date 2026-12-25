import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { formatApiErrorMessage } from "../../utils/api";
import HelpPopover from "../shared/HelpPopover";
import helpDocumentation from "../shared/helpDocumentation";
import {
  JournalDate,
  journalDay,
  journals,
  loadJournal,
  type JournalData,
  type JournalFilters,
  type JournalId,
  type Option,
} from "./journalViews";
import "./journals.css";

const documentLinks: Partial<Record<JournalId, string>> = {
  rappels: helpDocumentation("README.md", "ménages"),
};

const tabIds = Object.keys(journals) as JournalId[];
const pageSize = 25;
const emptyData: JournalData = { rows: [] };

type JournalPageProps = {
  access: Record<JournalId, boolean>;
  canOpenCalendar: boolean;
  canOpenReservations: boolean;
};

function navigateTabs(
  event: KeyboardEvent<HTMLButtonElement>,
  index: number,
  count: number,
) {
  const offset = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  let next: number;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = count - 1;
  else if (offset) next = (index + offset + count) % count;
  else return;
  event.preventDefault();
  const tab =
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
      '[role="tab"]',
    )[next];
  tab?.focus();
  tab?.click();
}

export default function JournalsPage({
  access,
  ...linkAccess
}: JournalPageProps) {
  const [params, setParams] = useSearchParams();
  const tabsRef = useRef<HTMLDivElement>(null);
  const visible = tabIds.filter((id) => access[id]);
  const active =
    visible.find((id) => id === params.get("journal")) ?? visible[0];
  useEffect(() => {
    const list = tabsRef.current;
    const selected = list?.querySelector('[aria-selected="true"]');
    if (!list || !selected || list.scrollWidth <= list.clientWidth) return;
    const bounds = list.getBoundingClientRect();
    const tab = selected.getBoundingClientRect();
    if (tab.left < bounds.left || tab.right > bounds.right) {
      list.scrollBy({
        left: tab.left - bounds.left - (bounds.width - tab.width) / 2,
      });
    }
  }, [active]);
  return (
    <div className="journals">
      <header className="journals__header">
        <h1>Journaux</h1>
      </header>
      <div
        ref={tabsRef}
        className="journals__tabs"
        role="tablist"
        aria-label="Journaux"
      >
        {visible.map((id, index) => (
          <button
            key={id}
            className="journals__tab"
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-controls={`journal-${id}`}
            aria-selected={active === id}
            tabIndex={active === id ? 0 : -1}
            onClick={() => {
              if (id !== active) setParams({ journal: id });
            }}
            onKeyDown={(event) => navigateTabs(event, index, visible.length)}
          >
            {journals[id].title}
          </button>
        ))}
      </div>
      {active && <JournalPanel key={active} journal={active} {...linkAccess} />}
    </div>
  );
}

function collectOptions(data: JournalData, fields: string[]) {
  return Object.fromEntries(
    fields.map((field) => {
      const options = new Map<string, Option>();
      for (const row of data.rows) {
        for (const item of row.values[field] ?? [])
          options.set(item.value, item);
      }
      return [
        field,
        data.options?.[field] ??
          [...options.values()].sort((a, b) =>
            a.label.localeCompare(b.label, "fr"),
          ),
      ];
    }),
  );
}

function JournalPanel({
  journal,
  canOpenCalendar,
  canOpenReservations,
}: Omit<JournalPageProps, "access"> & { journal: JournalId }) {
  const [params, setParams] = useSearchParams();
  const definition = journals[journal];
  const fields = Object.keys(definition.filters);
  const filters = Object.fromEntries(
    ["from", "to", "search", ...fields].map((key) => [
      key,
      params.get(key) ?? "",
    ]),
  );
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<{ key: string; cursor: string }>();
  const [response, setResponse] = useState<{
    key: string;
    data?: JournalData;
    error?: string;
  }>();
  const invalidDates = Boolean(
    filters.from && filters.to && filters.from > filters.to,
  );
  const remoteFields =
    journal === "rappels"
      ? ["from", "to", ...fields]
      : journal === "interventions"
        ? ["from", "to"]
        : [];
  const query = new URLSearchParams(
    remoteFields
      .filter((key) => filters[key])
      .map((key) => [key, filters[key]]),
  ).toString();
  const batchKey = `${query}|${revision}`;
  const cursor = page?.key === batchKey ? page.cursor : undefined;
  const requestKey = `${batchKey}|${cursor ?? ""}`;
  const loading = !invalidDates && response?.key !== requestKey;

  useEffect(() => {
    if (invalidDates) return;
    const controller = new AbortController();
    const remoteFilters: JournalFilters = Object.fromEntries(
      new URLSearchParams(query),
    );
    loadJournal[journal]({
      filters: remoteFilters,
      cursor,
      signal: controller.signal,
      canOpenCalendar,
      canOpenReservations,
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        setResponse((previous) => ({
          key: requestKey,
          data:
            cursor && previous?.data
              ? {
                  ...data,
                  rows: [...previous.data.rows, ...data.rows],
                  options: { ...previous.data.options, ...data.options },
                }
              : data,
        }));
      })
      .catch((reason) => {
        if (controller.signal.aborted) return;
        setResponse((previous) => ({
          key: requestKey,
          data: cursor ? previous?.data : undefined,
          error: formatApiErrorMessage(
            reason,
            "Impossible de charger le journal.",
          ),
        }));
      });
    return () => controller.abort();
  }, [
    canOpenCalendar,
    canOpenReservations,
    cursor,
    invalidDates,
    journal,
    query,
    requestKey,
  ]);

  const updateFilter = (key: string, value: string) => {
    setVisibleCount(pageSize);
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  };
  const reset = () => {
    setVisibleCount(pageSize);
    setParams({ journal }, { replace: true });
  };
  const refresh = () => {
    setVisibleCount(pageSize);
    setRevision((value) => value + 1);
  };

  const data = response?.data ?? emptyData;
  const options = collectOptions(data, fields);
  const search = filters.search.trim().toLocaleLowerCase("fr");
  const rows = [...data.rows]
    .filter((row) => {
      if (journal === "rappels") return true;
      const day = journalDay(row.date);
      return (
        (!filters.from || day >= filters.from) &&
        (!filters.to || day <= filters.to) &&
        (!search || row.search?.toLocaleLowerCase("fr").includes(search)) &&
        fields.every(
          (key) =>
            !filters[key] ||
            row.values[key]?.some(({ value }) => value === filters[key]),
        )
      );
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  const showRows =
    !invalidDates && (!loading || Boolean(cursor)) && rows.length > 0;
  const visibleRows =
    journal === "rappels" ? rows : rows.slice(0, visibleCount);

  return (
    <section
      className="card journals__panel"
      id={`journal-${journal}`}
      role="tabpanel"
      aria-labelledby={`tab-${journal}`}
    >
      <header className="journals__panel-header">
        <h2>
          {definition.title}
          <HelpPopover
            label={definition.title}
            documentationHref={documentLinks[journal]}
          >
            {definition.help}
          </HelpPopover>
        </h2>
        <button
          type="button"
          className="secondary"
          onClick={refresh}
          disabled={loading || invalidDates}
        >
          Actualiser
        </button>
      </header>

      <div
        className="journals__filters"
        role="group"
        aria-label="Filtres du journal"
      >
        <label>
          Du
          <input
            type="date"
            value={filters.from}
            max={filters.to || undefined}
            onChange={(event) => updateFilter("from", event.target.value)}
          />
        </label>
        <label>
          Au
          <input
            type="date"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(event) => updateFilter("to", event.target.value)}
          />
        </label>
        {"search" in definition && (
          <label>
            {definition.search}
            <input
              type="search"
              value={filters.search}
              onChange={(event) => updateFilter("search", event.target.value)}
            />
          </label>
        )}
        {Object.entries(definition.filters).map(([field, label]) => (
          <label key={field}>
            {label}
            <select
              value={filters[field]}
              onChange={(event) => updateFilter(field, event.target.value)}
            >
              <option value="">Tous</option>
              {filters[field] &&
                !options[field].some(
                  ({ value }) => value === filters[field],
                ) && <option value={filters[field]}>{filters[field]}</option>}
              {options[field].map(({ value, label }) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ))}
        {Object.values(filters).some(Boolean) && (
          <button type="button" className="secondary" onClick={reset}>
            Réinitialiser
          </button>
        )}
      </div>

      <div className="journals__results" aria-busy={loading}>
        {invalidDates && (
          <p className="journals__feedback" role="alert">
            La date de début doit précéder la date de fin.
          </p>
        )}
        {!invalidDates && loading && (
          <p className="journals__feedback" role="status">
            Chargement du journal…
          </p>
        )}
        {!invalidDates && !loading && response?.error && (
          <p className="journals__feedback" role="alert">
            {response.error}
          </p>
        )}
        {!invalidDates && !loading && !response?.error && rows.length === 0 && (
          <p className="journals__feedback" role="status">
            {Object.values(filters).some(Boolean)
              ? "Aucune entrée pour ces filtres."
              : "Aucune entrée enregistrée dans ce journal."}
          </p>
        )}
        {showRows && (
          <div
            className="journals__table-wrap"
            role="region"
            aria-label={definition.title}
            tabIndex={0}
          >
            <table className="table journals__table">
              <thead>
                <tr>
                  <th scope="col" aria-sort="descending">
                    {definition.date}
                  </th>
                  {definition.columns.map((title) => (
                    <th key={title} scope="col">
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <JournalDate value={row.date} />
                    </td>
                    {row.cells.map((cell, index) => (
                      <td key={definition.columns[index]}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {showRows && (
          <footer className="journals__footer">
            <span>
              {visibleRows.length}{" "}
              {visibleRows.length === 1
                ? "entrée affichée"
                : "entrées affichées"}
            </span>
            {data.nextCursor ? (
              <button
                type="button"
                className="secondary"
                disabled={loading || Boolean(response?.error)}
                onClick={() =>
                  setPage({ key: batchKey, cursor: data.nextCursor! })
                }
              >
                Afficher la suite
              </button>
            ) : visibleCount < rows.length ? (
              <button
                type="button"
                className="secondary"
                onClick={() => setVisibleCount((count) => count + pageSize)}
              >
                Afficher la suite
              </button>
            ) : null}
          </footer>
        )}
      </div>
    </section>
  );
}
