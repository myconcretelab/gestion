import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const temp = mkdtempSync(path.join(os.tmpdir(), "contrats-platform-provisioning-"));
const serverRoot = path.resolve(process.cwd().endsWith(`${path.sep}server`) ? process.cwd() : path.join(process.cwd(), "server"));
let db: typeof import("../src/db/prisma.js");
let provisioning: typeof import("../src/modules/billing/platformProvisioning.js");
let admin: typeof import("../src/modules/billing/admin.js");
let auth: typeof import("../src/services/serverAuth.js");
let onboarding: typeof import("../src/services/clientOnboarding.js");
let organizationId: string;
let firstOwnerProfileId: string;

before(async () => {
  const database = path.join(temp, "test.db");
  writeFileSync(database, "");
  Object.assign(process.env, { NODE_ENV: "test", DATABASE_URL: `file:${database}`, DATABASE_URL_SQLITE: `file:${database}`, DATA_DIR: path.join(temp, "data"), BOOTSTRAP_ADMIN_LOGIN: "", BOOTSTRAP_ADMIN_PASSWORD: "", BASIC_AUTH_PASSWORD: "" });
  const migrated = spawnSync(process.execPath, ["scripts/prisma.mjs", "migrate", "deploy"], { cwd: serverRoot, env: process.env, encoding: "utf8" });
  assert.equal(migrated.status, 0, migrated.stdout + migrated.stderr);
  db = await import("../src/db/prisma.js");
  provisioning = await import("../src/modules/billing/platformProvisioning.js");
  admin = await import("../src/modules/billing/admin.js");
  auth = await import("../src/services/serverAuth.js");
  onboarding = await import("../src/services/clientOnboarding.js");
  await db.systemPrisma.plan.create({ data: {
    code: "platform_test", name: "Forfait test", status: "active",
    entitlements: { create: [{ feature_key: "module.reservations", value_boolean: true }, { feature_key: "module.contracts", value_boolean: false }] },
  } });
});

after(async () => { await db?.systemPrisma.$disconnect(); rmSync(temp, { recursive: true, force: true }); });

test("crée un client, son propriétaire et son abonnement avec des droits isolés", async () => {
  const created = await provisioning.createPlatformClient({
    name: "Maison Démo", slug: "maison-demo", planCode: "platform_test", trialDays: 14,
    owner: { firstName: "Anne", lastName: "Martin", loginId: "anne.demo@example.invalid", email: "anne.demo@example.invalid", password: "Mot-de-passe-demo-123" },
  }, "operator-test");
  organizationId = created.organizationId;
  firstOwnerProfileId = created.ownerProfileId;
  const [organization, settings, subscription, profile, membership, audit] = await Promise.all([
    db.systemPrisma.organization.findUniqueOrThrow({ where: { id: organizationId } }),
    db.systemPrisma.organizationSettings.findUniqueOrThrow({ where: { organization_id: organizationId } }),
    db.systemPrisma.subscription.findUniqueOrThrow({ where: { organization_id: organizationId } }),
    db.systemPrisma.appUser.findUniqueOrThrow({ where: { id: created.ownerProfileId } }),
    db.systemPrisma.membership.findUniqueOrThrow({ where: { user_id_organization_id: { user_id: created.ownerUserId, organization_id: organizationId } } }),
    db.systemPrisma.auditLog.findFirstOrThrow({ where: { organization_id: organizationId, action: "platform.organization.created" } }),
  ]);
  assert.equal(organization.slug, "maison-demo");
  assert.equal(settings.setup_completed, true);
  assert.equal(JSON.parse(settings.modules_json).reservations, true);
  assert.equal(JSON.parse(settings.modules_json).contracts, false);
  assert.equal(subscription.status, "trialing");
  assert.equal(subscription.plan_id, (await db.systemPrisma.plan.findUniqueOrThrow({ where: { code: "platform_test" } })).id);
  assert.equal(profile.is_owner, true);
  assert.equal(membership.role, "owner");
  assert.equal(audit.user_id, "operator-test");
  assert.equal(await auth.verifyServerPassword("Mot-de-passe-demo-123", profile.id), true);
  assert.equal(await admin.isPlatformAdministrator(profile.id), false);
  assert.equal(await onboarding.isClientOnboardingPending(organizationId), true);
});

