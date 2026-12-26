import { useState, type ReactNode } from "react";
import type { OtaImportPreview } from "@contrats/shared";
import { Link } from "react-router-dom";
import ReservationLink from "../shared/ReservationLink";
import PumpImportReservationCount from "../shared/PumpImportReservationCount";
import { apiFetch } from "../../utils/api";
import { formatEuro } from "../../utils/format";
import { formatWorkMinutes } from "../../utils/intervenantHours";
import {
  formatImportSource,
  formatSmartlifeCodeLabel,
  formatSmartlifeRuleAction,
} from "../../utils/journalLabels";
import type { Intervenant } from "../../utils/types";

export const journals = {
  imports: {
    title: "Imports de réservations",
    date: "Date d’import",
    columns: ["Source", "Bilan", "Résultat"],
    filters: { source: "Source", gite: "Gîte", status: "Résultat" },
    help: "Consultez les 20 dernières opérations iCal et Pump. Le nombre de séjours des anciennes captures Pump s’affiche à la demande.",
  },
  rappels: {
    title: "Rappels de planning",
    date: "Date d’envoi",
    columns: ["Planning", "Destinataire", "Canal", "Programme du", "Résultat"],
    filters: { planning: "Planning", channel: "Canal", status: "Résultat" },
    help: "Chaque ligne correspond à une tentative. « Transmis au prestataire » indique que le canal a accepté le message.",
  },
  interventions: {
    title: "Interventions et heures",
    date: "Date",
    columns: ["Intervenant", "Type", "Gîte", "Durée", "Montant", "État"],
    filters: {
      worker: "Intervenant",
      kind: "Type",
      gite: "Gîte",
      status: "État",
    },
    help: "Retrouvez les heures et interventions au forfait. Sélectionnez une période pour retrouver des écritures plus anciennes.",
  },
  airbnb: {
    title: "Imports de relevés Airbnb",
    date: "Date d’import",
    columns: [
      "Relevé",
      "Lignes",
      "Montant brut",
      "Commission",
      "Montant net",
      "Arrondis",
    ],
    filters: { adjustments: "Écarts d’arrondi" },
    search: "Nom du fichier",
    help: "Consultez les 50 derniers relevés enregistrés et ouvrez un relevé pour voir ses régularisations éventuelles.",
  },
  smartlife: {
    title: "Smart Life",
    date: "Date de l’événement",
    columns: ["Action", "Gîte", "Réservation", "Résultat"],
    filters: {
      gite: "Gîte",
      device: "Appareil",
      action: "Action",
      status: "Résultat",
    },
    help: "Retrouvez les derniers événements mémorisés. La date affichée correspond à l’exécution quand elle est connue, ou à l’heure prévue.",
  },
} as const;

export type JournalId = keyof typeof journals;
export type JournalFilters = Record<string, string>;
export type Option = { value: string; label: string };
export type JournalRow = {
  id: string;
  date: string;
  cells: ReactNode[];
  values: Record<string, Option[]>;
  search?: string;
};
export type JournalData = {
  rows: JournalRow[];
  options?: Record<string, Option[]>;
  nextCursor?: string | null;
};
type LoadOptions = {
  filters: JournalFilters;
  cursor?: string;
  signal: AbortSignal;
  canOpenCalendar: boolean;
  canOpenReservations: boolean;
};

const paris = "Europe/Paris";
const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: paris,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const shortDate = new Intl.DateTimeFormat("fr-FR", {
  timeZone: paris,
  dateStyle: "short",
});
const shortTime = new Intl.DateTimeFormat("fr-FR", {
  timeZone: paris,
  timeStyle: "short",
});
export const journalDay = (date: string) =>
  date.length === 10 ? date : day.format(new Date(date));

export function JournalDate({ value }: { value: string }) {
  const date = new Date(value);
  return (
    <time dateTime={value} className="journals__date">
      {shortDate.format(date)}
      {value.length > 10 && <small>{shortTime.format(date)}</small>}
    </time>
  );
}

const facet = (value: string | null | undefined, label = value) =>
  value && label ? [{ value, label }] : [];

function Status({
  children,
  tone,
}: {
  children: ReactNode;
  tone: "success" | "warning" | "error" | "neutral";
}) {
  return (
    <span className={`journals__status journals__status--${tone}`}>
      {children}
    </span>
  );
}

type ImportItem = {
  reservationId?: string;
  giteName?: string;
  giteId?: string;
  checkIn?: string;
  checkOut?: string;
  source?: string;
};
type ReservationImport = {
  id: string;
  at: string;
  source: string;
  status?: "success" | "error";
  errorMessage?: string | null;
  selectionCount: number | null;
  inserted: number;
  updated: number;
  deleted?: number;
  perGite?: Record<
    string,
    { inserted?: number; updated?: number; skipped?: number }
  >;
  skipped?: Record<string, number>;
  insertedItems?: ImportItem[];
  updatedItems?: ImportItem[];
  deletedItems?: ImportItem[];
};
const importItems = (entry: ReservationImport) => [
  { label: "Ajout", items: entry.insertedItems ?? [] },
  { label: "Modification", items: entry.updatedItems ?? [] },
  { label: "Suppression", items: entry.deletedItems ?? [] },
];

