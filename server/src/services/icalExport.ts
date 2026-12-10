import prisma from "../db/prisma.js";
import { shouldExportReservationToIcal } from "../utils/reservationOrigin.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export const getIcalExportWindowStart = () => {
  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);
  return new Date(todayUtc.getTime() - DAY_MS);
};

export const listIcalExportFeeds = async () => {
  const gites = await prisma.gite.findMany({
    orderBy: [{ ordre: "asc" }, { nom: "asc" }],
    select: {
      id: true,
      nom: true,
      prefixe_contrat: true,
      ordre: true,
      ical_export_token: true,
      _count: { select: { reservations: true } },
    },
  });

  const from = getIcalExportWindowStart();
  const reservationRows = await prisma.reservation.findMany({
    where: {
      gite_id: { in: gites.map((gite) => gite.id) },
      date_sortie: { gte: from },
    },
    select: {
      gite_id: true,
      origin_system: true,
      export_to_ical: true,
      commentaire: true,
      source_paiement: true,
      prix_total: true,
      prix_par_nuit: true,
    },
  });

  const exportableCountsByGite = new Map<string, number>();
  for (const reservation of reservationRows) {
    if (!reservation.gite_id || !shouldExportReservationToIcal(reservation))
      continue;
    exportableCountsByGite.set(
      reservation.gite_id,
      (exportableCountsByGite.get(reservation.gite_id) ?? 0) + 1,
    );
  }

  return gites.map((gite) => ({
    id: gite.id,
    nom: gite.nom,
    prefixe_contrat: gite.prefixe_contrat,
    ordre: gite.ordre,
    ical_export_token: gite.ical_export_token ?? null,
    reservations_count: gite._count.reservations,
    exported_reservations_count: exportableCountsByGite.get(gite.id) ?? 0,
  }));
};

const escapeIcalText = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");

const formatUtcTimestamp = (value: Date) => {
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  const hours = String(value.getUTCHours()).padStart(2, "0");
  const minutes = String(value.getUTCMinutes()).padStart(2, "0");
  const seconds = String(value.getUTCSeconds()).padStart(2, "0");
  return `${year}${month}${day}T${hours}${minutes}${seconds}Z`;
};

const formatDateValue = (value: Date) => {
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
};

const foldIcalLine = (line: string) => {
  if (line.length <= 74) return line;

  const chunks: string[] = [];
  for (let index = 0; index < line.length; index += 74) {
    chunks.push(index === 0 ? line.slice(index, index + 74) : ` ${line.slice(index, index + 74)}`);
  }

  return chunks.join("\r\n");
};

const buildReservationUid = (reservation: {
  id: string;
  origin_system?: string | null;
  origin_reference?: string | null;
  date_entree: Date;
  date_sortie: Date;
}) => {
  if (reservation.origin_system && reservation.origin_reference) {
    return `${reservation.origin_system}-${reservation.origin_reference}-${formatDateValue(reservation.date_entree)}-${formatDateValue(reservation.date_sortie)}@contrats`;
  }

  return `${reservation.id}@contrats`;
};

export const buildReservationsIcs = (params: {
  giteName: string;
  reservations: Array<{
    id: string;
    hote_nom: string;
    date_entree: Date;
    date_sortie: Date;
    source_paiement?: string | null;
    commentaire?: string | null;
    createdAt?: Date | null;
    updatedAt?: Date | null;
    origin_system?: string | null;
    origin_reference?: string | null;
    tentative?: boolean;
  }>;
}) => {
  const stamp = formatUtcTimestamp(new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//contrats//reservations//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    foldIcalLine(`X-WR-CALNAME:${escapeIcalText(`Disponibilites ${params.giteName}`)}`),
  ];

  for (const reservation of params.reservations) {
    const updatedAt = reservation.updatedAt ?? reservation.createdAt ?? new Date();
    const summary = reservation.tentative ? "En option"
      : reservation.hote_nom.trim() ? `Reserve - ${reservation.hote_nom.trim()}` : "Reserve";
    const descriptionParts = [
      reservation.source_paiement?.trim() ? `Source: ${reservation.source_paiement.trim()}` : null,
      reservation.commentaire?.trim() ? `Note: ${reservation.commentaire.trim()}` : null,
    ].filter(Boolean) as string[];

    lines.push("BEGIN:VEVENT");
    lines.push(foldIcalLine(`UID:${escapeIcalText(buildReservationUid(reservation))}`));
    lines.push(`DTSTAMP:${formatUtcTimestamp(updatedAt)}`);
    lines.push(`DTSTART;VALUE=DATE:${formatDateValue(reservation.date_entree)}`);
    lines.push(`DTEND;VALUE=DATE:${formatDateValue(reservation.date_sortie)}`);
    lines.push(foldIcalLine(`SUMMARY:${escapeIcalText(summary)}`));
    if (descriptionParts.length > 0) {
      lines.push(foldIcalLine(`DESCRIPTION:${escapeIcalText(descriptionParts.join("\n"))}`));
    }
    lines.push(reservation.tentative ? "STATUS:TENTATIVE" : "STATUS:CONFIRMED");
    lines.push("TRANSP:OPAQUE");
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
};

export const getGiteIcalExport = async (params: { giteId: string; token: string }) => {
  const gite = await prisma.gite.findUnique({
    where: { id: params.giteId },
    select: {
      id: true,
      nom: true,
      prefixe_contrat: true,
      ical_export_token: true,
    },
  });

  if (!gite || !gite.ical_export_token || gite.ical_export_token !== params.token) {
    return null;
  }

  const from = getIcalExportWindowStart();

  const [rows, options] = await Promise.all([prisma.reservation.findMany({
    where: {
      gite_id: gite.id,
      date_sortie: { gte: from },
    },
    select: {
      id: true,
      hote_nom: true,
      date_entree: true,
      date_sortie: true,
      source_paiement: true,
      commentaire: true,
      createdAt: true,
      updatedAt: true,
      origin_system: true,
      origin_reference: true,
      export_to_ical: true,
      prix_total: true,
      prix_par_nuit: true,
    },
    orderBy: [{ date_entree: "asc" }, { updatedAt: "asc" }, { id: "asc" }],
  }), prisma.bookingRequest.findMany({
    where: { gite_id: gite.id, status: "option", hold_expires_at: { gt: new Date() }, date_sortie: { gte: from } },
    select: { id: true, date_entree: true, date_sortie: true, updatedAt: true },
    orderBy: [{ date_entree: "asc" }, { id: "asc" }],
  })]);

  const reservations = rows.filter((reservation) => shouldExportReservationToIcal(reservation));
  const body = buildReservationsIcs({
    giteName: gite.nom,
    reservations: [...reservations, ...options.map((option) => ({
      ...option, hote_nom: "", tentative: true, origin_system: "booked", origin_reference: option.id,
    }))],
  });

  return {
    filename: `${gite.prefixe_contrat || gite.id}-reservations.ics`,
    body,
    reservationCount: reservations.length,
    gite,
  };
};
