import { z } from "zod";

const money = z
  .number()
  .finite()
  .min(0)
  .max(10_000_000)
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.00001,
    "Deux décimales maximum.",
  );
const label = z.string().trim().min(1).max(200);
const draftLabel = z.string().trim().max(200);
const day = z
  .string()
  .refine(
    (value) =>
      value === "" ||
      (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
        new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value),
    "Date invalide.",
  );
const discount = z
  .object({ mode: z.enum(["amount", "percent"]), value: money })
  .refine(
    (value) => value.mode !== "percent" || value.value <= 100,
    "Une remise en pourcentage ne peut pas dépasser 100 %.",
  );

export const quoteOptionSchema = z.object({
  id: z.string().min(1).max(100),
  label,
  quantity: z.number().int().min(1).max(1000),
  unit_price: money,
  offered: z.boolean().default(false),
});

export const quoteStaySchema = z.object({
  id: z.string().min(1).max(100),
  gite_id: z.string().min(1),
  gite_name: draftLabel,
  date_start: day,
  date_end: day,
  adults: z.number().int().min(1).max(100),
  children: z.number().int().min(0).max(100),
  nightly_price: money,
  tourist_tax_per_adult_night: money.default(0),
  discount: discount.default({ mode: "amount", value: 0 }),
  options: z.array(quoteOptionSchema).max(30).default([]),
});

export const quoteItemSchema = z.object({
  id: z.string().min(1).max(100),
  catalog_item_id: z.string().min(1).nullable().default(null),
  label: draftLabel,
  quantity: z.number().positive().max(10000),
  unit: z.string().trim().min(1).max(40).default("unité"),
  unit_price: money,
  discount: discount.default({ mode: "amount", value: 0 }),
});

export const quoteProposalSchema = z.object({
  id: z.string().min(1).max(100),
  title: draftLabel,
  description: z.string().trim().max(1000).default(""),
  stays: z.array(quoteStaySchema).max(20).default([]),
  items: z.array(quoteItemSchema).max(50).default([]),
  discount: discount.default({ mode: "amount", value: 0 }),
});

export const quoteDocumentSchema = z
  .object({
    customer_name: draftLabel,
    customer_email: z.union([z.literal(""), z.email()]).default(""),
    customer_address: z.string().trim().max(1000).default(""),
    customer_phone: z.string().trim().max(80).default(""),
    valid_until: day.nullable().default(null),
    introduction: z.string().trim().max(2000).default(""),
    conditions: z.string().trim().max(3000).default(""),
    proposals: z.array(quoteProposalSchema).min(1).max(8),
  })
  .superRefine((quote, ctx) => {
    const ids = quote.proposals.map((proposal) => proposal.id);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({
        code: "custom",
        path: ["proposals"],
        message: "Identifiants de propositions en double.",
      });
    quote.proposals.forEach((proposal, index) => {
      const lineIds = [
        ...proposal.stays.map((stay) => stay.id),
        ...proposal.items.map((item) => item.id),
      ];
      if (new Set(lineIds).size !== lineIds.length)
        ctx.addIssue({
          code: "custom",
          path: ["proposals", index],
          message: "Identifiants de lignes en double.",
        });
    });
  });

export const quoteReadySchema = quoteDocumentSchema.superRefine(
  (quote, ctx) => {
    if (!quote.customer_name)
      ctx.addIssue({
        code: "custom",
        path: ["customer_name"],
        message: "Renseignez le nom du client.",
      });
    quote.proposals.forEach((proposal, index) => {
      if (!proposal.title)
        ctx.addIssue({
          code: "custom",
          path: ["proposals", index, "title"],
          message: "Nommez chaque proposition.",
        });
      if (!proposal.stays.length && !proposal.items.length)
        ctx.addIssue({
          code: "custom",
          path: ["proposals", index],
          message: "Ajoutez un séjour ou un article à chaque proposition.",
        });
      proposal.stays.forEach((stay, stayIndex) => {
        if (
          !stay.date_start ||
          !stay.date_end ||
          stay.date_end <= stay.date_start
        )
          ctx.addIssue({
            code: "custom",
            path: ["proposals", index, "stays", stayIndex],
            message: "Vérifiez les dates du séjour.",
          });
      });
      proposal.items.forEach((item, itemIndex) => {
        if (!item.label)
          ctx.addIssue({
            code: "custom",
            path: ["proposals", index, "items", itemIndex],
            message: "Nommez chaque article.",
          });
      });
    });
  },
);

export type QuoteDocument = z.infer<typeof quoteDocumentSchema>;
export type QuoteProposal = QuoteDocument["proposals"][number];
export type QuoteStay = QuoteProposal["stays"][number];
export type QuoteItem = QuoteProposal["items"][number];
export type QuoteDiscount = QuoteProposal["discount"];

export const quoteCents = (value: number) => Math.round(value * 100);
export const quoteDiscountCents = (baseCents: number, value: QuoteDiscount) =>
  Math.min(
    baseCents,
    value.mode === "percent"
      ? Math.round((baseCents * Math.min(value.value, 100)) / 100)
      : quoteCents(value.value),
  );

export const quoteNights = (
  stay: Pick<QuoteStay, "date_start" | "date_end">,
) =>
  !stay.date_start || !stay.date_end || stay.date_end <= stay.date_start
    ? 0
    : Math.round(
        (Date.parse(`${stay.date_end}T00:00:00Z`) -
          Date.parse(`${stay.date_start}T00:00:00Z`)) /
          86_400_000,
      );

export const calculateQuoteProposal = (proposal: QuoteProposal) => {
  const stayRows = proposal.stays.map((stay) => {
    const nights = quoteNights(stay);
    const baseCents = nights * quoteCents(stay.nightly_price);
    const discountCents = quoteDiscountCents(baseCents, stay.discount);
    const taxCents =
      nights * stay.adults * quoteCents(stay.tourist_tax_per_adult_night);
    const optionRows = stay.options.map((option) => ({
      ...option,
      total_cents: option.offered
        ? 0
        : option.quantity * quoteCents(option.unit_price),
    }));
    return {
      ...stay,
      nights,
      base_cents: baseCents,
      discount_cents: discountCents,
      tax_cents: taxCents,
      options: optionRows,
      total_cents:
        baseCents -
        discountCents +
        optionRows.reduce((sum, option) => sum + option.total_cents, 0),
    };
  });
  const itemRows = proposal.items.map((item) => {
    const baseCents = Math.round(item.quantity * quoteCents(item.unit_price));
    const discountCents = quoteDiscountCents(baseCents, item.discount);
    return {
      ...item,
      base_cents: baseCents,
      discount_cents: discountCents,
      total_cents: baseCents - discountCents,
    };
  });
  const subtotalCents = [...stayRows, ...itemRows].reduce(
    (sum, line) => sum + line.total_cents,
    0,
  );
  const discountCents = quoteDiscountCents(subtotalCents, proposal.discount);
  const taxCents = stayRows.reduce((sum, stay) => sum + stay.tax_cents, 0);
  return {
    stays: stayRows,
    items: itemRows,
    subtotal_cents: subtotalCents,
    discount_cents: discountCents,
    tax_cents: taxCents,
    total_cents: subtotalCents - discountCents + taxCents,
  };
};
