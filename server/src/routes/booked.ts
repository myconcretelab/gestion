import { prepareGuestContract, sendGuestContract } from "./contracts.js";
import { blockingGiteWhere } from "../services/giteAvailabilityLinks.js";
import { bookingStripePlatformConfig, bookingPaymentsEnabled, getBookingStripe } from "../modules/bookingPayments/provider.js";
import { createBookingCheckout, prepareBookingPayment } from "../modules/bookingPayments/service.js";
import { lockBookingGite, assertTransactionAvailability } from "../modules/bookingPayments/locking.js";
import { localizeGite, resolveGiteLanguage } from "../services/giteTranslations.js";
import { Router, type Request, type Response, type NextFunction } from "express";
import { BOOKING_ARRHES_REFUND_DAYS, BOOKING_TERMS_VERSION, bookingTermsUrl, confirmGuestTermsBooking, guestBookingUrl, newGuestBookingCode } from "../modules/bookingPayments/guestBooking.js";
import { cents } from "../modules/bookingPayments/money.js";
import { z } from "zod";
import prisma from "../db/prisma.js";
import { optionsSchema } from "./shared/rentalDocument.js";
import {
  BOOKING_BLOCKING_STATUSES,
  assertBookedAvailability,
  computeBookedQuote,
  encodeBookingRequestOptions,
  encodeBookingRequestPricingSnapshot,
  expireStaleBookingRequests,
  formatBookedDateInput,
  getBookingRequestHoldExpiresAt,
  getBookingOptionDeadline,
  hydrateBookingRequest,
  hydrateSeasonRate,
  loadBookedConflicts,
  loadSeasonRatesForGite,
  parseBookedDateInput,
  type BookedValidationError,
} from "../services/booked.js";
import { getBookedCalendarPeriodsForRange } from "../services/bookedCalendarPeriods.js";
import { sendBookingRequestCreatedEmails } from "../services/bookingRequestEmail.js";
import { normalizeBookedGiteContentSections } from "../services/bookedGiteContent.js";
import { notifyBookingRequestCreated } from "../services/ownerNotificationEvents.js";
import { fromJsonString } from "../utils/jsonFields.js";
import { toNumber } from "../utils/money.js";

const router = Router();
const mapBookedPhotoUrl = (photo: { id: string; url: string }) =>
  photo.url.startsWith("/api/") ? `/api/public/gites/photos/${photo.id}` : photo.url;

const emptyStringToNull = (value: unknown) => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};

const quoteSchema = z.object({
  date_entree: z.string().trim().min(1),
  date_sortie: z.string().trim().min(1),
  nb_adultes: z.coerce.number().int().min(1),
  nb_enfants_2_17: z.coerce.number().int().min(0).default(0),
  options: optionsSchema.omit({ tourist_tax: true }).prefault({}),
});

const bookingRequestCreateSchema = quoteSchema.extend({
  payment_choice: z.enum(["manual", "deposit", "full"]).default("manual"),
  accepted_terms_version: z.string().optional(),
  gite_id: z.string().trim().min(1),
  hote_nom: z.string().trim().min(1),
  telephone: z.preprocess(emptyStringToNull, z.string().trim().nullable()).optional(),
  email: z.preprocess(emptyStringToNull, z.string().trim().email().nullable()).optional(),
  message_client: z.preprocess(emptyStringToNull, z.string().trim().nullable()).optional(),
});

const mapBookedError = (error: unknown) => {
  if (error instanceof Error && "statusCode" in error && "code" in error) {
    const bookedError = error as BookedValidationError & { details?: Record<string, unknown> };
    return {
      status: bookedError.statusCode,
      body: {
        error: bookedError.message,
        code: bookedError.code,
        details: bookedError.details,
      },
    };
  }

  return null;
};

const loadPublicGite = async (giteId: string) =>
  prisma.gite.findUnique({
    where: { id: giteId },
    select: {
      id: true,
      nom: true,
      capacite_max: true,
      nb_adultes_max: true,
      nb_enfants_max: true,
      email: true,
      arrhes_taux_defaut: true,
      booking_contract_required: true,
      booking_terms_enabled: true,
      booking_deposit_required: true,
      prix_nuit_liste: true,
      prix_nuit_basse_saison: true,
      prix_nuit_haute_saison: true,
      min_nuits_toute_annee: true,
      min_nuits_vacances_scolaires: true,
      min_nuits_juillet_aout: true,
      taxe_sejour_par_personne_par_nuit: true,
      taxe_sejour_config: true,
      options_draps_par_lit: true,
      options_linge_toilette_par_personne: true,
      options_menage_forfait: true,
      options_depart_tardif_forfait: true,
      options_chiens_forfait: true,
      regle_animaux_acceptes: true,
      regle_bois_premiere_flambee: true,
      regle_tiers_personnes_info: true,
    },
  });

