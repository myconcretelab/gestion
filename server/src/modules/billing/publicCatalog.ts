import { Router } from "express";
import { systemPrisma } from "../../db/prisma.js";
import { MODULE_KEYS } from "../../services/installationConfig.js";
import {
  enforceRequestRateLimit,
  PUBLIC_API_THROTTLE_CONFIG,
  sendThrottleResponse,
} from "../../services/requestThrottle.js";
import { fromJsonString } from "../../utils/jsonFields.js";
import { metricLabels, moduleLabels } from "./catalogLabels.js";
import { USAGE_METRICS } from "./service.js";

const router = Router();

router.get("/", async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try {
    const throttle = await enforceRequestRateLimit(req, res, {
      ...PUBLIC_API_THROTTLE_CONFIG,
      scope: "public-plans",
    });
    if (throttle.blocked) return sendThrottleResponse(res, throttle);

    const records = await systemPrisma.plan.findMany({
      where: { status: "active", code: { notIn: ["legacy_unlimited", "pilot_provisional"] } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        name: true,
        billing_periods: true,
        public_metadata: true,
        price_definitions: {
          select: { billing_period: true, amount_cents: true, currency: true, tax_behavior: true },
        },
        entitlements: {
          select: { feature_key: true, value_boolean: true, limit_value: true, limit_type: true },
        },
      },
    });

    const plans = records.flatMap((plan) => {
      if (fromJsonString<{ provisional?: boolean }>(plan.public_metadata, {})?.provisional) return [];

      const periods = fromJsonString<string[]>(plan.billing_periods, []);
      const prices = (["monthly", "annual"] as const).flatMap((period) => {
        if (!Array.isArray(periods) || !periods.includes(period)) return [];
        const price = plan.price_definitions.find((item) => item.billing_period === period);
        if (!price || price.amount_cents === null || price.amount_cents < 0 || price.currency !== "eur") return [];
        return [{ period, amountCents: price.amount_cents, currency: price.currency, taxBehavior: price.tax_behavior }];
      });
      if (!prices.length) return [];

      const entitlements = new Map(plan.entitlements.map((item) => [item.feature_key, item]));
      const modules = MODULE_KEYS.filter((key) => entitlements.get(`module.${key}`)?.value_boolean === true)
        .map((key) => moduleLabels[key]);
      const quotas = USAGE_METRICS.flatMap((key) => {
        const item = entitlements.get(key);
        // Show the lodging capacity even when there is no configured cap.
        if (key !== "active_properties" && item?.limit_value == null) return [];
        return [{ key, label: metricLabels[key], limit: item?.limit_value ?? null, type: item?.limit_type ?? "hard" }];
      });

      return [{ name: plan.name, prices, modules, quotas }];
    });
    const monthlyCost = (plan: (typeof plans)[number]) =>
      plan.prices[0].amountCents / (plan.prices[0].period === "annual" ? 12 : 1);
    plans.sort((a, b) => monthlyCost(a) - monthlyCost(b));
    res.json({ plans });
  } catch (error) {
    next(error);
  }
});

export default router;
