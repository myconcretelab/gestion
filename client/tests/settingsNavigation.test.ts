import assert from "node:assert/strict";
import { test } from "node:test";
import { getSettingsMenu, type SettingsMenuItem } from "../src/pages/settings/settingsNavigation.ts";

const owner = {
  pathname: "/parametres/organisation",
  search: "",
  canAccessSettings: true,
  canAccessWidgets: true,
  canAccessLodging: true,
  isOwner: true,
};

function submenu(items: SettingsMenuItem[], label: string) {
  const match = items.find((item) => item.label === label);
  assert.ok(match && "children" in match, `Sous-menu manquant pour ${label}`);
  return match;
}

test("les rubriques sans onglets ouvrent directement leur page", () => {
  const menu = getSettingsMenu(owner);
  assert.deepEqual(menu.map(({ label }) => label), [
    "Organisation", "Abonnement", "Personnalisation", "Hébergements",
    "Canaux de communication", "Tâches et rappels", "Connexions",
    "Équipe et accès", "Données et sauvegardes", "Système et diagnostics",
  ]);
  assert.deepEqual(menu.filter((item) => "to" in item).map(({ label, to }) => [label, to]), [
    ["Abonnement", "/parametres/abonnement"],
    ["Personnalisation", "/parametres/widgets"],
    ["Tâches et rappels", "/parametres/taches"],
    ["Données et sauvegardes", "/parametres/journal-imports"],
    ["Système et diagnostics", "/parametres/systeme"],
  ]);
});

test("les onglets de réglages deviennent des liens du sous-menu actif", () => {
  const menu = getSettingsMenu({ ...owner, pathname: "/parametres/entreprises" });
  const organization = submenu(menu, "Organisation");
  assert.equal(organization.isActive, true);
  assert.deepEqual(organization.children, [
    { label: "Identité", to: "/parametres/organisation", isActive: false },
    { label: "Entreprises", to: "/parametres/entreprises", isActive: true },
  ]);
  assert.deepEqual(submenu(menu, "Connexions").children[0], {
    label: "Modules",
    to: "/parametres/connexions",
    isActive: false,
  });
});

test("le sous-menu Notifications prend en compte l’onglet dans l’URL", () => {
  const menu = getSettingsMenu({ ...owner, pathname: "/parametres/notifications", search: "?onglet=canaux" });
  const communications = submenu(menu, "Canaux de communication");
  assert.equal(communications.isActive, true);
  assert.deepEqual(communications.children.map(({ label }) => label), ["E-mails", "SMS", "Notifications"]);
  const notifications = submenu(communications.children, "Notifications");
  assert.equal(notifications.isActive, true);
  assert.deepEqual(notifications.children, [
    { label: "Règles d’envoi", to: "/parametres/notifications", isActive: false },
    { label: "Appareils et canaux", to: "/parametres/notifications?onglet=canaux", isActive: true },
  ]);
});

test("la page Hébergements figure en tête de sa rubrique avec ses propres droits", () => {
  const pathname = "/parametres/hebergements";
  const lodgingLink = { label: "Hébergements", to: pathname, isActive: true };
  const menu = getSettingsMenu({ ...owner, pathname });
  const lodging = submenu(menu, "Hébergements");
  assert.equal(lodging.isActive, true);
  assert.deepEqual(lodging.children[0], lodgingLink);
  assert.equal(lodging.children.some((item) => "to" in item && item.to === "/parametres/reglements"), true);

  const lodgingOnly = getSettingsMenu({
    ...owner, pathname, isOwner: false, canAccessSettings: false, canAccessWidgets: false,
  });
  assert.deepEqual(submenu(lodgingOnly, "Hébergements").children, [lodgingLink]);
  const settingsOnly = getSettingsMenu({ ...owner, pathname, isOwner: false, canAccessLodging: false });
  assert.equal(submenu(settingsOnly, "Hébergements").children.some((item) => "to" in item && item.to === pathname), false);
});

test("le dock expose les réglages selon les droits de la session", () => {
  const limited = { ...owner, isOwner: false, canAccessSettings: false, canAccessLodging: false };
  assert.deepEqual(getSettingsMenu({ ...limited, pathname: "/parametres/widgets" }), [
    { label: "Personnalisation", to: "/parametres/widgets", isActive: true },
  ]);
  assert.deepEqual(getSettingsMenu({ ...limited, canAccessWidgets: false }), []);

  const canConfigure = getSettingsMenu({ ...limited, canAccessSettings: true, canAccessWidgets: false });
  assert.equal(canConfigure.some(({ label }) => label === "Personnalisation"), false);
  assert.deepEqual(
    submenu(canConfigure, "Canaux de communication").children.map(({ label }) => label),
    ["E-mails", "SMS"],
  );
  assert.deepEqual(canConfigure.find(({ label }) => label === "Équipe et accès"), {
    label: "Équipe et accès", to: "/parametres/securite", isActive: false,
  });
});
