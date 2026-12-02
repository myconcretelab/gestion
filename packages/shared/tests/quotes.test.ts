import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateQuoteProposal,
  quoteDocumentSchema,
  quoteReadySchema,
} from "../src/quotes.js";

const proposal = {
  id: "choice-a",
  title: "Séjour avec options",
  description: "",
  discount: { mode: "percent" as const, value: 10 },
  stays: [
    {
      id: "stay-a",
      gite_id: "gite-1",
      gite_name: "La Maison",
      date_start: "2026-12-10",
      date_end: "2026-12-13",
      adults: 2,
      children: 0,
      nightly_price: 100,
      tourist_tax_per_adult_night: 1.5,
      discount: { mode: "amount" as const, value: 30 },
      options: [
        {
          id: "cleaning",
          label: "Ménage",
          quantity: 1,
          unit_price: 40,
          offered: false,
        },
        {
          id: "linen",
          label: "Draps",
          quantity: 2,
          unit_price: 15,
          offered: true,
        },
      ],
    },
  ],
  items: [
    {
      id: "basket",
      catalog_item_id: null,
      label: "Panier d’accueil",
      quantity: 2,
      unit: "panier",
      unit_price: 25,
      discount: { mode: "percent" as const, value: 20 },
    },
  ],
};

test("calcule chaque proposition avec les nuits, options offertes et remises à plusieurs niveaux", () => {
  const result = calculateQuoteProposal(proposal);
  assert.equal(result.stays[0].nights, 3);
  assert.equal(result.stays[0].total_cents, 31_000);
  assert.equal(result.items[0].total_cents, 4_000);
  assert.equal(result.subtotal_cents, 35_000);
  assert.equal(result.discount_cents, 3_500);
  assert.equal(result.tax_cents, 900);
  assert.equal(result.total_cents, 32_400);
});

test("autorise un brouillon incomplet mais refuse son envoi", () => {
  const draft = {
    customer_name: "",
    customer_email: "",
    customer_address: "",
    customer_phone: "",
    valid_until: null,
    introduction: "",
    conditions: "",
    proposals: [{ ...proposal, stays: [], items: [] }],
  };
  assert.equal(quoteDocumentSchema.safeParse(draft).success, true);
  assert.equal(quoteReadySchema.safeParse(draft).success, false);
});

test("refuse les dates inversées à l’envoi", () => {
  const quote = {
    customer_name: "Client",
    customer_email: "",
    customer_address: "",
    customer_phone: "",
    valid_until: null,
    introduction: "",
    conditions: "",
    proposals: [
      {
        ...proposal,
        stays: [{ ...proposal.stays[0], date_end: "2026-12-09" }],
      },
    ],
  };
  assert.equal(quoteReadySchema.safeParse(quote).success, false);
});