const formatEuro = (value: unknown, suffix = "") => {
  const amount = toNumber(value as any);
  const formatted = new Intl.NumberFormat("fr-FR", {
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    minimumFractionDigits: 0,
  }).format(amount);

  return `${formatted} €${suffix}`;
};

const formatTime = (value: string | null | undefined) => {
  const trimmed = String(value ?? "").trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return trimmed;

  return `${Number(match[1])}h${match[2]}`;
};

const formatAddress = (gite: { adresse_ligne1: string; adresse_ligne2?: string | null }) =>
  [gite.adresse_ligne1, gite.adresse_ligne2].map((part) => part?.trim()).filter(Boolean).join(", ");

const parseNightlySuggestionList = (raw: unknown) => {
  const parsed = fromJsonString<unknown>(raw, []);
  return Array.isArray(parsed)
    ? parsed.map((value) => toNumber(value as any)).filter((value) => Number.isFinite(value) && value >= 0)
    : [];
};

router.get("/gites", async (_req, res, next) => {
  try {
    const gites = await prisma.gite.findMany({
      orderBy: [{ ordre: "asc" }, { nom: "asc" }],
      select: {
        id: true,
        nom: true,
        prefixe_contrat: true,
        capacite_max: true,
      },
    });

    res.json({
      gites: gites.map((gite) => ({
        id: gite.id,
        nom: gite.nom,
        prefixe_contrat: gite.prefixe_contrat,
        capacite_max: gite.capacite_max,
      })),
    });
  } catch (error) {
    next(error);
  }
});

router.get("/gites/:id/config", async (req, res, next) => {
  try {
    const gite = await loadPublicGite(req.params.id);
    if (!gite) {
      return res.status(404).json({ error: "Gîte introuvable." });
    }

    res.json({
      id: gite.id,
      nom: gite.nom,
      capacite_max: gite.capacite_max,
      nb_adultes_max: gite.nb_adultes_max,
      nb_enfants_max: gite.nb_enfants_max,
      prix_nuit_basse_saison: Number(gite.prix_nuit_basse_saison) || 0,
      prix_nuit_haute_saison: Number(gite.prix_nuit_haute_saison) || 0,
      prix_nuit_liste: parseNightlySuggestionList(gite.prix_nuit_liste),
      min_nuits_toute_annee: gite.min_nuits_toute_annee,
      min_nuits_vacances_scolaires: gite.min_nuits_vacances_scolaires,
      min_nuits_juillet_aout: gite.min_nuits_juillet_aout,
      rules: {
        regle_animaux_acceptes: gite.regle_animaux_acceptes,
        regle_bois_premiere_flambee: gite.regle_bois_premiere_flambee,
        regle_tiers_personnes_info: gite.regle_tiers_personnes_info,
      },
      options: {
        draps: { enabled: true, prix_unitaire: Number(gite.options_draps_par_lit) || 0 },
        linge_toilette: { enabled: true, prix_unitaire: Number(gite.options_linge_toilette_par_personne) || 0 },
        menage: { enabled: true, prix_forfait: Number(gite.options_menage_forfait) || 0 },
        depart_tardif: { enabled: true, prix_forfait: Number(gite.options_depart_tardif_forfait) || 0 },
        chiens: {
          enabled: Boolean(gite.regle_animaux_acceptes),
          prix_unitaire: Number(gite.options_chiens_forfait) || 0,
        },
      },
      taxe_sejour_par_personne_par_nuit: Number(gite.taxe_sejour_par_personne_par_nuit) || 0,
      arrhes_taux_defaut: Number(gite.arrhes_taux_defaut) || 0,
      booking_contract_required: gite.booking_contract_required,
      booking_deposit_required: gite.booking_deposit_required,
      booking_terms: gite.booking_terms_enabled && !gite.booking_contract_required
        ? { version: BOOKING_TERMS_VERSION, url: bookingTermsUrl(), refund_days: BOOKING_ARRHES_REFUND_DAYS }
        : null,
      payments: { online: await bookingPaymentsEnabled(), mode: bookingStripePlatformConfig()?.mode ?? null },
    });
  } catch (error) {
    next(error);
  }
});

