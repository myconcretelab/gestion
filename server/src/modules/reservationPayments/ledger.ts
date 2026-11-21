import {
  computeTouristTax,
  getContractReceiptStatus,
  getBookingSource,
  applyTouristTaxCollection,
  getReservationPaymentShortcutValue,
  legacyPaymentMethod,
  RESERVATION_MANUAL_PAYMENT_METHODS,
  AUTOMATIC_PAYMENT_PLATFORMS,
  otaRate,
  otaStoredPriceBasis,
  otaCommissionCents,
  calculateOtaPrice,
  otaIncludedTotal,
  allocateOtaPriceRows,
  validOtaPriceSnapshot,
  allocateCents,
  recordedPaymentTouristTaxSchema,
  canEditPaymentTouristTax,
  buildNightTaxBasis,
  type PaymentTouristTaxInput,
  type OtaAmounts,
  type ReservationPaymentEntry,
  type ReservationPaymentTracking,
} from "@contrats/shared";
import prisma, { type TenantTransactionClient } from "../../db/prisma.js";
import { fromJsonString, encodeJsonField } from "../../utils/jsonFields.js";
import { cents } from "../bookingPayments/money.js";
import type { OptionsInput } from "../../services/contractCalculator.js";
import { readReservationPaymentSettings } from "../../services/reservationPaymentSettings.js";
import { readTouristTaxCollectionSettings } from "../../services/touristTaxCollection.js";
import { automaticPlatformReceiptThrough } from "./automaticReceipt.js";
import {
  paymentTaxRevision,
  validatePaymentTaxCollection,
} from "./taxCollection.js";
import { nightTaxSegments } from "./taxBasis.js";

export const ledgerError = (message: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });
type Db = TenantTransactionClient;
const ledgerTransaction = async <T>(work: (db: Db) => Promise<T>) => {
  try {
    return await prisma.$transaction(work);
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (["P2034", "P1008", "P2028", "P2002"].includes(code || "")) {
      throw ledgerError(
        "Les règlements ont été modifiés en parallèle. Actualisez la fiche avant de réessayer.",
      );
    }
    throw error;
  }
};
type Stay = Awaited<ReturnType<typeof loadStays>>[number];
const iso = (value: Date | string | null | undefined) =>
  value ? new Date(value).toISOString() : null;
const sum = (values: number[]) =>
  values.reduce((total, value) => total + value, 0);