test("reprend le parcours client et crée les gîtes une seule fois", async () => {
  const state = await onboarding.getClientOnboardingState(organizationId);
  assert.equal(state.complete, false);
  assert.equal(state.draft.organization.tradeName, "Maison Démo");
  const { createApp } = await import("../src/app.js");
  const server = createApp().listen(0);
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Adresse HTTP introuvable.");
    const origin = `http://127.0.0.1:${address.port}`;
    const anonymous = await fetch(`${origin}/api/installation/client-onboarding`);
    assert.equal(anonymous.status, 403);
    const login = await fetch(`${origin}/api/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ loginId: "anne.demo@example.invalid", password: "Mot-de-passe-demo-123" }),
    });
    assert.equal(login.status, 200, await login.text());
    const cookie = login.headers.getSetCookie().find((value) => value.startsWith("contrats_session="))?.split(";")[0];
    assert.ok(cookie);
    const config = await fetch(`${origin}/api/installation/public-config`, { headers: { cookie } });
    assert.equal((await config.json()).clientOnboardingRequired, true);
    const resumed = await fetch(`${origin}/api/installation/client-onboarding`, { headers: { cookie } });
    assert.equal(resumed.status, 200);
    assert.equal((await resumed.json()).draft.organization.tradeName, "Maison Démo");
  } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
  const draft = {
    ...state.draft,
    step: 4,
    organization: {
      ...state.draft.organization,
      tradeName: "Maison des Chênes",
      legalName: "Maison des Chênes SARL",
      addressLine1: "1 rue des Arbres",
      postalCode: "35000",
      city: "Rennes",
      email: "contact@example.invalid",
    },
    gites: [
      { name: "Les Chênes", address: "1 rue des Arbres, Rennes", capacity: 4, contractPrefix: "CHN", touristTaxStatus: "applicable" as const,
        touristTaxSettings: { version: 1 as const, classified: true, stars: 3, included: false, fixed_rate: 1.5, percentage: 0, cap: 0,
          additional_percentage: 0, accommodation_vat_rate: 0, authority: "Collectivité test", effective_from: "2026-01-01", portal_reference: "PORTAIL-CHN" } },
      { name: "La Clairière", address: "2 rue des Arbres, Rennes", capacity: 2, contractPrefix: "CLR", touristTaxStatus: "not_applicable" as const, touristTaxSettings: null },
    ],
  };
  await onboarding.saveClientOnboardingDraft(organizationId, draft);
  assert.equal((await onboarding.getClientOnboardingState(organizationId)).draft.gites.length, 2);
  await assert.rejects(() => onboarding.completeClientOnboarding(organizationId, {
    ...draft, gites: [{ ...draft.gites[0], touristTaxStatus: "pending" }],
  }, firstOwnerProfileId));
  await assert.rejects(() => onboarding.completeClientOnboarding(organizationId, {
    ...draft, gites: [{ ...draft.gites[0], touristTaxSettings: null }],
  }, firstOwnerProfileId));
  await assert.rejects(() => onboarding.completeClientOnboarding(organizationId, {
    ...draft, gites: [{ ...draft.gites[0], address: "" }],
  }, firstOwnerProfileId));
  const plan = await db.systemPrisma.plan.findUniqueOrThrow({ where: { code: "platform_test" } });
  await db.systemPrisma.planEntitlement.create({ data: { plan_id: plan.id, feature_key: "active_properties", limit_type: "hard", limit_value: 1 } });
  assert.equal((await onboarding.getClientOnboardingState(organizationId)).maxGites, 1);
  await assert.rejects(() => onboarding.completeClientOnboarding(organizationId, draft, firstOwnerProfileId), { status: 409 });
  assert.equal(await db.systemPrisma.gite.count({ where: { organization_id: organizationId } }), 0);
  await db.systemPrisma.organizationEntitlementOverride.create({ data: {
    organization_id: organizationId, feature_key: "active_properties", limit_value: 2,
    reason: "Test de dérogation", author_user_id: "operator-test",
  } });
  assert.equal((await onboarding.getClientOnboardingState(organizationId)).maxGites, 2);
  const completed = await onboarding.completeClientOnboarding(organizationId, draft, firstOwnerProfileId);
  assert.equal(completed.giteIds.length, 2);
  assert.equal(await onboarding.isClientOnboardingPending(organizationId), false);
  assert.equal((await onboarding.getClientOnboardingState(organizationId)).complete, true);
  assert.equal(await db.systemPrisma.gite.count({ where: { organization_id: organizationId } }), 2);
  const savedGites = await db.systemPrisma.gite.findMany({ where: { organization_id: organizationId }, orderBy: { ordre: "asc" } });
  assert.equal(savedGites[0].taxe_sejour_par_personne_par_nuit.toString(), "1.5");
  assert.equal(JSON.parse(savedGites[0].taxe_sejour_config ?? "null").portal_reference, "PORTAIL-CHN");
  assert.equal(savedGites[1].taxe_sejour_config, null);
  assert.equal((await db.systemPrisma.organization.findUniqueOrThrow({ where: { id: organizationId } })).name, "Maison des Chênes");
  assert.deepEqual((await onboarding.completeClientOnboarding(organizationId, draft, firstOwnerProfileId)).giteIds, []);
  assert.equal(await db.systemPrisma.gite.count({ where: { organization_id: organizationId } }), 2);
  await assert.rejects(() => onboarding.saveClientOnboardingDraft(organizationId, draft), { status: 409 });
});

test("refuse les doublons sans créer de compte partiel", async () => {
  const beforeCount = await db.systemPrisma.user.count();
  await assert.rejects(() => provisioning.createPlatformClient({
    name: "Autre Maison", slug: "maison-demo", planCode: "platform_test", trialDays: 0,
    owner: { firstName: "Paul", lastName: "Martin", loginId: "paul.demo@example.invalid", email: "paul.demo@example.invalid", password: "Mot-de-passe-demo-456" },
  }, "operator-test"), { status: 409 });
  await assert.rejects(() => provisioning.createPlatformClient({
    name: "Autre Maison", slug: "autre-maison", planCode: "platform_test", trialDays: 0,
    owner: { firstName: "Paul", lastName: "Martin", loginId: "paul.demo@example.invalid", email: "ANNE.DEMO@EXAMPLE.INVALID", password: "Mot-de-passe-demo-456" },
  }, "operator-test"), { status: 409 });
  assert.equal(await db.systemPrisma.user.count(), beforeCount);
});

test("modifie le nom interne et le slug du client avec une trace d’audit", async () => {
  const updated = await provisioning.updatePlatformClient(organizationId, { name: "Maison Démo Bretagne", slug: "maison-demo-bretagne" }, "operator-test");
  assert.equal(updated.name, "Maison Démo Bretagne");
  assert.equal(updated.slug, "maison-demo-bretagne");
  assert.equal(await db.systemPrisma.auditLog.count({ where: { organization_id: organizationId, action: "platform.organization.updated" } }), 1);
});

test("gère les utilisateurs d’un client sans désactiver son dernier propriétaire", async () => {
  await assert.rejects(() => provisioning.setPlatformClientUserActive(organizationId, firstOwnerProfileId, false, "operator-test"), { status: 409 });
  const created = await provisioning.createPlatformClientUser(organizationId, {
    firstName: "Luc", lastName: "Durand", loginId: "luc.demo@example.invalid", email: "luc.demo@example.invalid", password: "Mot-de-passe-demo-789", role: "member",
  }, "operator-test");
  const profile = await db.systemPrisma.appUser.findUniqueOrThrow({ where: { id: created.profileId } });
  assert.equal(profile.is_owner, false);
  assert.equal(profile.can_write, false);
  assert.equal(profile.can_view_amounts, false);
  await provisioning.setPlatformClientUserActive(organizationId, created.profileId, false, "operator-test");
  assert.equal((await db.systemPrisma.appUser.findUniqueOrThrow({ where: { id: created.profileId } })).is_active, false);
  assert.equal((await db.systemPrisma.membership.findUniqueOrThrow({ where: { user_id_organization_id: { user_id: created.userId, organization_id: organizationId } } })).status, "disabled");
  assert.equal(await auth.verifyServerPassword("Mot-de-passe-demo-789", created.profileId), false);
  await provisioning.setPlatformClientUserActive(organizationId, created.profileId, true, "operator-test");
  assert.equal(await auth.verifyServerPassword("Mot-de-passe-demo-789", created.profileId), true);
});

test("le rôle de plateforme d’un utilisateur global ouvre l’accès à son profil connecté", async () => {
  const global = await db.systemPrisma.appUser.findUniqueOrThrow({ where: { id: firstOwnerProfileId }, select: { user_id: true } });
  assert.ok(global.user_id);
  await admin.changePlatformAdministrator({ userId: global.user_id, actorUserId: "operator-test", reason: "Test accès plateforme", status: "active" });
  assert.equal(await admin.isPlatformAdministrator(firstOwnerProfileId), true);
  await admin.changePlatformAdministrator({ userId: global.user_id, actorUserId: "operator-test", reason: "Fin test plateforme", status: "revoked" });
  assert.equal(await admin.isPlatformAdministrator(firstOwnerProfileId), false);
});

test("l’API d’administration exige une session avec le rôle de plateforme", async () => {
  const { createApp } = await import("../src/app.js");
  const server = createApp().listen(0);
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Adresse HTTP introuvable.");
    const origin = `http://127.0.0.1:${address.port}`;
    const anonymous = await fetch(`${origin}/api/platform/billing/organizations`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(anonymous.status, 403);
    const login = await fetch(`${origin}/api/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ loginId: "anne.demo@example.invalid", password: "Mot-de-passe-demo-123" }),
    });
    assert.equal(login.status, 200, await login.text());
    const cookie = login.headers.getSetCookie().find((value) => value.startsWith("contrats_session="))?.split(";")[0];
    assert.ok(cookie);
    assert.ok(cookie.startsWith("contrats_session="), cookie.split("=")[0]);
    const global = await db.systemPrisma.appUser.findUniqueOrThrow({ where: { id: firstOwnerProfileId }, select: { user_id: true } });
    assert.ok(global.user_id);
    await admin.changePlatformAdministrator({ userId: global.user_id, actorUserId: "operator-test", reason: "Test accès API", status: "active" });
    const session = await auth.getServerAuthSessionFromRequest({ headers: { cookie } });
    assert.equal(session?.userId, firstOwnerProfileId);
    assert.equal(await admin.isPlatformAdministrator(firstOwnerProfileId), true);
    const authorized = await fetch(`${origin}/api/platform/billing/session`, { headers: { cookie } });
    assert.equal(authorized.status, 200, await authorized.text());
    await admin.changePlatformAdministrator({ userId: global.user_id, actorUserId: "operator-test", reason: "Fin test API", status: "revoked" });
    const revoked = await fetch(`${origin}/api/platform/billing/session`, { headers: { cookie } });
    assert.equal(revoked.status, 403);
  } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
});