function ImportDetails({
  entry,
  canOpenCalendar,
  canOpenReservations,
}: {
  entry: ReservationImport;
  canOpenCalendar: boolean;
  canOpenReservations: boolean;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const details = importItems(entry);
  const ignored = Object.values(entry.skipped ?? {}).reduce(
    (total, count) => total + count,
    0,
  );
  return (
    <>
      {entry.errorMessage && <span>{entry.errorMessage}</span>}
      {entry.status !== "error" &&
        (entry.source === "pump-refresh" ? (
          <PumpImportReservationCount
            importId={entry.id}
            count={entry.selectionCount}
          />
        ) : (
          <span>
            {entry.inserted} ajouté(s) · {entry.updated} modifié(s) ·{" "}
            {entry.deleted ?? 0} supprimé(s)
          </span>
        ))}
      {ignored > 0 && <small>{ignored} ignoré(s)</small>}
      {details.some(({ items }) => items.length > 0) && (
        <details
          className="journals__details"
          onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
        >
          <summary>Détail des séjours</summary>
          {detailsOpen && (
            <ul>
              {details.flatMap(({ label, items }) =>
                items.map((item, index) => {
                  const name = item.giteName || item.giteId || "Gîte inconnu";
                  const [year, month] = item.checkIn?.split("-") ?? [];
                  const calendar =
                    canOpenCalendar && item.giteId && year && month
                      ? `/calendrier?${new URLSearchParams({ gite: item.giteId, year, month })}`
                      : null;
                  return (
                    <li key={`${label}-${index}`}>
                      <span>
                        {label} · <strong>{name}</strong>
                      </span>
                      <small>
                        {item.checkIn && <JournalDate value={item.checkIn} />}
                        {item.checkOut && (
                          <>
                            {" "}
                            → <JournalDate value={item.checkOut} />
                          </>
                        )}
                        {item.source && ` · ${item.source}`}
                      </small>
                      {canOpenReservations && item.reservationId ? (
                        <ReservationLink
                          reservationId={item.reservationId}
                          className="journals__link"
                        >
                          Voir la réservation
                        </ReservationLink>
                      ) : (
                        calendar && (
                          <Link to={calendar} className="journals__link">
                            Voir dans le calendrier
                          </Link>
                        )
                      )}
                    </li>
                  );
                }),
              )}
            </ul>
          )}
        </details>
      )}
    </>
  );
}

async function loadReservationImports({
  signal,
  canOpenCalendar,
  canOpenReservations,
}: LoadOptions): Promise<JournalData> {
  const { entries } = await apiFetch<{ entries: ReservationImport[] }>(
    "/settings/import-log?limit=20",
    { signal },
  );
  return {
    rows: entries.map((entry) => {
      const status = entry.status === "error" ? "error" : "success";
      const label = status === "error" ? "Échec" : "Terminé";
      const gites = new Set(Object.keys(entry.perGite ?? {}));
      for (const { items } of importItems(entry)) {
        for (const { giteId, giteName } of items) {
          const name = giteName || giteId;
          if (name) gites.add(name);
        }
      }
      return {
        id: entry.id,
        date: entry.at,
        cells: [
          <strong>{formatImportSource(entry.source)}</strong>,
          <ImportDetails
            entry={entry}
            canOpenCalendar={canOpenCalendar}
            canOpenReservations={canOpenReservations}
          />,
          <Status tone={status}>{label}</Status>,
        ],
        values: {
          source: facet(entry.source, formatImportSource(entry.source)),
          gite: Array.from(gites, (name) => ({ value: name, label: name })),
          status: facet(status, label),
        },
      };
    }),
  };
}

const reminderStatus = {
  sent: "Transmis au prestataire",
  failed: "Échec",
  uncertain: "Résultat à vérifier",
} as const;
const reminderChannels = {
  sms: "SMS",
  telegram: "Telegram",
  unknown: "Canal non renseigné",
} as const;
type ReminderAttempt = {
  id: string;
  recipient_name: string | null;
  channel: "sms" | "telegram" | null;
  target_date: string;
  attempt_number: number;
  attempted_at: string;
  status: keyof typeof reminderStatus;
  error: string | null;
  period: { id: string; label: string; organized: boolean };
};

async function loadReminders({
  filters,
  cursor,
  signal,
}: LoadOptions): Promise<JournalData> {
  const query = filterQuery(filters, [
    "from",
    "to",
    "planning",
    "status",
    "channel",
  ]);
  if (cursor) query.set("cursor", cursor);
  const page = await apiFetch<{
    attempts: ReminderAttempt[];
    plannings?: Pick<ReminderAttempt["period"], "id" | "label">[];
    next_cursor: string | null;
  }>(`/planning-relay-periods/reminder-history?${query}`, { signal });
  return {
    nextCursor: page.next_cursor,
    options: {
      ...(page.plannings && {
        planning: page.plannings.map(({ id, label }) => ({ value: id, label })),
      }),
      channel: Object.entries(reminderChannels).map(([value, label]) => ({
        value,
        label,
      })),
      status: Object.entries(reminderStatus).map(([value, label]) => ({
        value,
        label,
      })),
    },
    rows: page.attempts.map((attempt) => ({
      id: attempt.id,
      date: attempt.attempted_at,
      cells: [
        <Link
          className="journals__link"
          to={
            attempt.period.organized
              ? `/taches?view=plannings#planning-${attempt.period.id}`
              : `/menages/partages?planning=${encodeURIComponent(attempt.period.id)}`
          }
        >
          {attempt.period.label}
        </Link>,
        <>
          {attempt.recipient_name ?? "—"}
          <small>Tentative {attempt.attempt_number}</small>
        </>,
        reminderChannels[attempt.channel ?? "unknown"],
        <JournalDate value={attempt.target_date} />,
        <>
          <Status
            tone={
              attempt.status === "sent"
                ? "success"
                : attempt.status === "failed"
                  ? "error"
                  : "warning"
            }
          >
            {reminderStatus[attempt.status]}
          </Status>
          {attempt.error && <small>{attempt.error}</small>}
        </>,
      ],
      values: {},
    })),
  };
}

const interventionKind = {
  cleaning_check: "Contrôle ménage",
  full_cleaning: "Ménage complet",
  task: "Tâche au forfait",
  hours: "Heures saisies",
} as const;
type HourEntry = {
  id: string;
  intervenant_id: string | null;
  intervenant_nom: string;
  worked_on: string;
  minutes: number;
  paid_at: string | null;
  hourly_rate_snapshot: number | null;
};
type InterventionEntry = {
  id: string;
  user_id: string | null;
  user_name: string;
  kind: Exclude<keyof typeof interventionKind, "hours">;
  occurred_on: string;
  gite_id: string | null;
  gite_name: string | null;
  reservation_id: string | null;
  amount: number;
  paid_at: string | null;
};

function paymentStatus(paidAt: string | null) {
  return paidAt
    ? { value: "paid", label: "Payé", tone: "success" as const }
    : { value: "unpaid", label: "À payer", tone: "warning" as const };
}

async function loadInterventions({
  filters,
  signal,
  canOpenReservations,
}: LoadOptions): Promise<JournalData> {
  const dates = filterQuery(filters, ["from", "to"]);
  const [hours, work, profiles] = await Promise.all([
    apiFetch<{ entries: HourEntry[] }>(`/intervenants/hours/history?${dates}`, {
      signal,
    }),
    apiFetch<{ entries: InterventionEntry[] }>(`/interventions?${dates}`, {
      signal,
    }),
    apiFetch<Intervenant[]>("/intervenants", { signal }),
  ]);
  const workers = new Map(profiles.map((profile) => [profile.id, profile]));
  const hourRows: JournalRow[] = hours.entries.map((entry) => {
    const profile = entry.intervenant_id
      ? workers.get(entry.intervenant_id)
      : undefined;
    const rate = entry.hourly_rate_snapshot ?? profile?.hourly_rate;
    const status = paymentStatus(entry.paid_at);
    return {
      id: `heure-${entry.id}`,
      date: entry.worked_on,
      cells: [
        <Link
          className="journals__link"
          to={`/interventions?jour=${entry.worked_on}#heure-${entry.id}`}
        >
          {entry.intervenant_nom}
        </Link>,
        interventionKind.hours,
        "—",
        formatWorkMinutes(entry.minutes),
        rate == null ? "—" : formatEuro((entry.minutes / 60) * Number(rate)),
        <Status tone={status.tone}>{status.label}</Status>,
      ],
      values: {
        worker: facet(
          profile?.user_id || entry.intervenant_id || entry.intervenant_nom,
          profile?.nom || entry.intervenant_nom,
        ),
        kind: facet("hours", interventionKind.hours),
        status: facet(status.value, status.label),
      },
    };
  });
  const interventionRows: JournalRow[] = work.entries.map((entry) => {
    const status = paymentStatus(entry.paid_at);
    return {
      id: `intervention-${entry.id}`,
      date: entry.occurred_on,
      cells: [
        <Link
          className="journals__link"
          to={`/interventions?jour=${entry.occurred_on}#intervention-${entry.id}`}
        >
          {entry.user_name}
        </Link>,
        interventionKind[entry.kind],
        canOpenReservations && entry.reservation_id ? (
          <ReservationLink
            className="journals__link"
            reservationId={entry.reservation_id}
          >
            {entry.gite_name || "Voir le séjour"}
          </ReservationLink>
        ) : (
          entry.gite_name || "—"
        ),
        "—",
        formatEuro(entry.amount),
        <Status tone={status.tone}>{status.label}</Status>,
      ],
      values: {
        worker: facet(entry.user_id || entry.user_name, entry.user_name),
        gite: facet(
          entry.gite_id || entry.gite_name,
          entry.gite_name || entry.gite_id,
        ),
        kind: facet(entry.kind, interventionKind[entry.kind]),
        status: facet(status.value, status.label),
      },
    };
  });
  return { rows: [...hourRows, ...interventionRows] };
}

type AirbnbImport = {
  id: string;
  createdAt: string;
  fileName: string;
  rows: number;
  totals: OtaImportPreview["totals"];
  regularized?: number;
};
async function loadAirbnb({ signal }: LoadOptions): Promise<JournalData> {
  const entries = await apiFetch<AirbnbImport[]>("/reports/ota/imports", {
    signal,
  });
  return {
    rows: entries.map((entry) => ({
      id: entry.id,
      date: entry.createdAt,
      search: entry.fileName,
      cells: [
        <Link
          to={`/rapports/import-airbnb#releve-${entry.id}`}
          className="journals__link"
        >
          {entry.fileName}
        </Link>,
        entry.rows,
        entry.totals ? formatEuro(entry.totals.grossCents / 100) : "—",
        entry.totals ? formatEuro(entry.totals.feeCents / 100) : "—",
        entry.totals ? (
          <strong>{formatEuro(entry.totals.netCents / 100)}</strong>
        ) : (
          "—"
        ),
        entry.regularized ?? 0,
      ],
      values: {
        adjustments: entry.regularized
          ? facet("with", "Avec régularisation")
          : facet("without", "Sans régularisation"),
      },
    })),
  };
}

const smartlifeStatus = {
  executed: "Exécutée",
  skipped: "Ignorée",
  error: "Erreur",
} as const;
type SmartlifeEvent = {
  key: string;
  gite_id: string | null;
  gite_nom: string;
  device_id?: string;
  device_name: string;
  rule_label: string;
  reservation_id: string;
  reservation_label: string;
  action: "device-on" | "device-off";
  command_code: string;
  scheduled_at: string;
  executed_at: string | null;
  previous_executed_at: string | null;
  status: keyof typeof smartlifeStatus;
  message: string | null;
};

async function loadSmartlife({
  signal,
  canOpenReservations,
}: LoadOptions): Promise<JournalData> {
  const { last_result } = await apiFetch<{
    last_result: { items: SmartlifeEvent[] } | null;
  }>("/settings/smartlife", { signal });
  return {
    rows: (last_result?.items ?? []).map((item) => {
      const device = item.device_name?.trim() || item.rule_label;
      const action = formatSmartlifeRuleAction(item.action);
      const date =
        item.executed_at ?? item.previous_executed_at ?? item.scheduled_at;
      return {
        id: item.key,
        date,
        cells: [
          <>
            {action} <strong>{device}</strong>
            {item.command_code && (
              <small>{formatSmartlifeCodeLabel(item.command_code)}</small>
            )}
            {date !== item.scheduled_at && (
              <small>
                Prévu le <JournalDate value={item.scheduled_at} />
              </small>
            )}
          </>,
          item.gite_nom || "—",
          canOpenReservations && item.reservation_id ? (
            <ReservationLink
              className="journals__link"
              reservationId={item.reservation_id}
            >
              {item.reservation_label || "Voir le séjour"}
            </ReservationLink>
          ) : (
            item.reservation_label || "—"
          ),
          <>
            <Status
              tone={
                item.status === "executed"
                  ? "success"
                  : item.status === "error"
                    ? "error"
                    : "neutral"
              }
            >
              {smartlifeStatus[item.status]}
            </Status>
            {item.message && <small>{item.message}</small>}
          </>,
        ],
        values: {
          gite: facet(item.gite_id || item.gite_nom, item.gite_nom),
          device: facet(item.device_id || device, device),
          action: facet(item.action, action),
          status: facet(item.status, smartlifeStatus[item.status]),
        },
      };
    }),
  };
}

function filterQuery(filters: JournalFilters, keys: string[]) {
  const params = new URLSearchParams();
  for (const key of keys) {
    if (filters[key]) params.set(key, filters[key]);
  }
  return params;
}

export const loadJournal = {
  imports: loadReservationImports,
  rappels: loadReminders,
  interventions: loadInterventions,
  airbnb: loadAirbnb,
  smartlife: loadSmartlife,
};
