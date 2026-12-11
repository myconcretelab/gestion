import { giteCompositionSelect, serializeGiteComposition } from "../services/giteAvailabilityLinks.js";
import { Router } from "express";
import { z } from "zod";
import prisma from "../db/prisma.js";
import { buildStatisticsPayload } from "../services/statistics.js";
import { readGiteExpenseCategorySettings } from "../services/giteExpenseCategorySettings.js";
import { fromJsonString } from "../utils/jsonFields.js";
import { toNumber } from "../utils/money.js";

const router = Router();
const statisticsQuerySchema = z.object({
  year: z.union([z.coerce.number().int().min(1900).max(3000), z.literal("all")]).optional(),
});

const hydrateStatisticsReservation = (reservation: any) => ({
  ...reservation,
  prix_par_nuit: toNumber(reservation.prix_par_nuit),
  prix_total: toNumber(reservation.prix_total),
  frais_optionnels_montant: toNumber(reservation.frais_optionnels_montant),
});

router.get("/", async (req, res, next) => {
  try {
    const query = statisticsQuerySchema.parse(req.query);
    const selectedYear = typeof query.year === "number" ? query.year : null;
    const periodStart = selectedYear ? new Date(Date.UTC(selectedYear, 0, 1)) : null;
    const periodEnd = selectedYear ? new Date(Date.UTC(selectedYear + 1, 0, 1)) : null;

    const [gites, rawReservations, reservationYearRows, intervenantExpenses] = await Promise.all([
      prisma.gite.findMany({
        select: {
          id: true,
          nom: true,
          ordre: true,
          ...giteCompositionSelect,
          prefixe_contrat: true,
          proprietaires_noms: true,
          gestionnaire_id: true,
          date_debut_activite: true,
          frais_gestion: true,
          gestionnaire: {
            select: {
              id: true,
              prenom: true,
              nom: true,
            },
          },
        },
        orderBy: [{ ordre: "asc" }, { nom: "asc" }],
      }),
      prisma.reservation.findMany({
        where: {
          gite_id: { not: null },
          ...(periodStart && periodEnd
            ? {
                date_entree: { lt: periodEnd },
                date_sortie: { gt: periodStart },
              }
            : {}),
        },
        select: {
          id: true,
          gite_id: true,
          stay_group_id: true,
          date_entree: true,
          date_sortie: true,
          nb_nuits: true,
          nb_adultes: true,
          nb_enfants_2_17: true,
          options: true,
          remise_montant: true,
          prix_par_nuit: true,
          prix_total: true,
          booking_source: true,
          source_paiement: true,
          frais_optionnels_montant: true,
          frais_optionnels_declares: true,
        },
        orderBy: [{ date_entree: "asc" }, { createdAt: "asc" }],
      }),
      prisma.reservation.findMany({
        where: { gite_id: { not: null } },
        select: {
          date_entree: true,
          date_sortie: true,
        },
      }),
      prisma.intervenantExpense.findMany({
        where: selectedYear ? { year: selectedYear } : undefined,
        include: {
          intervenant: { select: { id: true, nom: true } },
          gite: { select: { id: true, nom: true } },
        },
        orderBy: [
          { year: "desc" },
          { month: "desc" },
          { intervenant: { nom: "asc" } },
        ],
      }),
    ]);
    const hydratedGites = gites.map((gite) => ({
      ...serializeGiteComposition(gite),
      frais_gestion: fromJsonString(gite.frais_gestion, { version: 1, categories: [], expenses: [] }),
    }));
    const reservations = rawReservations.map(hydrateStatisticsReservation);
    const availableYears = new Set<number>();
    for (const gite of hydratedGites) {
      if (gite.date_debut_activite) {
        availableYears.add(gite.date_debut_activite.getUTCFullYear());
      }
    }
    for (const reservation of reservationYearRows) {
      const firstYear = reservation.date_entree.getUTCFullYear();
      const lastOccupiedYear = new Date(reservation.date_sortie.getTime() - 1).getUTCFullYear();
      for (let year = firstYear; year <= lastOccupiedYear; year += 1) {
        availableYears.add(year);
      }
    }
    for (const expense of intervenantExpenses) {
      availableYears.add(expense.year);
    }

    res.json({
      ...buildStatisticsPayload({
        gites: hydratedGites,
        reservations,
        selectedYear,
        availableYears: [...availableYears],
        expenseSettings: readGiteExpenseCategorySettings(),
      }),
      intervenantExpenses: intervenantExpenses.map((expense) => ({
        id: expense.id,
        intervenant_id: expense.intervenant_id,
        label: expense.label,
        intervenant_nom: expense.intervenant?.nom ?? expense.intervenant_nom ?? null,
        scope: expense.scope === "gite" ? "gite" : "all_gites",
        gite_id: expense.gite_id ?? null,
        gite_nom: expense.gite?.nom ?? expense.gite_nom ?? null,
        year: expense.year,
        month: expense.month,
        amount: Number(expense.amount),
        notes: expense.notes,
      })),
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "Année invalide.", details: err.flatten() });
    }
    next(err);
  }
});

export default router;