router.get("/gites/:id/content", async (req, res, next) => {
  try {
    const source = await prisma.gite.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        nom: true,
        prefixe_contrat: true,
        adresse_ligne1: true,
        adresse_ligne2: true,
        public_translations: true,
        public_seo_title: true,
        public_seo_description: true,
        public_title: true,
        public_summary: true,
        public_description: true,
        public_technical_description: true,
        public_structured_content: true,
        public_equipment: true,
        public_rooms: true,
        public_web_info: true,
        options_draps_par_lit: true,
        options_linge_toilette_par_personne: true,
        options_menage_forfait: true,
        options_depart_tardif_forfait: true,
        options_chiens_forfait: true,
        heure_arrivee_defaut: true,
        heure_depart_defaut: true,
        prix_nuit_basse_saison: true,
        prix_nuit_haute_saison: true,
        min_nuits_toute_annee: true,
        min_nuits_vacances_scolaires: true,
        min_nuits_juillet_aout: true,
        photos: {
          where: { is_public: true },
          orderBy: [{ ordre: "asc" }, { createdAt: "asc" }],
          select: {
            id: true,
            url: true,
            title: true,
            alt: true,
            credit: true,
            is_primary: true,
            ordre: true,
            updatedAt: true,
          },
        },
      },
    });
    if (!source) {
      return res.status(404).json({ error: "Gîte introuvable." });
    }

    const language = resolveGiteLanguage(req.query?.lang);
    const gite = localizeGite(source, language);
    const units = { fr: [" / lit", " / personne", " / nuit"], en: [" / bed", " / person", " / night"], es: [" / cama", " / persona", " / noche"] }[language];
    res.json({
      language,
      public_seo_title: gite.public_seo_title,
      public_seo_description: gite.public_seo_description,
      id: gite.id,
      nom: gite.nom,
      prefixe_contrat: gite.prefixe_contrat,
      public_title: gite.public_title,
      public_summary: gite.public_summary,
      public_description: gite.public_description,
      public_technical_description: gite.public_technical_description,
      public_web_info: fromJsonString<unknown>(gite.public_web_info, null),
      adresse_complete: formatAddress(gite),
      variables: {
        prix_nuit_basse_saison: formatEuro(gite.prix_nuit_basse_saison),
        prix_nuit_haute_saison: formatEuro(gite.prix_nuit_haute_saison),
        min_nuits_toute_annee: String(gite.min_nuits_toute_annee ?? 1),
        min_nuits_vacances_scolaires: String(gite.min_nuits_vacances_scolaires ?? 1),
        min_nuits_juillet_aout: String(gite.min_nuits_juillet_aout ?? 1),
        adresse_complete: formatAddress(gite),
        service_draps_par_lit: formatEuro(gite.options_draps_par_lit, units[0]),
        service_linge_toilette_par_personne: formatEuro(gite.options_linge_toilette_par_personne, units[1]),
        service_menage_forfait: formatEuro(gite.options_menage_forfait),
        service_depart_tardif_forfait: formatEuro(gite.options_depart_tardif_forfait),
        service_chiens_par_nuit: formatEuro(gite.options_chiens_forfait, units[2]),
        horaire_arrivee: formatTime(gite.heure_arrivee_defaut),
        horaire_depart: formatTime(gite.heure_depart_defaut),
      },
      sections: normalizeBookedGiteContentSections(gite),
      photos: Array.isArray(gite.photos)
        ? gite.photos.map((photo) => ({
            id: photo.id,
            url: mapBookedPhotoUrl(photo),
            title: photo.title,
            alt: photo.alt,
            credit: photo.credit,
            is_primary: photo.is_primary,
            ordre: photo.ordre,
            updated_at: photo.updatedAt,
          }))
        : [],
    });
  } catch (error) {
    next(error);
  }
});