async function loadStays(ids: string[], db: Db) {
  const selected = await db.reservation.findMany({
    where: { id: { in: ids } },
    include: { gite: { select: { arrhes_taux_defaut: true } } },
  });
  const groups = [
    ...new Set(
      selected
        .map((row) => row.stay_group_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const siblings = groups.length
    ? await db.reservation.findMany({
        where: { stay_group_id: { in: groups } },
        include: { gite: { select: { arrhes_taux_defaut: true } } },
      })
    : [];
  return [
    ...new Map([...selected, ...siblings].map((row) => [row.id, row])).values(),
  ];
}
const stayKey = (row: { id: string; stay_group_id: string | null }) =>
  row.stay_group_id || row.id;

function recordedTaxFields(details: string | null) {
  if (!details) return {};
  const raw = fromJsonString<unknown>(details, null);
  const checked = recordedPaymentTouristTaxSchema.safeParse(raw);
  return {
    tourist_tax_revision: paymentTaxRevision(raw),
    ...(checked.success
      ? { tourist_tax: checked.data }
      : { tourist_tax_stale: true }),
  };
}

export const loadReservationPaymentTracking = async (
  ids: string[],
  db: Db = prisma,
  now = new Date(),
) => {
  const stays = ids.length ? await loadStays(ids, db) : [];
  if (!stays.length) return new Map<string, ReservationPaymentTracking>();
  const allIds = stays.map((row) => row.id);
  const [contracts, receipts, payments, settings] = await Promise.all([
    db.contrat.findMany({
      where: { reservation_id: { in: allIds } },
      orderBy: [{ date_creation: "desc" }, { id: "desc" }],
    }),
    db.bookingPayment.findMany({
      where: {
        paid_at: { not: null },
        OR: [
          { reservation_id: { in: allIds } },
          {
            booking_request: {
              is: {
                approved_reservation_id: { in: allIds },
                status: "approved",
              },
            },
          },
        ],
      },
      include: { booking_request: true, payment_link: true },
      orderBy: [{ paid_at: "asc" }, { id: "asc" }],
    }),
    db.reservationRecordedPayment.findMany({
      where: { reservation_id: { in: allIds } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    readReservationPaymentSettings(db),
  ]);
  const groups = new Map<string, Stay[]>();
  stays.forEach((row) =>
    groups.set(stayKey(row), [...(groups.get(stayKey(row)) || []), row]),
  );
  const result = new Map<string, ReservationPaymentTracking>();
  const receivedThrough = automaticPlatformReceiptThrough(now);
  for (const rows of groups.values()) {
    rows.sort(
      (a, b) => +a.date_entree - +b.date_entree || a.id.localeCompare(b.id),
    );
    const first = rows[0];
    const rowIds = new Set(rows.map((row) => row.id));
    const contract = contracts.find(
      (row) => row.reservation_id && rowIds.has(row.reservation_id),
    );
    const stripe = receipts.filter((row) =>
      rowIds.has(
        row.reservation_id ||
          row.booking_request?.approved_reservation_id ||
          "",
      ),
    );
    const manual = payments.filter((row) => rowIds.has(row.reservation_id));
    const managed = rows.some((row) => row.payments_managed);
    const accommodation = Math.max(
      0,
      sum(rows.map((row) => Number(row.prix_total))) -
        Number(first.remise_montant || 0),
    );
    const options = fromJsonString<OptionsInput>(first.options, {});
    const source = getBookingSource(first);
    const priceSnapshot = options.ota_price;
    const validPrice = validOtaPriceSnapshot(
      priceSnapshot,
      cents(accommodation),
      options,
      source,
    );
    const tax = options.tourist_tax
      ? computeTouristTax({
          stay: options.tourist_tax,
          nights: sum(rows.map((row) => row.nb_nuits)),
          adults: first.nb_adultes,
          children: first.nb_enfants_2_17,
          accommodation:
            accommodation -
            (validPrice ? otaIncludedTotal(priceSnapshot!.included) / 100 : 0),
          start: first.date_entree.toISOString().slice(0, 10),
        })
      : null;
    const quote = fromJsonString<{ arrhes_theoriques?: number }>(
      stripe.find((row) => row.booking_request)?.booking_request
        ?.pricing_snapshot,
      {},
    );
    const rawTotal =
      (tax?.accommodation_amount ?? accommodation) +
      (tax && validPrice
        ? otaIncludedTotal(priceSnapshot!.included) / 100
        : 0) +
      sum(rows.map((row) => Number(row.frais_optionnels_montant))) +
      (tax?.host_amount || 0);
    const isPlatform =
      (AUTOMATIC_PAYMENT_PLATFORMS as readonly string[]).includes(source) ||
      Boolean(settings.platforms?.some((channel) => channel.name === source));
    // The reservation can change after a contract or card payment was issued.
    // Those documents retain their original amounts; the current balance includes all extras.
    const total = cents(rawTotal);
    const deposit = contract
      ? cents(Number(contract.arrhes_montant))
      : quote.arrhes_theoriques !== undefined
        ? cents(quote.arrhes_theoriques)
        : (stripe[stripe.length - 1]?.payment_link?.deposit_cents ??
          cents(accommodation * Number(first.gite?.arrhes_taux_defaut || 0)));
    const stripeNet = sum(
      stripe.map((row) =>
        Math.max(0, row.paid_amount_cents - row.refunded_amount_cents),
      ),
    );
    const stripeWithoutTax = new Set(
      stripe
        .filter((row) => row.quoted_tourist_tax_cents === 0)
        .map((row) => row.id),
    );
    const entries: ReservationPaymentEntry[] = stripe.map((row) => ({
      id: row.id,
      amount:
        Math.max(0, row.paid_amount_cents - row.refunded_amount_cents) / 100,
      method: "Carte · Stripe",
      purpose: row.purpose,
      paid_on: iso(row.paid_at),
      note: row.status === "requires_review" ? "Paiement à vérifier" : null,
      origin: "stripe",
      voided_at: null,
      refunded_amount: row.refunded_amount_cents / 100,
      ...recordedTaxFields(row.tourist_tax_details),
    }));
    if (managed) {
      entries.push(
        ...manual.map((row): ReservationPaymentEntry => ({
          id: row.id,
          amount: row.amount_cents / 100,
          method: row.method,
          purpose: row.purpose,
          paid_on: iso(row.paid_on),
          note: row.note,
          origin: row.origin === "legacy" ? "legacy" : "manual",
          voided_at: iso(row.voided_at),
          reservation_id: row.reservation_id,
          ...(row.source_invoice_id && {
            source_invoice_id: row.source_invoice_id,
          }),
          ...recordedTaxFields(row.tourist_tax_details),
          ...(row.ota_details
            ? {
                ota: fromJsonString<OtaAmounts>(
                  row.ota_details,
                  {} as OtaAmounts,
                ),
              }
            : {}),
        })),
      );
    } else {
      const legacyMethod =
        legacyPaymentMethod(contract?.mode_paiement_arrhes) ||
        legacyPaymentMethod(first.source_paiement);
      const offlineDeposit =
        contract?.statut_paiement_arrhes === "recu" &&
        contract.mode_paiement_arrhes !== "Stripe"
          ? deposit
          : 0;
      const offlineBalance =
        contract?.statut_paiement_solde === "regle"
          ? Math.max(
              0,
              cents(Number(contract.solde_montant)) -
                Math.max(0, stripeNet - Math.max(0, deposit - offlineDeposit)),
            )
          : 0;
      const offlineTotal = Math.max(
        offlineDeposit + offlineBalance,
        0,
        ...stripe.map((row) =>
          Math.max(
            0,
            (row.payment_link?.offline_received_cents || 0) -
              (fromJsonString<{ platform_automatic_received?: number }>(
                row.payment_link?.terms_json,
                {},
              ).platform_automatic_received ?? 0),
          ),
        ),
      );
      if (offlineDeposit > 0)
        entries.push({
          id: `legacy-deposit-${contract!.id}`,
          amount: offlineDeposit / 100,
          method: legacyMethod,
          purpose: "deposit",
          paid_on: iso(contract!.date_paiement_arrhes),
          note: "Repris du contrat",
          origin: "legacy",
          voided_at: null,
        });
      if (offlineTotal > offlineDeposit)
        entries.push({
          id: `legacy-balance-${first.id}`,
          amount: (offlineTotal - offlineDeposit) / 100,
          method: legacyPaymentMethod(first.source_paiement),
          purpose: "balance",
          paid_on: null,
          note: "Règlement historique — date non renseignée",
          origin: "legacy",
          voided_at: null,
        });
    }
    const platformAccommodation = Math.min(
      total,
      cents(tax?.accommodation_amount ?? accommodation) +
        (tax && validPrice ? otaIncludedTotal(priceSnapshot!.included) : 0),
    );
    const actualPlatformReceived = sum(
      entries
        .filter(
          (entry) =>
            !entry.voided_at &&
            (!entry.ota || entry.ota.category === "accommodation") &&
            (entry.origin === "legacy" ||
              entry.method === "Versement plateforme" ||
              entry.purpose === "deposit"),
        )
        .map((entry) => cents(entry.amount)),
    );
    const localReceived = sum(
      entries
        .filter(
          (entry) =>
            !entry.voided_at &&
            entry.origin !== "legacy" &&
            (entry.method !== "Versement plateforme" ||
              Boolean(entry.ota && entry.ota.category !== "accommodation")) &&
            (entry.purpose !== "deposit" ||
              Boolean(entry.ota && entry.ota.category !== "accommodation")),
        )
        .map((entry) => cents(entry.amount)),
    );
    const localTotal = Math.max(0, total - platformAccommodation);
    const platformExpected = Math.max(
      0,
      platformAccommodation -
        actualPlatformReceived -
        Math.max(0, localReceived - localTotal),
    );
    const automatic =
      settings.platforms?.find((channel) => channel.name === source)
        ?.automatic ?? settings.platform_payments_received_automatically;
    const automaticReceived =
      automatic &&
      first.date_entree.toISOString().slice(0, 10) <= receivedThrough;
    const estimatedPaymentDate = new Date(first.date_entree);
    estimatedPaymentDate.setUTCDate(estimatedPaymentDate.getUTCDate() + 1);
    estimatedPaymentDate.setUTCHours(12, 0, 0, 0);
    if (isPlatform && automaticReceived && platformExpected > 0) {
      const policy = settings.platforms?.find(
        (channel) => channel.name === source,
      );
      const storedPriceBasis = otaStoredPriceBasis(
        source,
        first.origin_system,
        policy?.storedPriceBasis,
      );
      const rateDate =
        policy?.rateDateBasis === "arrival"
          ? first.date_entree.toISOString().slice(0, 10)
          : policy?.rateDateBasis === "payment"
            ? estimatedPaymentDate.toISOString().slice(0, 10)
            : null;
      const rate = rateDate ? otaRate(policy, rateDate) : undefined;
      const useSavedPrice =
        validPrice && platformExpected === priceSnapshot!.grossCents;
      let netEstimate: ReturnType<typeof calculateOtaPrice> | null = null;
      if (!useSavedPrice && rate && storedPriceBasis === "net") {
        try {
          netEstimate = calculateOtaPrice(
            {
              basis: "net",
              amountCents: platformExpected,
              included: {
                menage: 0,
                draps: 0,
                linge_toilette: 0,
                depart_tardif: 0,
                chiens: 0,
              },
            },
            {
              percent: rate.percent,
              rounding: policy?.commissionRounding,
              scope: policy?.commissionScope,
            },
          );
        } catch {
          /* Keep the recorded amount undetailed when rounded inversion is ambiguous. */
        }
      }
      const estimatedGross =
        priceSnapshot && !validPrice
          ? null
          : useSavedPrice
            ? priceSnapshot!.grossCents
            : storedPriceBasis === "gross"
              ? platformExpected
              : (netEstimate?.grossCents ?? null);
      const estimatedFee = useSavedPrice
        ? priceSnapshot!.feeCents
        : estimatedGross !== null && rate
          ? storedPriceBasis === "net"
            ? estimatedGross - platformExpected
            : otaCommissionCents(
                estimatedGross,
                rate.percent,
                policy?.commissionRounding,
              )
          : null;
      entries.push({
        id: `platform-auto-${first.id}`,
        amount: platformExpected / 100,
        method: "Versement plateforme",
        purpose: "full",
        paid_on: null,
        note: `Hébergement et options incluses considérés reçus automatiquement de ${source} à partir de 18 h le jour de l’arrivée (heure de Paris). Date de versement estimée au lendemain de l’arrivée. Les options et la taxe à encaisser sur place restent dues.`,
        origin: "platform",
        voided_at: null,
        ...(estimatedGross !== null && estimatedFee !== null
          ? {
              ota: {
                channel: source,
                category: "accommodation" as const,
                source: useSavedPrice
                  ? (priceSnapshot!.feeSource ?? "manual")
                  : ("rate" as const),
                grossCents: estimatedGross,
                feeCents: estimatedFee,
                netCents: useSavedPrice
                  ? priceSnapshot!.netCents
                  : storedPriceBasis === "net"
                    ? platformExpected
                    : estimatedGross - estimatedFee,
                effectiveRate: useSavedPrice
                  ? priceSnapshot!.feeSource === "rate" &&
                    priceSnapshot!.rateEffectiveFrom &&
                    priceSnapshot!.percent !== undefined
                    ? {
                        effectiveFrom: priceSnapshot!.rateEffectiveFrom,
                        percent: priceSnapshot!.percent,
                      }
                    : undefined
                  : rate,
                ...(useSavedPrice
                  ? {
                      allocations: (() => {
                        const categories = [
                          "accommodation",
                          "cleaning",
                          "linen",
                          "extras",
                        ] as const;
                        const { gross: categoryGross, fees: categoryFees } =
                          allocateOtaPriceRows(
                            priceSnapshot!,
                            rows.map((row) => Number(row.prix_total)),
                          );
                        return rows.flatMap((row, i) =>
                          categories.flatMap((category, j) =>
                            categoryGross[j][i]
                              ? [
                                  {
                                    reservationId: row.id,
                                    category,
                                    grossCents: categoryGross[j][i],
                                    feeCents: categoryFees[j][i],
                                    netCents:
                                      categoryGross[j][i] - categoryFees[j][i],
                                  },
                                ]
                              : [],
                          ),
                        );
                      })(),
                    }
                  : {}),
              },
            }
          : {}),
      });
    }
    for (const entry of entries) {
      if (
        !entry.paid_on &&
        (entry.origin === "platform" ||
          entry.method === "Versement plateforme" ||
          (entry.origin === "legacy" && isPlatform))
      ) {
        entry.paid_on = estimatedPaymentDate.toISOString();
        entry.paid_on_estimated = true;
        entry.method ??= "Versement plateforme";
      }
    }
    entries.sort(
      (a, b) =>
        (a.paid_on || "").localeCompare(b.paid_on || "") ||
        a.id.localeCompare(b.id),
    );
    const received = sum(
      entries
        .filter((row) => !row.voided_at)
        .map((row) => Math.round(row.amount * 100)),
    );
    const taxSourceRevision = paymentTaxRevision({
      stays: rows.map((row) => ({
        id: row.id,
        gite: row.gite_id,
        arrival: iso(row.date_entree),
        departure: iso(row.date_sortie),
        nights: row.nb_nuits,
        adults: row.nb_adultes,
        children: row.nb_enfants_2_17,
        price: Number(row.prix_total),
      })),
      tax: options.tourist_tax,
      accommodation,
      discount: Number(first.remise_montant || 0),
      result: tax,
      ...(rows.length > 1 ? { segments: nightTaxSegments(rows) } : {}),
    });
    for (const entry of entries)
      if (entry.tourist_tax)
        entry.tourist_tax_stale =
          entry.tourist_tax.sourceRevision !== taxSourceRevision ||
          entry.tourist_tax.amountCents > cents(entry.amount);
    const active = entries.filter((entry) => !entry.voided_at);
    const taxAllocated = sum(
      active.map(
        (entry) =>
          entry.tourist_tax?.amountCents ??
          (entry.purpose === "tourist_tax" ||
          entry.ota?.category === "tourist_tax"
            ? (entry.ota?.grossCents ?? cents(entry.amount))
            : 0),
      ),
    );
    const taxExpected = cents(tax?.host_amount ?? 0);
    const taxReason =
      rows.length > 1
        ? buildNightTaxBasis(nightTaxSegments(rows), tax).reason
        : !tax
          ? "Renseignez le barème de taxe dans la réservation."
          : tax.issues.length
            ? tax.issues.join(" ")
            : tax.collector !== "host"
              ? tax.collector === "platform"
                ? "La plateforme collecte la taxe de ce séjour."
                : "La taxe n’est pas collectée par l’hébergeur pour ce séjour."
              : null;
    const tracking: ReservationPaymentTracking = {
      tourist_tax: {
        available: !taxReason,
        reason: taxReason,
        expectedCents: taxExpected,
        allocatedCents: taxAllocated,
        remainingCents: Math.max(0, taxExpected - taxAllocated),
        sourceRevision: taxSourceRevision,
        needsReview:
          taxAllocated > taxExpected ||
          active.some((entry) => entry.tourist_tax_stale),
        hasUnassignedPayments: active.some(
          (entry) =>
            entry.amount > 0 &&
            !entry.tourist_tax &&
            entry.purpose !== "tourist_tax" &&
            entry.origin !== "platform" &&
            !stripeWithoutTax.has(entry.id) &&
            entry.method !== "Versement plateforme",
        ),
      },
      first_payment_default: settings.first_payment_default,
      payment_shortcuts: settings.shortcuts,
      payment_channels: [
        ...new Set([
          ...(AUTOMATIC_PAYMENT_PLATFORMS as readonly string[]),
          ...(settings.platforms?.map((channel) => channel.name) ?? []),
          "Autre",
        ]),
      ],
      managed,
      total: total / 100,
      deposit: deposit / 100,
      received: received / 100,
      remaining: Math.max(0, total - received) / 100,
      overpaid: Math.max(0, received - total) / 100,
      requires_review:
        Boolean(priceSnapshot && !validPrice) ||
        stripe.some(
          (row) =>
            row.status === "requires_review" || row.refunded_amount_cents > 0,
        ),
      entries,
      ...(isPlatform
        ? {
            platform: {
              source,
              automatic,
              accommodation: platformAccommodation / 100,
              expected: automaticReceived ? 0 : platformExpected / 100,
              extras_remaining:
                Math.max(
                  0,
                  localTotal -
                    localReceived -
                    Math.max(0, actualPlatformReceived - platformAccommodation),
                ) / 100,
            },
          }
        : {}),
    };
    rows.forEach((row) => result.set(row.id, tracking));
  }
  return result;
};

export const getReservationPaymentTracking = async (
  id: string,
  db: Db = prisma,
  now = new Date(),
) => {
  const tracking = (await loadReservationPaymentTracking([id], db, now)).get(
    id,
  );
  if (!tracking) throw ledgerError("Réservation introuvable.", 404);
  return tracking;
};

const lockedStay = async (id: string, db: Db) => {
  const rows = await loadStays([id], db);
  if (!rows.length) throw ledgerError("Réservation introuvable.", 404);
  rows.sort(
    (a, b) => +a.date_entree - +b.date_entree || a.id.localeCompare(b.id),
  );
  await db.reservation.update({
    where: { id: rows[0].id },
    data: { updatedAt: new Date() },
  });
  for (const row of rows.slice(1))
    await db.reservation.update({
      where: { id: row.id },
      data: { updatedAt: new Date() },
    });
  const ids = rows.map((row) => row.id);
  const pending = await db.bookingPayment.findFirst({
    where: {
      status: { in: ["creating", "pending"] },
      OR: [
        { reservation_id: { in: ids } },
        { booking_request: { is: { approved_reservation_id: { in: ids } } } },
      ],
    },
  });
  if (pending)
    throw ledgerError(
      "Un paiement par carte est en cours. Terminez ou annulez ce paiement avant de modifier les règlements.",
    );
  return { rows, ids, canonicalId: rows[0].id };
};

const materializeHistory = async (
  stay: Awaited<ReturnType<typeof lockedStay>>,
  tracking: ReservationPaymentTracking,
  db: Db,
) => {
  if (tracking.managed) return;
  for (const entry of tracking.entries.filter(
    (entry) => entry.origin === "legacy",
  )) {
    await db.reservationRecordedPayment.create({
      data: {
        id: entry.id,
        reservation_id: stay.canonicalId,
        amount_cents: Math.round(entry.amount * 100),
        method: entry.method,
        paid_on:
          entry.paid_on && !entry.paid_on_estimated
            ? new Date(entry.paid_on)
            : null,
        purpose: entry.purpose,
        note: entry.note,
        origin: "legacy",
      },
    });
  }
  await db.reservation.updateMany({
    where: { id: { in: stay.ids } },
    data: { payments_managed: true },
  });
};

export async function prepareReservationPaymentImport(id: string, db: Db) {
  const stay = await lockedStay(id, db);
  const tracking = await getReservationPaymentTracking(id, db);
  if (tracking.requires_review)
    throw ledgerError(
      "Un paiement ou remboursement reste à vérifier sur ce séjour.",
    );
  await materializeHistory(stay, tracking, db);
  return tracking;
}

export const syncManagedContractPayments = async (
  reservationId: string,
  db: Db = prisma,
) => {
  const reservation = await db.reservation.findUnique({
    where: { id: reservationId },
    select: { payments_managed: true },
  });
  if (!reservation?.payments_managed) return;
  const tracking = await getReservationPaymentTracking(reservationId, db);
  if (!tracking.managed) return;
  const rows = await loadStays([reservationId], db);
  const contracts = await db.contrat.findMany({
    where: { reservation_id: { in: rows.map((row) => row.id) } },
  });
  for (const contract of contracts) {
    const status = getContractReceiptStatus(
      tracking,
      Number(contract.arrhes_montant),
      Number(contract.arrhes_montant) + Number(contract.solde_montant),
    );
    await db.contrat.update({
      where: { id: contract.id },
      data: {
        ...status,
        date_paiement_arrhes: status.date_paiement_arrhes
          ? new Date(status.date_paiement_arrhes)
          : null,
      },
    });
  }
};

export type NewRecordedPayment = {
  tourist_tax?: PaymentTouristTaxInput;
  id: string;
  amount: number;
  method: string;
  purpose: string;
  paid_on: string;
  note?: string | null;
  shortcut_id?: string;
  channel?: string;
  category?: OtaAmounts["category"];
  fee_amount?: number;
};
type InvoicePaymentTransaction = { db: Db; invoiceId: string };

export const addReservationPayment = async (
  id: string,
  input: NewRecordedPayment,
  userId?: string,
  invoice?: InvoicePaymentTransaction,
) => {
  const work = async (tx: Db) => {
    const stay = await lockedStay(id, tx);
    const existing = await tx.reservationRecordedPayment.findUnique({
      where: { id: input.id },
    });
    if (existing) {
      if (
        !stay.ids.includes(existing.reservation_id) ||
        existing.amount_cents !== cents(input.amount) ||
        existing.method !== input.method ||
        existing.purpose !== input.purpose ||
        iso(existing.paid_on)?.slice(0, 10) !== input.paid_on ||
        (existing.note || null) !== (input.note || null) ||
        JSON.stringify(fromJsonString(existing.tourist_tax_details, null)) !==
          JSON.stringify(
            input.tourist_tax
              ? {
                  version: 1,
                  amountCents: input.tourist_tax.amount_cents,
                  sourceRevision: input.tourist_tax.source_revision,
                }
              : null,
          ) ||
        (existing.ota_details
          ? fromJsonString<OtaAmounts>(existing.ota_details, {} as OtaAmounts)
              .channel
          : undefined) !== input.channel ||
        (input.channel &&
          existing.ota_details &&
          (fromJsonString<OtaAmounts>(existing.ota_details, {} as OtaAmounts)
            .category !== (input.category ?? "extras") ||
            (input.fee_amount !== undefined &&
              fromJsonString<OtaAmounts>(existing.ota_details, {} as OtaAmounts)
                .feeCents !== cents(input.fee_amount))))
      ) {
        throw ledgerError(
          "Cette saisie a déjà été utilisée pour un autre règlement.",
        );
      }
      return getReservationPaymentTracking(id, tx);
    }
    const tracking = await getReservationPaymentTracking(id, tx);
    if (tracking.requires_review)
      throw ledgerError(
        "Vérifiez le paiement en ligne ou son remboursement avant d’ajouter un règlement.",
      );
    if (input.shortcut_id) {
      const shortcut = tracking.payment_shortcuts?.find(
        (item) => item.id === input.shortcut_id,
      );
      if (!shortcut)
        throw ledgerError("Ce raccourci a été supprimé. Actualisez la fiche.");
      const expected = getReservationPaymentShortcutValue(tracking, shortcut);
      if (
        expected.amount <= 0 ||
        cents(input.amount) !== cents(expected.amount) ||
        input.method !== shortcut.method ||
        input.purpose !== expected.purpose
      ) {
        throw ledgerError(
          "Le montant ou le raccourci a changé. Actualisez la fiche avant de réessayer.",
        );
      }
    }
    if (cents(input.amount) > cents(tracking.remaining))
      throw ledgerError(
        "Le règlement dépasse le reste à payer. Actualisez la fiche et vérifiez le montant.",
      );
    const taxCollection = input.tourist_tax
      ? validatePaymentTaxCollection(
          tracking,
          cents(input.amount),
          input.method,
          input.tourist_tax,
        )
      : undefined;
    await materializeHistory(stay, tracking, tx);
    let ota: OtaAmounts | undefined;
    if (input.channel) {
      if (input.method !== "Versement plateforme")
        throw ledgerError(
          "Choisissez le moyen Versement plateforme pour ce canal.",
          400,
        );
      const settings = await readReservationPaymentSettings(tx);
      const channel = settings.platforms?.find(
        (channel) => channel.name === input.channel,
      );
      const bookingDate = tracking.entries.find(
        (entry) =>
          entry.ota?.channel === input.channel && entry.ota?.bookingDate,
      )?.ota?.bookingDate;
      const rateDate =
        channel?.rateDateBasis === "arrival"
          ? stay.rows[0].date_entree.toISOString().slice(0, 10)
          : channel?.rateDateBasis === "booking"
            ? bookingDate
            : input.paid_on;
      const rate = rateDate ? otaRate(channel, rateDate) : undefined;
      const excluded =
        input.category === "tourist_tax" ||
        (channel?.commissionScope === "accommodation" &&
          input.category !== "accommodation");
      if (input.fee_amount === undefined && !rate && !excluded)
        throw ledgerError(
          "Renseignez la commission du règlement (0 si aucune), ou un taux applicable à sa date.",
          400,
        );
      const grossCents = cents(input.amount);
      const feeCents =
        input.fee_amount === undefined
          ? excluded
            ? 0
            : otaCommissionCents(
                grossCents,
                rate?.percent ?? 0,
                channel?.commissionRounding,
              )
          : cents(input.fee_amount);
      if (
        !Number.isSafeInteger(feeCents) ||
        feeCents < 0 ||
        feeCents > grossCents
      )
        throw ledgerError(
          "La commission doit être comprise entre zéro et le montant brut.",
          400,
        );
      ota = {
        channel: input.channel,
        category: input.category ?? "extras",
        grossCents,
        feeCents,
        netCents: grossCents - feeCents,
        source: input.fee_amount === undefined && rate ? "rate" : "manual",
        ...(input.fee_amount === undefined && rate
          ? { effectiveRate: rate }
          : {}),
      };
    }
    if (ota && stay.rows.length > 1) {
      const weights = stay.rows.map((row) =>
        Math.max(
          0,
          Math.round(
            Number(
              ota!.category === "accommodation"
                ? row.prix_total
                : row.frais_optionnels_montant,
            ) * 100,
          ),
        ),
      );
      if (!weights.some(Boolean))
        throw ledgerError(
          "Renseignez la prestation dans les logements du séjour avant de saisir ce règlement.",
          400,
        );
      const gross = allocateCents(ota.grossCents, weights);
      const fees = allocateCents(ota.feeCents, gross);
      ota.allocations = stay.rows
        .map((row, i) => ({
          reservationId: row.id,
          category: ota!.category,
          grossCents: gross[i],
          feeCents: fees[i],
          netCents: gross[i] - fees[i],
        }))
        .filter((row) => row.grossCents > 0);
    }
    await tx.reservationRecordedPayment.create({
      data: {
        id: input.id,
        reservation_id: stay.canonicalId,
        source_invoice_id: invoice?.invoiceId,
        amount_cents: cents(input.amount),
        method: input.method,
        purpose: input.purpose,
        paid_on: new Date(`${input.paid_on}T12:00:00Z`),
        note: input.note || null,
        ota_details: ota ? JSON.stringify(ota) : null,
        tourist_tax_details: taxCollection
          ? JSON.stringify(taxCollection)
          : null,
      },
    });
    if (taxCollection)
      await tx.auditLog.create({
        data: {
          user_id: userId ?? null,
          action: "reservation.payment.tax-collected",
          organization_id: stay.rows[0].organization_id,
          resource_type: "reservation",
          resource_id: stay.canonicalId,
          metadata_json: JSON.stringify({
            payment_id: input.id,
            paid_on: input.paid_on,
            tourist_tax: taxCollection,
          }),
        },
      });
    await syncManagedContractPayments(id, tx);
    return getReservationPaymentTracking(id, tx);
  };
  return invoice ? work(invoice.db) : ledgerTransaction(work);
};

export const updateReservationPaymentTouristTax = async (
  id: string,
  paymentId: string,
  input: {
    tourist_tax: PaymentTouristTaxInput | null;
    expected_revision: string | null;
  },
  userId?: string,
) =>
  ledgerTransaction(async (tx) => {
    const stay = await lockedStay(id, tx);
    const tracking = await getReservationPaymentTracking(id, tx);
    const entry = tracking.entries.find((row) => row.id === paymentId);
    if (!entry || !canEditPaymentTouristTax(entry))
      throw ledgerError(
        "Ce règlement ne peut pas recevoir de part de taxe.",
        400,
      );
    if ((entry.tourist_tax_revision ?? null) !== input.expected_revision)
      throw ledgerError(
        "La part de taxe a changé. Rechargez les règlements avant de la corriger.",
      );
    const taxCollection = input.tourist_tax
      ? validatePaymentTaxCollection(
          tracking,
          cents(entry.amount),
          entry.method,
          input.tourist_tax,
          entry,
        )
      : null;
    const data = {
      tourist_tax_details: taxCollection ? JSON.stringify(taxCollection) : null,
    };
    if (entry.origin === "stripe") {
      await tx.bookingPayment.update({ where: { id: paymentId }, data });
    } else {
      await materializeHistory(stay, tracking, tx);
      await tx.reservationRecordedPayment.update({
        where: { id: paymentId },
        data,
      });
    }
    await tx.auditLog.create({
      data: {
        user_id: userId ?? null,
        action: "reservation.payment.tax-updated",
        organization_id: stay.rows[0].organization_id,
        resource_type: "reservation",
        resource_id: stay.canonicalId,
        metadata_json: JSON.stringify({
          payment_id: paymentId,
          before: entry.tourist_tax ?? null,
          after: taxCollection,
        }),
      },
    });
    return getReservationPaymentTracking(id, tx);
  });

export const voidReservationPayment = async (
  id: string,
  paymentId: string,
  invoice?: InvoicePaymentTransaction,
) => {
  const work = async (tx: Db) => {
    const stay = await lockedStay(id, tx);
    let tracking = await getReservationPaymentTracking(id, tx);
    if (!tracking.managed) {
      const virtual = tracking.entries.find(
        (entry) => entry.id === paymentId && entry.origin === "legacy",
      );
      if (!virtual) throw ledgerError("Règlement introuvable.", 404);
      await materializeHistory(stay, tracking, tx);
      tracking = await getReservationPaymentTracking(id, tx);
      const materialized = tracking.entries.find(
        (entry) => entry.id === virtual.id,
      );
      if (!materialized)
        throw ledgerError("Règlement historique introuvable.", 404);
      paymentId = materialized.id;
    }
    const row = await tx.reservationRecordedPayment.findFirst({
      where: { id: paymentId, reservation_id: { in: stay.ids } },
    });
    if (!row) throw ledgerError("Règlement introuvable.", 404);
    if (row.source_invoice_id && row.source_invoice_id !== invoice?.invoiceId)
      throw ledgerError("Annulez ce règlement depuis la liste des factures.");
    if (!row.voided_at)
      await tx.reservationRecordedPayment.update({
        where: { id: row.id },
        data: { voided_at: new Date() },
      });
    await syncManagedContractPayments(id, tx);
    return getReservationPaymentTracking(id, tx);
  };
  return invoice ? work(invoice.db) : ledgerTransaction(work);
};

export const updateReservationPaymentMethod = async (
  id: string,
  paymentId: string,
  input: {
    method: (typeof RESERVATION_MANUAL_PAYMENT_METHODS)[number];
    expected_method: string | null;
  },
  userId?: string,
) =>
  ledgerTransaction(async (tx) => {
    if (!RESERVATION_MANUAL_PAYMENT_METHODS.includes(input.method))
      throw ledgerError("Moyen de paiement invalide.", 400);
    const stay = await lockedStay(id, tx);
    const tracking = await getReservationPaymentTracking(id, tx);
    const entry = tracking.entries.find((row) => row.id === paymentId);
    if (!entry || entry.voided_at)
      throw ledgerError("Règlement introuvable ou annulé.", 404);
    if (
      entry.origin === "stripe" ||
      entry.origin === "platform" ||
      entry.ota ||
      entry.method === "Versement plateforme"
    )
      throw ledgerError(
        "Le moyen de ce paiement est déterminé par sa plateforme.",
      );
    if (entry.method === input.method) return tracking;
    if (entry.method !== input.expected_method)
      throw ledgerError(
        "Le moyen de paiement a changé. Actualisez les règlements avant de réessayer.",
      );
    if (tracking.requires_review)
      throw ledgerError(
        "Vérifiez le paiement ou son remboursement avant de modifier son moyen de paiement.",
      );
    await materializeHistory(stay, tracking, tx);
    await tx.reservationRecordedPayment.update({
      where: { id: entry.id },
      data: { method: input.method },
    });
    await syncManagedContractPayments(id, tx);
    await tx.auditLog.create({
      data: {
        organization_id: stay.rows[0].organization_id,
        user_id: userId,
        action: "reservation.payment-method.update",
        resource_type: "reservation",
        resource_id: stay.canonicalId,
        metadata_json: JSON.stringify({
          paymentId: entry.id,
          previous_method: entry.method,
          method: input.method,
        }),
      },
    });
    return getReservationPaymentTracking(id, tx);
  });

export const updateReservationPaymentDate = async (
  id: string,
  paymentId: string,
  input: { paid_on: string; expected_paid_on: string | null },
  userId?: string,
) =>
  ledgerTransaction(async (tx) => {
    const paidOn = new Date(`${input.paid_on}T12:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(input.paid_on) ||
      !Number.isFinite(+paidOn) ||
      paidOn.toISOString().slice(0, 10) !== input.paid_on
    )
      throw ledgerError("Date de paiement invalide.", 400);
    const stay = await lockedStay(id, tx);
    const tracking = await getReservationPaymentTracking(id, tx);
    const entry = tracking.entries.find((row) => row.id === paymentId);
    if (!entry || entry.voided_at)
      throw ledgerError("Règlement introuvable ou annulé.", 404);
    if (entry.origin === "stripe")
      throw ledgerError(
        "La date d’un paiement Stripe est transmise par Stripe.",
      );
    if (entry.paid_on === paidOn.toISOString() && !entry.paid_on_estimated)
      return tracking;
    if (entry.paid_on !== input.expected_paid_on)
      throw ledgerError(
        "La date a changé. Actualisez les règlements avant de réessayer.",
      );
    if (tracking.requires_review)
      throw ledgerError(
        "Vérifiez le paiement ou son remboursement avant de modifier sa date.",
      );
    await materializeHistory(stay, tracking, tx);
    const ota = entry.ota
      ? {
          ...entry.ota,
          ...(entry.ota.source === "import"
            ? { dateSource: "manual" as const }
            : {}),
        }
      : undefined;
    if (entry.origin === "platform") {
      // Persist the automatic receipt so the estimated date cannot replace this correction.
      await tx.reservationRecordedPayment.create({
        data: {
          id: entry.id,
          reservation_id: stay.canonicalId,
          amount_cents: cents(entry.amount),
          method: "Versement plateforme",
          purpose: entry.purpose,
          paid_on: paidOn,
          note: "Date du versement plateforme renseignée manuellement.",
          ota_details: ota ? JSON.stringify(ota) : null,
        },
      });
    } else {
      await tx.reservationRecordedPayment.update({
        where: { id: entry.id },
        data: {
          paid_on: paidOn,
          ...(ota ? { ota_details: JSON.stringify(ota) } : {}),
        },
      });
    }
    await syncManagedContractPayments(id, tx);
    await tx.auditLog.create({
      data: {
        organization_id: stay.rows[0].organization_id,
        user_id: userId,
        action: "reservation.payment-date.update",
        resource_type: "reservation",
        resource_id: stay.canonicalId,
        metadata_json: JSON.stringify({
          paymentId: entry.id,
          previous_paid_on: entry.paid_on,
          previous_date_estimated: Boolean(entry.paid_on_estimated),
          paid_on: paidOn.toISOString(),
        }),
      },
    });
    return getReservationPaymentTracking(id, tx);
  });

export const assertLegacyTrackingEditable = async (contract: {
  reservation_id?: string | null;
}) => {
  if (!contract.reservation_id) return;
  const row = await prisma.reservation.findUnique({
    where: { id: contract.reservation_id },
    select: { payments_managed: true },
  });
  if (row?.payments_managed)
    throw ledgerError(
      "Les règlements sont suivis sur la réservation. Ajoutez ou annulez un règlement dans sa fiche pour mettre à jour le contrat.",
    );
};
export { getBookingSource };

export const isManagedReservation = async (
  id?: string | null,
  db: Db = prisma,
) =>
  id
    ? Boolean(
        (
          await db.reservation.findUnique({
            where: { id },
            select: { payments_managed: true },
          })
        )?.payments_managed,
      )
    : false;
export const getContractPaymentContext = (id: string, db: Db = prisma) =>
  db.contrat.findUnique({ where: { id }, include: { gite: true } });
export const setReservationBookingSource = async (
  id: string,
  bookingSource: string,
) =>
  prisma.$transaction(async (tx) => {
    const row = await tx.reservation.findUnique({
      where: { id },
      select: { id: true, stay_group_id: true },
    });
    if (!row) throw ledgerError("Réservation introuvable.", 404);
    const [rows, collection] = await Promise.all([
      tx.reservation.findMany({
        where: row.stay_group_id
          ? { stay_group_id: row.stay_group_id }
          : { id },
      }),
      readTouristTaxCollectionSettings(tx),
    ]);
    for (const stay of rows) {
      const options = fromJsonString<OptionsInput>(stay.options, {});
      if (options.tourist_tax)
        options.tourist_tax = applyTouristTaxCollection(
          options.tourist_tax,
          bookingSource,
          collection,
        );
      await tx.reservation.update({
        where: { id: stay.id },
        data: {
          booking_source: bookingSource,
          options: encodeJsonField(options),
        },
      });
    }
    return { id, booking_source: bookingSource };
  });
export const hasRecordedPayments = async (id: string, db: Db = prisma) =>
  Boolean(
    await db.reservationRecordedPayment.count({
      where: { reservation_id: id },
    }),
  );
export const moveRecordedPayments = (ids: string[], targetId: string, db: Db) =>
  db.reservationRecordedPayment.updateMany({
    where: { reservation_id: { in: ids } },
    data: { reservation_id: targetId },
  });
export const assertReservationPaymentsDeletable = async (id: string) => {
  const rows = await loadStays([id], prisma);
  if (
    await prisma.reservationRecordedPayment.count({
      where: { reservation_id: { in: rows.map((row) => row.id) } },
    })
  ) {
    throw ledgerError(
      "Cette réservation contient un historique de règlements. Conservez-la pour préserver ce suivi.",
    );
  }
};
