import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import prisma, { type TenantTransactionClient } from "../../db/prisma.js";
import { isModuleEnabled } from "../../services/installationConfig.js";
import { isValidWorkDate, MAX_WORK_MINUTES } from "../../utils/intervenantHours.js";

const router = Router();
const path = "/:id/interventions";
const createSchema = z.object({
  id: z.string().uuid(),
  workerId: z.string().trim().min(1),
  worked_on: z.string().refine(isValidWorkDate, "Date invalide."),
  minutes: z.number().int().min(15).max(MAX_WORK_MINUTES).multipleOf(15),
});

const serializeHours = (entry: {
  id: string;
  intervenant_nom: string;
  worked_on: string;
  minutes: number;
  paid_at: Date | null;
}) => ({
  id: entry.id,
  kind: "hours",
  person_name: entry.intervenant_nom,
  date: entry.worked_on,
  minutes: entry.minutes,
  paid: entry.paid_at !== null,
});

export const moveInterventionHoursToSegments = async (
  tx: TenantTransactionClient,
  reservationId: string,
  segments: Array<{ id: string; date_entree: Date }>,
) => {
  for (const [index, segment] of segments.entries()) {
    const next = segments[index + 1];
    await tx.intervenantHourEntry.updateMany({
      where: {
        reservation_id: reservationId,
        worked_on: {
          ...(index > 0 ? { gte: segment.date_entree.toISOString().slice(0, 10) } : {}),
          ...(next ? { lt: next.date_entree.toISOString().slice(0, 10) } : {}),
        },
      },
      data: { reservation_id: segment.id },
    });
  }
};

router.use(path, async (_req, res, next) => {
  try {
    if (!(await isModuleEnabled("worker_planning"))) {
      return res.status(404).json({ error: "Le suivi des interventions est désactivé.", code: "MODULE_DISABLED" });
    }
    next();
  } catch (error) { next(error); }
});

router.get(path, async (req, res, next) => {
  try {
    const reservationId = req.params.id;
    const reservation = await prisma.reservation.findUnique({
      where: { id: reservationId },
      select: { id: true },
    });
    if (!reservation) return res.status(404).json({ error: "Réservation introuvable." });

    const user = res.locals.authenticatedAppUser;
    const allowedWorker = !user || user.permissions.isOwner ? undefined : user.intervenantId ?? null;
    const [hours, interventions, workers] = await Promise.all([
      prisma.intervenantHourEntry.findMany({
        where: { reservation_id: reservationId, deleted_at: null },
        orderBy: [{ worked_on: "desc" }, { createdAt: "desc" }, { id: "asc" }],
      }),
      prisma.userIntervention.findMany({
        where: { reservation_id: reservationId },
        select: { id: true, kind: true, occurred_on: true, user_name: true, paid_at: true },
        orderBy: [{ occurred_on: "desc" }, { createdAt: "desc" }, { id: "asc" }],
      }),
      user?.permissions.canWrite === false || allowedWorker === null ? [] : prisma.planningRelayWorker.findMany({
        where: { is_active: true, id: allowedWorker },
        select: { id: true, nom: true, app_user: { select: { display_name: true } } },
      }),
    ]);

    return res.json({
      entries: [
        ...hours.map(serializeHours),
        ...interventions.map((entry) => ({
          id: entry.id,
          kind: entry.kind,
          person_name: entry.user_name,
          date: entry.occurred_on,
          minutes: null,
          paid: entry.paid_at !== null,
        })),
      ].sort((a, b) => b.date.localeCompare(a.date)),
      workers: workers.map((worker) => ({
        id: worker.id,
        name: worker.app_user?.display_name ?? worker.nom,
      })).sort((a, b) => a.name.localeCompare(b.name, "fr")),
    });
  } catch (error) { next(error); }
});

router.post(path, async (req, res, next) => {
  try {
    const payload = createSchema.parse(req.body);
    const reservationId = req.params.id;
    const [reservation, worker] = await Promise.all([
      prisma.reservation.findUnique({ where: { id: reservationId }, select: { id: true } }),
      prisma.planningRelayWorker.findUnique({
        where: { id: payload.workerId },
        select: { id: true, nom: true, is_active: true, app_user: { select: { display_name: true } } },
      }),
    ]);
    if (!reservation) return res.status(404).json({ error: "Réservation introuvable." });
    if (!worker) return res.status(404).json({ error: "Intervenant introuvable." });
    if (!worker.is_active) return res.status(409).json({ error: "Cet intervenant est inactif." });

    let entry;
    try {
      entry = await prisma.intervenantHourEntry.upsert({
        where: { id: payload.id },
        update: {},
        create: {
          id: payload.id,
          reservation_id: reservation.id,
          intervenant_id: worker.id,
          intervenant_nom: worker.app_user?.display_name ?? worker.nom,
          worked_on: payload.worked_on,
          minutes: payload.minutes,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
      if (error.code === "P2003") {
        return res.status(409).json({ error: "La réservation ou l’intervenant a changé. Rechargez la fiche." });
      }
      if (error.code !== "P2002") throw error;
      entry = await prisma.intervenantHourEntry.findUnique({ where: { id: payload.id } });
    }
    if (!entry || entry.deleted_at || entry.reservation_id !== reservation.id ||
        entry.intervenant_id !== worker.id || entry.worked_on !== payload.worked_on || entry.minutes !== payload.minutes) {
      return res.status(409).json({ error: "Cette saisie a déjà été utilisée ou annulée." });
    }

    return res.json(serializeHours(entry));
  } catch (error) { next(error); }
});

export default router;
