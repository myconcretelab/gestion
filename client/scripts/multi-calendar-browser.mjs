import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const { chromium, webkit } = createRequire(new URL("../../server/package.json", import.meta.url))("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const stay = {
  id: "new-year",
  gite_id: "g1",
  hote_nom: "Séjour du Nouvel An",
  date_entree: "2026-12-30",
  date_sortie: "2027-01-08",
  nb_nuits: 9,
  nb_adultes: 2,
  prix_total: 600,
};
const nextStay = {
  ...stay,
  id: "following-stay",
  hote_nom: "Séjour suivant",
  date_entree: stay.date_sortie,
  date_sortie: "2027-01-09",
  nb_nuits: 1,
};
const gites = [
  { id: "g1", nom: "La Maison du Bois", prefixe_contrat: "MB", ordre: 1 },
  { id: "g2", nom: "La Grange", prefixe_contrat: "GR", ordre: 2, linked_gite_ids: ["g1"] },
];

const vite = process.env.MULTI_CALENDAR_TEST_URL ? null : await createServer({
  root,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
});
let browser;
try {
  await vite?.listen();
  const url = new URL("/multicalendrier?date=2026-12-28", process.env.MULTI_CALENDAR_TEST_URL ?? vite.resolvedUrls.local[0]);
  const engine = process.env.MULTI_CALENDAR_BROWSER === "webkit" ? webkit : chromium;
  browser = await engine.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 820 }, hasTouch: true, isMobile: true, locale: "fr-FR" });
  const errors = [];
  const calendarRequests = [];
  let canViewAmounts = true;
  let paymentRequests = 0;
  let received = 200;
  let newYearFailure = false;
  let distantDateFailure = false;
  page.setDefaultTimeout(10_000);
  await page.clock.setFixedTime(new Date("2026-12-13T12:00:00Z"));
  const mockApi = async (route) => {
    const requestUrl = new URL(route.request().url());
    switch (requestUrl.pathname) {
      case "/api/auth/session":
        return route.fulfill({ json: {
          required: true,
          authenticated: true,
          user: {
            id: "test",
            displayName: "Compte de test",
            status: "owner",
            roles: ["owner"],
            permissions: { isOwner: true, canViewAmounts, canWrite: true },
          },
        } });
      case "/api/installation/public-config":
        return route.fulfill({ json: {
          setupComplete: true,
          organization: { tradeName: "Gestion des séjours", publicDisplayName: "Gestion des séjours" },
          modules: { reservations: true },
        } });
      case "/api/reservations/calendar": {
        const month = Number(requestUrl.searchParams.get("startMonth"));
        const year = Number(requestUrl.searchParams.get("year"));
        const months = Number(requestUrl.searchParams.get("months"));
        const from = new Date(Date.UTC(year, month - 1, 1));
        const end = new Date(Date.UTC(year, month - 1 + months, 1));
        calendarRequests.push([year, month, months]);
        if ((newYearFailure && month === 12) || (distantDateFailure && year === 2028)) {
          return route.fulfill({ status: 503, json: { error: "Indisponible" } });
        }
        const reservations = [stay, nextStay].filter(({ date_entree, date_sortie }) =>
          from < Date.parse(date_sortie) && end > Date.parse(date_entree),
        );
        return route.fulfill({ json: { gites, reservations } });
      }
      case "/api/reservations/new-year":
        return route.fulfill({ json: { ...stay, gite: gites[0] } });
      case "/api/reservations/new-year/payments":
        paymentRequests++;
        return route.fulfill({ json: {
          managed: true, total: 600, received, remaining: 600 - received, deposit: 200,
          overpaid: 0, requires_review: false, entries: [],
        } });
      case "/api/school-holidays":
        return route.fulfill({ json: [{
          start: "2026-12-19", end: "2027-01-04", zone: requestUrl.searchParams.get("zone"), description: "Vacances de Noël",
        }] });
      default:
        return route.fulfill({ json: [] });
    }
  };
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", mockApi);

  await page.goto(url.toString());
  const scroll = page.locator(".multi-calendar-timeline__scroll");
  const dateInput = page.getByLabel("Aller à une date");
  const property = page.locator(".multi-calendar-property__name").first();
  const reservation = page.locator('[data-reservation-id="new-year"]');
  await property.waitFor();
  assert.equal(await page.locator(".multi-calendar-board").count(), 1);
  assert.equal(await dateInput.inputValue(), "2026-12-28");
  assert.equal(await reservation.count(), 1);
  assert.equal(await page.locator(".multi-calendar-stay--linked").count(), 2);
  assert.equal(await page.getByText("Zone A", { exact: true }).count(), 1);
  const initialScroll = await scroll.evaluate((element) => element.scrollLeft);
  const left = (await property.boundingBox()).x;
  assert.ok(Math.abs((await page.locator('[datetime="2026-12-28"]').boundingBox()).x - (left + (await property.boundingBox()).width)) < 1);

  // Cross the week, month and year boundaries in one movement, including a failed prefetch.
  newYearFailure = true;
  await scroll.evaluate((element, initial) => { element.scrollLeft = initial + 5.5 * 42; }, initialScroll);
  await page.getByRole("heading", { name: "janvier 2027" }).waitFor();
  await page.getByRole("button", { name: "Réessayer" }).waitFor();
  assert.equal(await dateInput.inputValue(), "2027-01-02");
  assert.equal(await reservation.count(), 1);
  assert.equal(await reservation.locator(".multi-calendar-stay__name").evaluate((name) =>
    document.elementFromPoint(name.getBoundingClientRect().left + 1, name.getBoundingClientRect().top + 1) === name,
  ), true, "Le nom du séjour doit rester lisible lorsque son arrivée est hors champ.");
  assert.ok(Math.abs((await property.boundingBox()).x - left) < 1);
  assert.equal(await scroll.evaluate((element) => element.scrollLeft), initialScroll + 5.5 * 42);
  await page.waitForURL(/date=2027-01-02$/);
  assert.equal(await scroll.evaluate((element) => element.scrollLeft), initialScroll + 5.5 * 42);

  newYearFailure = false;
  await page.getByRole("button", { name: "Réessayer" }).click();
  await page.getByRole("button", { name: "Réessayer" }).waitFor({ state: "hidden" });
  assert.ok(calendarRequests.some(([year, month, months]) => year === 2026 && month === 12 && months === 5));
  if (process.env.MULTI_CALENDAR_SCREENSHOT) {
    await page.screenshot({ path: process.env.MULTI_CALENDAR_SCREENSHOT });
  }

  await reservation.click({ position: { x: 220, y: 12 } });
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await scroll.evaluate((element) => element.scrollLeft), initialScroll + 5.5 * 42);

  await scroll.evaluate((element, initial) => { element.scrollLeft = initial - 118 * 42; }, initialScroll);
  await page.getByRole("heading", { name: "septembre 2026" }).waitFor();
  await page.getByRole("button", { name: /Réserver La Maison du Bois le mardi 1 septembre 2026/ }).waitFor({ state: "attached" });
  assert.ok(calendarRequests.some(([year, month]) => year === 2026 && month === 6));
  assert.ok(await page.locator(".multi-calendar-date").count() <= 49);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  distantDateFailure = true;
  await dateInput.fill("2028-07-14");
  await page.getByRole("heading", { name: "juillet 2028" }).waitFor();
  await page.getByRole("button", { name: "Réessayer" }).waitFor();
  const freeNight = page.getByRole("button", { name: /Réserver La Maison du Bois le vendredi 14 juillet 2028/ });
  assert.equal(await freeNight.count(), 0, "Les nuits non chargées ne doivent pas apparaître comme disponibles.");
  distantDateFailure = false;
  await page.getByRole("button", { name: "Réessayer" }).click();
  await freeNight.waitFor({ state: "attached" });
  await page.getByRole("button", { name: "Aujourd’hui", exact: true }).click();
  await page.waitForURL(/date=2026-12-13$/);
  await page.locator('.multi-calendar-date[aria-current="date"]').waitFor();
  assert.equal(await dateInput.inputValue(), "2026-12-13");
  await page.getByRole("region", { name: "décembre 2026", exact: true }).waitFor();

  if (engine === chromium) {
    const client = await page.context().newCDPSession(page);
    const bounds = await scroll.boundingBox();
    await client.send("Input.synthesizeScrollGesture", {
      x: bounds.x + bounds.width - 20,
      y: bounds.y + 75,
      xDistance: -126,
      gestureSourceType: "touch",
      preventFling: true,
    });
    await page.waitForFunction(() => document.querySelector('input[aria-label="Aller à une date"]').value > "2026-12-13");
  }
  const dateBeforeResize = await dateInput.inputValue();
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await scroll.count(), 1);
  assert.equal(await dateInput.inputValue(), dateBeforeResize);

  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "fr-FR", reducedMotion: "reduce" });
  desktop.setDefaultTimeout(10_000);
  desktop.on("pageerror", (error) => errors.push(error.message));
  await desktop.route("**/api/**", mockApi);
  await desktop.goto(url.toString());
  const desktopScroll = desktop.locator(".multi-calendar-timeline__scroll");
  const desktopProperty = desktop.locator(".multi-calendar-property__name").first();
  const desktopStay = desktop.locator('[data-reservation-id="new-year"]');
  await desktopProperty.waitFor();
  const desktopLeft = (await desktopProperty.boundingBox()).x;
  assert.ok(await desktop.locator(".multi-calendar-date").count() <= 70);

  const dateCenter = async (date) => {
    const { x, width } = await desktop.locator(`[datetime="${date}"]`).boundingBox();
    return x + width / 2;
  };
  const arrival = await dateCenter(stay.date_entree);
  const handover = await dateCenter(stay.date_sortie);
  const departure = await dateCenter(nextStay.date_sortie);
  const firstBounds = await desktopStay.boundingBox();
  const nextBounds = await desktop.locator('[data-reservation-id="following-stay"]').boundingBox();
  assert.ok(Math.abs(firstBounds.x - arrival - 2) < 1);
  assert.ok(Math.abs(firstBounds.x + firstBounds.width - handover + 2) < 1);
  assert.ok(Math.abs(nextBounds.x - handover - 2) < 1);
  assert.ok(Math.abs(nextBounds.x + nextBounds.width - departure + 2) < 1);
  assert.equal(firstBounds.y, nextBounds.y);
  const linkedBounds = await desktop.locator(".multi-calendar-stay--linked").first().boundingBox();
  assert.equal(linkedBounds.x, firstBounds.x);
  assert.equal(linkedBounds.width, firstBounds.width);
  const departureNight = desktop.getByRole("button", { name: "Réserver La Maison du Bois le samedi 9 janvier 2027" });
  assert.equal(await departureNight.evaluate((button) => {
    const { right, top, height } = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(right - 10, top + height / 2));
  }), true);

  const desktopDialog = desktop.getByRole("dialog", { name: "Réservation", exact: true });
  const closeCross = desktopDialog.locator(".contract-return-drawer__close");
  await desktopStay.click();
  await desktopDialog.getByRole("heading", { name: "Prix du séjour" }).waitFor();
  await closeCross.click();
  await desktopDialog.waitFor({ state: "hidden" });
  await desktop.waitForFunction(() => document.activeElement?.getAttribute("data-reservation-id") === "new-year");

  await desktopStay.click();
  const notes = desktopDialog.getByLabel(/^Notes/);
  await notes.fill("Modification à conserver ou à abandonner");
  await closeCross.click();
  const confirmation = desktopDialog.getByText("Des modifications ne sont pas enregistrées.", { exact: true });
  await confirmation.waitFor();
  assert.equal(await confirmation.evaluate((message) => document.activeElement === message), true);
  const confirmationBounds = await confirmation.boundingBox();
  const bodyBounds = await desktopDialog.locator(".reservation-details-drawer__body").boundingBox();
  assert.ok(confirmationBounds.y < bodyBounds.y);
  await desktopDialog.getByRole("button", { name: "Continuer l’édition" }).click();
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(await notes.inputValue(), "Modification à conserver ou à abandonner");
  await closeCross.click();
  await desktopDialog.getByRole("button", { name: "Abandonner les modifications" }).click();
  await desktopDialog.waitFor({ state: "hidden" });

  await desktopStay.hover();
  const preview = desktop.getByRole("tooltip");
  const progress = preview.getByRole("progressbar", { name: "Part du séjour réglée" });
  await progress.waitFor();
  assert.equal(await progress.getAttribute("aria-valuenow"), "33");
  assert.equal(await preview.getByText("Reste à payer", { exact: true }).count(), 1);
  assert.equal(await preview.getByText(/400\s€/).count(), 1);
  if (process.env.MULTI_CALENDAR_DESKTOP_SCREENSHOT) {
    await desktop.screenshot({ path: process.env.MULTI_CALENDAR_DESKTOP_SCREENSHOT });
  }
  await desktop.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  received = 600;
  const bounds = await desktopScroll.boundingBox();
  await desktop.mouse.move(bounds.x + bounds.width - 20, bounds.y + 75);
  await desktopStay.hover();
  await preview.getByText("Séjour réglé").waitFor();
  assert.equal(await progress.getAttribute("aria-valuenow"), "100");
  await desktop.mouse.move(bounds.x + bounds.width - 20, bounds.y + 75);
  await desktop.mouse.wheel(5.5 * 42, 0);
  await desktop.getByRole("heading", { name: "janvier 2027" }).waitFor();
  await desktop.waitForURL(/date=2027-01-02$/);
  assert.ok(Math.abs((await desktopProperty.boundingBox()).x - desktopLeft) < 1);
  await desktop.keyboard.down("Shift");
  await desktop.mouse.wheel(0, -5.5 * 42);
  await desktop.keyboard.up("Shift");
  await desktop.waitForURL(/date=2026-12-28$/);

  canViewAmounts = false;
  const previousPaymentRequests = paymentRequests;
  await desktop.reload();
  await desktopStay.hover();
  await preview.waitFor();
  assert.equal(await preview.locator(".multi-calendar-payment").count(), 0);
  assert.equal(paymentRequests, previousPaymentRequests);
  assert.deepEqual(errors, []);
  console.log("Multicalendrier OK (mobile, navigation, réservations, reprise après erreur et bureau)");
} finally {
  await browser?.close();
  await vite?.close();
}
