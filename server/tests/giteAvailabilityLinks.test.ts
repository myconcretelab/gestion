import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("linked accommodations share availability in both directions without blocking siblings", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "contrats-gite-links-"));
  const database = path.join(temp, "test.db");
  await writeFile(database, "");
  const databaseUrl = `file:${database}`;
  Object.assign(process.env, {
    DATA_DIR: temp,
    DATABASE_URL: databaseUrl,
    DATABASE_URL_SQLITE: databaseUrl,
    BASIC_AUTH_PASSWORD: "",
    BOOTSTRAP_ADMIN_LOGIN: "",
    BOOTSTRAP_ADMIN_PASSWORD: "",
  });
  const serverRoot = fileURLToPath(new URL("../", import.meta.url));
  execFileSync(process.execPath, ["scripts/prisma.mjs", "migrate", "deploy"], {
    cwd: serverRoot,
    encoding: "utf8",
  });
  const { createApp } = await import("../src/app.js");
  const { default: prisma, systemPrisma } = await import("../src/db/prisma.js");
  const { getOrganizationId } = await import("../src/modules/organizations/context.js");
  await prisma.organizationSettings.update({
    where: { organization_id: getOrganizationId() },
    data: { setup_completed: true, modules_json: JSON.stringify({ reservations: true, web_publication: true }) },
  });
  const http = createApp().listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise<void>((resolve, reject) => http.close((error) => error ? reject(error) : resolve()));
    await systemPrisma.$disconnect();
    await rm(temp, { recursive: true, force: true });
  });
  if (!http.listening) await new Promise<void>((resolve) => http.once("listening", resolve));
  const address = http.address();
  assert.ok(address && typeof address !== "string");
  const fetchApi = (url: string, method: string, data?: object) =>
    fetch(`http://127.0.0.1:${address.port}/api${url}`, {
      method,
      ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
    });
  const request = async (url: string, status = 200, method = "GET", data?: object) => {
    const response = await fetchApi(url, method, data);
    const body = response.status === 204 ? undefined : await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  };

  const lodging = (nom: string, prefixe_contrat: string) => ({
    nom, prefixe_contrat, adresse_ligne1: "1 rue de Test", capacite_max: 4,
    nb_adultes_max: 4, nb_adultes_habituel: 2, proprietaires_noms: "Test",
    proprietaires_adresse: "1 rue de Test", taxe_sejour_par_personne_par_nuit: 0,
    iban: "FR1234", titulaire: "Test",
  });
  const blue = await request("/gites", 201, "POST", lodging("Chambre Bleue", "BL"));
  const green = await request("/gites", 201, "POST", lodging("Chambre Verte", "VE"));
  const houseInput = lodging("Maison entière", "MA");
  const house = await request("/gites", 201, "POST", {
    ...houseInput, linked_gite_ids: [blue.id, green.id, blue.id],
  });
  assert.deepEqual(house.linked_gite_ids, [blue.id, green.id].sort());
  assert.deepEqual((await request(`/gites/${blue.id}`)).linked_gite_ids, [house.id]);
  assert.deepEqual((await request(`/gites/${green.id}`)).linked_gite_ids, [house.id]);
  await request(`/gites/${house.id}`, 400, "PUT", { ...houseInput, linked_gite_ids: [house.id] });

  const start = "2030-07-12";
  const end = "2030-07-15";
  const stay = (gite_id: string, date_entree = start, date_sortie = end) => ({
    gite_id, hote_nom: "Client test", date_entree, date_sortie,
    nb_adultes: 2, prix_par_nuit: 100,
  });
  const availability = (id: string) => request(`/booked/gites/${id}/availability?from=${start}&to=${end}`);
  const wholeStay = await request("/reservations", 201, "POST", stay(house.id));
  const blocked = await request("/reservations", 409, "POST", stay(blue.id));
  assert.match(blocked.error, /hébergement lié/);
  assert.equal(blocked.conflicts[0].gite.nom, "Maison entière");
  const blueAvailability = await availability(blue.id);
  assert.equal(blueAvailability.blocked_ranges[0]?.id, wholeStay.id);
  assert.equal(blueAvailability.blocked_ranges[0]?.hote_nom, "");

  const calendar = await request("/reservations/calendar?year=2030&startMonth=7&months=1");
  assert.deepEqual(calendar.gites.find(({ id }: { id: string }) => id === blue.id).linked_gite_ids, [house.id]);
  assert.deepEqual(calendar.reservations.map(({ id }: { id: string }) => id), [wholeStay.id]);
  await request(`/reservations/${wholeStay.id}`, 204, "DELETE");
  assert.deepEqual((await availability(blue.id)).blocked_ranges, []);

  const blueStay = await request("/reservations", 201, "POST", stay(blue.id));
  assert.deepEqual((await availability(green.id)).blocked_ranges, []);
  const greenStay = await request("/reservations", 201, "POST", stay(green.id));
  await request("/reservations", 409, "POST", stay(house.id));
  await request(`/reservations/${greenStay.id}`, 409, "PUT", stay(house.id));
  await request("/reservations", 201, "POST", stay(house.id, end, "2030-07-17"));

  const simultaneous = await Promise.all([house.id, blue.id].map((id) =>
    fetchApi("/reservations", "POST", stay(id, "2030-07-20", "2030-07-22"))
  ));
  const simultaneousBodies = await Promise.all(simultaneous.map((response) => response.json()));
  assert.deepEqual(simultaneous.map((response) => response.status).sort(), [201, 409], JSON.stringify(simultaneousBodies));

  const option = await prisma.bookingRequest.create({
    data: {
      gite_id: blue.id, hote_nom: "Option test", telephone: "0600000000",
      date_entree: new Date("2030-08-01"), date_sortie: new Date("2030-08-03"),
      nb_nuits: 2, nb_adultes: 2, pricing_snapshot: "{}", status: "option", hold_expires_at: new Date(Date.now() + 120_000),
    },
  });
  await request("/reservations", 409, "POST", stay(house.id, "2030-08-01", "2030-08-03"));
  await prisma.bookingRequest.update({ where: { id: option.id }, data: { hold_expires_at: new Date(0) } });
  await request("/reservations", 201, "POST", stay(house.id, "2030-08-01", "2030-08-03"));

  await request(`/gites/${house.id}`, 200, "PUT", {
    ...houseInput, linked_gite_ids: [green.id], expected_linked_gite_ids: house.linked_gite_ids,
  });
  assert.deepEqual((await request(`/gites/${blue.id}`)).linked_gite_ids, []);
  await request(`/gites/${house.id}`, 409, "PUT", {
    ...houseInput, linked_gite_ids: [], expected_linked_gite_ids: house.linked_gite_ids,
  });
  await request(`/reservations/${greenStay.id}`, 204, "DELETE");
  await request("/reservations", 201, "POST", stay(house.id));
  assert.equal((await availability(blue.id)).blocked_ranges[0]?.id, blueStay.id);
});