router.get("/gites/:id/availability", async (req, res, next) => {
  try {
    const gite = await loadPublicGite(req.params.id);
    if (!gite) {
      return res.status(404).json({ error: "Gîte introuvable." });
    }

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const from = req.query.from ? parseBookedDateInput(String(req.query.from), "from") : today;
    const to = req.query.to ? parseBookedDateInput(String(req.query.to), "to") : new Date(today.getTime() + 365 * 24 * 60 * 60 * 1000);

    await expireStaleBookingRequests();
    const [reservationBlocks, bookingRequestBlocks, seasonRates, calendarPeriods] = await Promise.all([
      prisma.reservation.findMany({
        where: {
          ...blockingGiteWhere(gite.id),
          date_entree: { lt: to },
          date_sortie: { gt: from },
        },
        orderBy: { date_entree: "asc" },
        select: {
          id: true,
          hote_nom: true,
          gite_id: true,
          date_entree: true,
          date_sortie: true,
        },
      }),
      prisma.bookingRequest.findMany({
        where: {
          ...blockingGiteWhere(gite.id),
          status: { in: BOOKING_BLOCKING_STATUSES },
          hold_expires_at: { gt: new Date() },
          date_entree: { lt: to },
          date_sortie: { gt: from },
        },
        orderBy: { date_entree: "asc" },
        select: {
          id: true,
          hote_nom: true,
          gite_id: true,
          date_entree: true,
          date_sortie: true,
          hold_expires_at: true,
        },
      }),
      loadSeasonRatesForGite(gite.id),
      getBookedCalendarPeriodsForRange({
        from: formatBookedDateInput(from),
        to: formatBookedDateInput(to),
        zone: "B",
      }).catch((calendarPeriodError) => {
        console.error("[booked] calendar periods failed:", calendarPeriodError);
        return [];
      }),
    ]);

    res.json({
      from: formatBookedDateInput(from),
      to: formatBookedDateInput(to),
      blocked_ranges: [
        ...reservationBlocks.map((item) => ({
          type: "reservation",
          id: item.id,
          hote_nom: item.gite_id === gite.id ? item.hote_nom : "",
          date_entree: item.date_entree,
          date_sortie: item.date_sortie,
        })),
        ...bookingRequestBlocks.map((item) => ({
          type: "booking_request",
          id: item.id,
          hote_nom: item.gite_id === gite.id ? item.hote_nom : "",
          date_entree: item.date_entree,
          date_sortie: item.date_sortie,
          hold_expires_at: item.hold_expires_at,
        })),
      ],
      season_ranges: seasonRates.map(hydrateSeasonRate),
      calendar_periods: calendarPeriods,
    });
  } catch (error) {
    const mapped = mapBookedError(error);
    if (mapped) {
      return res.status(mapped.status).json(mapped.body);
    }
    next(error);
  }
});

router.post("/gites/:id/quote", async (req, res, next) => {
  try {
    const gite = await loadPublicGite(req.params.id);
    if (!gite) {
      return res.status(404).json({ error: "Gîte introuvable." });
    }

    const payload = quoteSchema.parse(req.body ?? {});
    const dateEntree = parseBookedDateInput(payload.date_entree, "date_entree");
    const dateSortie = parseBookedDateInput(payload.date_sortie, "date_sortie");

    await assertBookedAvailability({
      giteId: gite.id,
      dateEntree,
      dateSortie,
    });

    const quote = await computeBookedQuote({
      gite,
      dateEntree,
      dateSortie,
      nbAdultes: payload.nb_adultes,
      nbEnfants: payload.nb_enfants_2_17,
      options: payload.options,
    });

    res.json(quote);
  } catch (error) {
    const mapped = mapBookedError(error);
    if (mapped) {
      return res.status(mapped.status).json(mapped.body);
    }
    next(error);
  }
});

