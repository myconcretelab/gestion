import { Router } from "express";
import { z } from "zod";
import {
  RESERVATION_PAYMENT_METHODS,
  RESERVATION_MANUAL_PAYMENT_METHODS,
  paymentTouristTaxInputSchema,
} from "@contrats/shared";
import {
  addReservationPayment,
  getReservationPaymentTracking,
  voidReservationPayment,
  updateReservationPaymentDate,
  updateReservationPaymentMethod,
  updateReservationPaymentTouristTax,
} from "../modules/reservationPayments/ledger.js";
import { getAuthenticatedAppUser } from "../services/serverAuth.js";

import {
  addOtaCommissionRate,
  getOtaPricing,
  saveOtaPricing,
} from "../modules/reservationPayments/pricing.js";

const router = Router({ mergeParams: true });
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T12:00:00Z`);
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
  }, "Date de paiement invalide.");
const paymentSchema = z
  .object({
    id: z.string().uuid(),
    amount: z
      .number()
      .positive()
      .max(10_000_000)
      .refine(
        (value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.00001,
        "Utilisez au plus deux décimales.",
      ),
    method: z.enum(RESERVATION_PAYMENT_METHODS),
    purpose: z.enum(["deposit", "balance", "payment", "full", "extras"]),
    channel: z.string().trim().min(1).max(60).optional(),
    category: z
      .enum(["accommodation", "cleaning", "linen", "extras", "tourist_tax"])
      .optional(),
    fee_amount: z
      .number()
      .min(0)
      .max(10000000)
      .refine(
        (value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.00001,
        "Utilisez au plus deux décimales.",
      )
      .optional(),
    paid_on: dateSchema,
    note: z.string().trim().max(500).nullable().optional(),
    shortcut_id: z.string().trim().min(1).max(80).optional(),
    tourist_tax: paymentTouristTaxInputSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.category || value.fee_amount !== undefined) && !value.channel)
      ctx.addIssue({
        code: "custom",
        path: ["channel"],
        message: "Précisez le canal de distribution.",
      });
    if (value.channel && value.method !== "Versement plateforme")
      ctx.addIssue({
        code: "custom",
        path: ["method"],
        message: "Choisissez Versement plateforme pour ce canal.",
      });
  });
router.get<{ id: string }>("/pricing", async (req, res, next) => {
  try {
    res.json(await getOtaPricing(req.params.id));
  } catch (error) {
    next(error);
  }
});
router.put<{ id: string }>("/pricing", async (req, res, next) => {
  try {
    const pricing = await saveOtaPricing(req.params.id, req.body);
    res.json({
      pricing,
      tracking: await getReservationPaymentTracking(req.params.id),
    });
  } catch (error) {
    next(error);
  }
});
router.post<{ id: string }>("/pricing/commission-rate", async (req, res, next) => {
  try {
    const pricing = await addOtaCommissionRate(req.params.id, req.body);
    res.json({ pricing, tracking: await getReservationPaymentTracking(req.params.id) });
  } catch (error) {
    next(error);
  }
});
router.get<{ id: string }>("/", async (req, res, next) => {
  try {
    res.json(await getReservationPaymentTracking(req.params.id));
  } catch (error) {
    next(error);
  }
});
router.post<{ id: string }>("/", async (req, res, next) => {
  try {
    res
      .status(201)
      .json(
        await addReservationPayment(
          req.params.id,
          paymentSchema.parse(req.body),
          (await getAuthenticatedAppUser(req))?.id,
        ),
      );
  } catch (error) {
    next(error);
  }
});
router.patch<{ id: string; paymentId: string }>(
  "/:paymentId/tourist-tax",
  async (req, res, next) => {
    try {
      const input = z
        .object({
          tourist_tax: paymentTouristTaxInputSchema.nullable(),
          expected_revision: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .nullable(),
        })
        .strict()
        .parse(req.body);
      res.json(
        await updateReservationPaymentTouristTax(
          req.params.id,
          req.params.paymentId,
          input,
          (await getAuthenticatedAppUser(req))?.id,
        ),
      );
    } catch (error) {
      next(error);
    }
  },
);
router.post<{ id: string; paymentId: string }>(
  "/:paymentId/void",
  async (req, res, next) => {
    try {
      res.json(
        await voidReservationPayment(req.params.id, req.params.paymentId),
      );
    } catch (error) {
      next(error);
    }
  },
);
router.patch<{ id: string; paymentId: string }>(
  "/:paymentId/method",
  async (req, res, next) => {
    try {
      const input = z
        .object({
          method: z.enum(RESERVATION_MANUAL_PAYMENT_METHODS),
          expected_method: z.string().max(100).nullable(),
        })
        .strict()
        .parse(req.body);
      res.json(
        await updateReservationPaymentMethod(
          req.params.id,
          req.params.paymentId,
          input,
          (await getAuthenticatedAppUser(req))?.id,
        ),
      );
    } catch (error) {
      next(error);
    }
  },
);
router.patch<{ id: string; paymentId: string }>(
  "/:paymentId/date",
  async (req, res, next) => {
    try {
      const input = z
        .object({
          paid_on: dateSchema,
          expected_paid_on: z.string().datetime({ offset: true }).nullable(),
        })
        .strict()
        .parse(req.body);
      res.json(
        await updateReservationPaymentDate(
          req.params.id,
          req.params.paymentId,
          input,
          (await getAuthenticatedAppUser(req))?.id,
        ),
      );
    } catch (error) {
      next(error);
    }
  },
);
export default router;
