import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { HeaderNavigation } from "../src/HeaderNavigation.tsx";

test("la navigation principale affiche Calendrier juste après Aujourd’hui", () => {
  const paths = ["/demandes", "/reservations", "/calendrier", "/aujourdhui"];
  const html = renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(HeaderNavigation, {
      brand: "Naho",
      items: paths.map((to) => ({ to, label: to, isActive: false })),
      renderLabel: (item) => item.label,
      canWrite: true,
      canViewAmounts: true,
      canLogout: false,
      logout: () => undefined,
    }),
  ));
  const primaryNav = html.match(/<nav class="header-primary"[^>]*>(.*?)<\/nav>/)?.[1];
  assert.ok(primaryNav, "la navigation principale doit être présente");
  const links = Array.from(primaryNav.matchAll(/href="([^"]+)"/g), (match) => match[1]);
  assert.deepEqual(links, ["/aujourdhui", "/calendrier", "/reservations", "/demandes"]);
});