const createBookingRequest = (telephone: boolean) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payload = bookingRequestCreateSchema.parse(req.body ?? {});
    const gite = await loadPublicGite(payload.gite_id);
    if (!gite) return res.status(404).json({ error: "Gîte introuvable." });

    const dateEntree = parseBookedDateInput(payload.date_entree, "date_entree");
    const dateSortie = parseBookedDateInput(payload.date_sortie, "date_sortie");
    await assertBookedAvailability({ giteId: gite.id, dateEntree, dateSortie });

    const pricingSnapshot = await computeBookedQuote({
      gite, dateEntree, dateSortie,
      nbAdultes: payload.nb_adultes,
      nbEnfants: payload.nb_enfants_2_17,
      options: payload.options,
    });

    const contractRequired = gite.booking_contract_required;
    const termsRequired = !contractRequired && gite.booking_terms_enabled;
    const guestFlow = contractRequired || termsRequired;
    const online = !telephone && !guestFlow && payload.payment_choice !== "manual";
    if (telephone && (!guestFlow || !payload.email)) {
      return res.status(400).json({ error: "Sélectionnez un gîte avec contrat ou conditions à cocher et renseignez l’adresse e-mail du voyageur." });
    }
    if (termsRequired && !telephone && payload.accepted_terms_version !== BOOKING_TERMS_VERSION) {
      return res.status(400).json({ error: "Veuillez consulter et accepter les conditions de réservation." });
    }
    if ((online || guestFlow) && !payload.email) {
      return res.status(400).json({ error: "Renseignez l’adresse e-mail du voyageur." });
    }
    let preparedPayment: ReturnType<typeof prepareBookingPayment> | null = null;
    if (online) {
      const merchant = await getBookingStripe();
      preparedPayment = prepareBookingPayment(
        pricingSnapshot,
        payload.payment_choice as "deposit" | "full",
        merchant.connected ? merchant.config.accountId : null,
      );
    }

    const created = await prisma.$transaction(async (tx) => {
      const current = await lockBookingGite(tx, gite.id);
      if (
        current.booking_contract_required !== gite.booking_contract_required ||
        current.booking_terms_enabled !== gite.booking_terms_enabled ||
        current.booking_deposit_required !== gite.booking_deposit_required
      ) {
        throw Object.assign(new Error("Le mode de validation de ce gîte a changé. Rechargez la page."), {
          statusCode: 409, code: "booking_settings_changed",
        });
      }
      await assertTransactionAvailability(tx, { gite_id: gite.id, date_entree: dateEntree, date_sortie: dateSortie });
      const request = await tx.bookingRequest.create({
        data: {
          ...(preparedPayment ? { payment: { create: preparedPayment.data } } : {}),
          gite_id: gite.id,
          hote_nom: payload.hote_nom,
          telephone: payload.telephone ?? null,
          email: payload.email ?? null,
          date_entree: dateEntree,
          date_sortie: dateSortie,
          nb_nuits: pricingSnapshot.nb_nuits,
          nb_adultes: payload.nb_adultes,
          nb_enfants_2_17: payload.nb_enfants_2_17,
          options: encodeBookingRequestOptions({ ...payload.options, ...(pricingSnapshot.tourist_tax ? { tourist_tax: pricingSnapshot.tourist_tax } : {}) }),
          message_client: payload.message_client ?? null,
          pricing_snapshot: encodeBookingRequestPricingSnapshot(pricingSnapshot),
          status: contractRequired ? "option" : "pending",
          contract_required: contractRequired,
          guest_code: guestFlow ? newGuestBookingCode() : null,
          guest_terms_version: termsRequired ? BOOKING_TERMS_VERSION : null,
          guest_terms_accepted_at: termsRequired && !telephone ? new Date() : null,
          required_deposit_cents: termsRequired && gite.booking_deposit_required ? cents(pricingSnapshot.arrhes_theoriques) : 0,
          hold_expires_at: contractRequired
            ? getBookingOptionDeadline(dateEntree)
            : online ? new Date(Date.now() + 34 * 60_000) : getBookingRequestHoldExpiresAt(),
        },
        include: { payment: true },
      });
      const confirmed = await confirmGuestTermsBooking(tx, request);
      return { ...request, ...confirmed };
    });
    if (online) {
      try {
        return res.status(201).json(await createBookingCheckout(created.id, preparedPayment!.token));
      } catch {
        // Keep the short hold: a timeout can hide a successfully created Checkout.
        // Reconciliation or the signed webhook will recover any received payment.
        return res.status(503).json({ error: "La connexion au paiement a été interrompue. Aucun nouveau paiement ne sera lancé. Réessayez après quelques minutes ou contactez-nous.", code: "checkout_unavailable" });
      }
    }

    const guestUrl = created.guest_code ? guestBookingUrl(created.guest_code) : undefined;
    if (contractRequired) {
      try {
        const contract = await prepareGuestContract(created);
        if (!telephone) await sendGuestContract(contract.id);
      } catch (error) {
        console.error("[booked] Contrat à reprendre dans Gestion", error instanceof Error ? error.name : "");
      }
    }
    if (created.status !== "approved" && !contractRequired) {
      try {
        await sendBookingRequestCreatedEmails({
          ...hydrateBookingRequest(created),
          guest_url: guestUrl,
          gite,
        });
      } catch (emailError) {
        console.error("[booked] booking request email failed:", emailError);
      }
    }
    if (created.status !== "approved") await notifyBookingRequestCreated(hydrateBookingRequest(created));

    const { guest_code, payment, ...publicRequest } = created;
    return res.status(201).json({ ...hydrateBookingRequest(publicRequest), guest_url: guestUrl });
  } catch (error) {
    const mapped = mapBookedError(error);
    if (mapped) return res.status(mapped.status).json(mapped.body);
    next(error);
  }
};

export const createTelephoneBooking = createBookingRequest(true);
router.post("/requests", createBookingRequest(false));

router.get("/gites/:id/conflicts", async (req, res, next) => {
  try {
    const dateEntree = parseBookedDateInput(String(req.query.date_entree ?? ""), "date_entree");
    const dateSortie = parseBookedDateInput(String(req.query.date_sortie ?? ""), "date_sortie");
    const conflicts = await loadBookedConflicts({
      giteId: req.params.id,
      dateEntree,
      dateSortie,
    });
    res.json(conflicts);
  } catch (error) {
    const mapped = mapBookedError(error);
    if (mapped) {
      return res.status(mapped.status).json(mapped.body);
    }
    next(error);
  }
});

export default router;
