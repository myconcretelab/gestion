import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  getRequiredBusinessPermission,
  getRequiredPageForApiPath,
  isAmountsOnlyApiPath,
} from "../src/services/accessControl.ts";
import { getModuleForApiPath } from "../src/services/installationConfig.ts";

const root = path.resolve(
  process.cwd().endsWith(`${path.sep}server`)
    ? process.cwd()
    : path.join(process.cwd(), "server"),
);

test("les devis héritent des droits et du module des contrats", () => {
  assert.equal(
    getRequiredBusinessPermission("GET", "/quotes"),
    "contracts:read",
  );
  assert.equal(
    getRequiredBusinessPermission("POST", "/quotes"),
    "contracts:write",
  );
  assert.equal(getRequiredPageForApiPath("/quotes/catalog"), "contracts");
  assert.equal(getModuleForApiPath("/quotes/preview"), "contracts");
  assert.equal(isAmountsOnlyApiPath("/quotes"), true);
});

test("un devis à deux propositions garde ses prix et le choix accepté", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "contrats-quotes-"));
  const database = path.join(temp, "quotes.db");
  fs.writeFileSync(database, "");
  const env = {
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: `file:${database}`,
    DATABASE_URL_SQLITE: `file:${database}`,
    DATA_DIR: path.join(temp, "data"),
  };
  try {
    const migration = spawnSync(
      process.execPath,
      ["scripts/prisma.mjs", "migrate", "deploy"],
      { cwd: root, env, encoding: "utf8" },
    );
    assert.equal(migration.status, 0, migration.stderr || migration.stdout);
    const script = `
      import assert from "node:assert/strict";
      import { createApp } from "./src/app.ts";
      import prisma from "./src/db/prisma.ts";
      await prisma.organization.upsert({ where: { id: "org_historical_broceliande" }, update: {}, create: { id: "org_historical_broceliande", slug: "historical", name: "Maison témoin" } });
      await prisma.organizationSettings.upsert({ where: { organization_id: "org_historical_broceliande" }, update: { modules_json: JSON.stringify({ contracts: true }), setup_completed: true }, create: { organization_id: "org_historical_broceliande", modules_json: JSON.stringify({ contracts: true }), setup_completed: true } });
      await prisma.installationConfig.create({ data: { id: "default", organization_json: "{}", modules_json: JSON.stringify({ contracts: true }), setup_completed: true } });
      const gite = await prisma.gite.create({ data: { nom: "Maison témoin", prefixe_contrat: "MT", adresse_ligne1: "1 rue Test", capacite_max: 4, proprietaires_noms: "Test", proprietaires_adresse: "1 rue Test", telephones: "[]", taxe_sejour_par_personne_par_nuit: 1, iban: "", titulaire: "Test" } });
      const app = createApp(); const server = app.listen(0);
      await new Promise((resolve) => server.once("listening", resolve));
      const origin = "http://127.0.0.1:" + server.address().port;
      const json = async (path, method, body) => { const response = await fetch(origin + path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; };
      const discount = { mode: "amount", value: 0 };
      const empty = { customer_name: "", customer_email: "", customer_address: "", customer_phone: "", valid_until: null, introduction: "", conditions: "", proposals: [{ id: "a", title: "A", description: "", stays: [], items: [], discount }] };
      const draft = await json("/api/quotes", "POST", { content: empty });
      assert.equal(draft.status, 201, JSON.stringify(draft.body));
      assert.equal(draft.body.status, "draft");
      const tooEarly = await json("/api/quotes/" + draft.body.id + "/status", "PATCH", { status: "sent" });
      assert.equal(tooEarly.status, 400);
      const content = { ...empty, customer_name: "Client exemple", proposals: [
        { ...empty.proposals[0], title: "Séjour", stays: [{ id: "stay", gite_id: gite.id, gite_name: "Nom falsifié", date_start: "2026-12-10", date_end: "2026-12-12", adults: 2, children: 0, nightly_price: 100, tourist_tax_per_adult_night: 1, discount, options: [] }] },
        { id: "b", title: "Article", description: "", stays: [], items: [{ id: "item", catalog_item_id: null, label: "Panier", quantity: 1, unit: "panier", unit_price: 50, discount }], discount },
      ] };
      const update = await json("/api/quotes/" + draft.body.id, "PUT", { content });
      assert.equal(update.status, 200, JSON.stringify(update.body));
      assert.equal(update.body.content.proposals[0].stays[0].gite_name, "Maison témoin");
      assert.deepEqual(update.body.proposals_summary.map((row) => row.total_cents), [20400, 5000]);
      const sent = await json("/api/quotes/" + draft.body.id + "/status", "PATCH", { status: "sent" });
      assert.equal(sent.status, 200, JSON.stringify(sent.body));
      const changed = await json("/api/quotes/" + draft.body.id, "PUT", { content });
      assert.equal(changed.status, 409);
      const pdf = await fetch(origin + "/api/quotes/" + draft.body.id + "/pdf");
      assert.equal(pdf.status, 200);
      assert.equal(pdf.headers.get("content-type"), "application/pdf");
      const bytes = Buffer.from(await pdf.arrayBuffer());
      assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
      const prefillBeforeChoice = await fetch(origin + "/api/quotes/" + draft.body.id + "/contract-prefill/stay");
      assert.equal(prefillBeforeChoice.status, 409);
      const accepted = await json("/api/quotes/" + draft.body.id + "/status", "PATCH", { status: "accepted", selected_proposal_id: "a" });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
      assert.equal(accepted.body.selected_proposal_id, "a");
      const prefill = await fetch(origin + "/api/quotes/" + draft.body.id + "/contract-prefill/stay");
      assert.equal(prefill.status, 200);
      const prefillBody = await prefill.json();
      assert.equal(prefillBody.stay_total_cents, 20400);
      assert.equal(prefillBody.customer_name, "Client exemple");
      const duplicate = await json("/api/quotes/" + draft.body.id + "/duplicate", "POST");
      assert.equal(duplicate.status, 201, JSON.stringify(duplicate.body));
      assert.notEqual(duplicate.body.id, draft.body.id);
      assert.equal(duplicate.body.status, "draft");
      assert.equal(duplicate.body.selected_proposal_id, null);
      assert.deepEqual(duplicate.body.content, accepted.body.content);
      await prisma.$disconnect();
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      process.exit(0);
    `;
    const run = spawnSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", script],
      { cwd: root, env, encoding: "utf8", timeout: 120000 },
    );
    assert.equal(run.status, 0, run.stderr || run.stdout);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
