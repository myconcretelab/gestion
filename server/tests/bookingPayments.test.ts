import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { before, after, test, type TestContext } from "node:test";
import express from "express";
import nodemailer from "nodemailer";
import Stripe from "stripe";
import {
  computeTouristTax,
  createTouristTaxStayForSource,
  DEFAULT_TOURIST_TAX_COLLECTION,
} from "@contrats/shared";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "booking-payments-"));
const org = "booking-payment-test",
  otherOrg = "booking-payment-other";
let db: typeof import("../src/db/prisma.js");
let context: typeof import("../src/modules/organizations/context.js");
let service: typeof import("../src/modules/bookingPayments/service.js");
let contracts: typeof import("../src/modules/bookingPayments/contracts.js");
let provider: typeof import("../src/modules/bookingPayments/provider.js");
const inOrg = <T>(fn: () => T, organizationId = org) =>
  context.runWithOrganization(
    { organizationId, source: "test" },
    async () => await fn(),
  );
const withStripeEnvironment = async <T>(
  values: Record<string, string | undefined>,
  work: () => Promise<T>,
) => {
  const previous = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    return await work();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};
const liveEnvironment = {
  NODE_ENV: "production",
  BOOKING_STRIPE_MODE: "live",
  BOOKING_STRIPE_SECRET_KEY: "sk_live_fake_no_network",
  BOOKING_STRIPE_RETURN_URL:
    "https://gites.example.test/confirmation-reservation/",
};
const quote = {
  nb_nuits: 4,
  montant_hebergement: 300,
  total_options: 60,
  taxe_sejour: 0,
  total_global: 360,
  arrhes_theoriques: 90,
  nightly_breakdown: [],
  options_detail: {
    draps: 0,
    linge: 0,
    menage: 0,
    depart_tardif: 0,
    chiens: 60,
  },
  options_unit_prices: { chiens: 15 },
};
let sequence = 0;
const fixture = async (
  purpose: "deposit" | "full" = "deposit",
  pricing = quote,
) =>
  inOrg(async () => {
    const n = ++sequence;
    const date = new Date(Date.UTC(2040, 0, n * 8));
    const prepared = service.prepareBookingPayment(pricing as any, purpose);
    const request = await db.default.bookingRequest.create({
      data: {
        gite_id: "gite-payment-test",
        hote_nom: "Client fictif",
        date_entree: date,
        date_sortie: new Date(+date + 4 * 86400000),
        nb_nuits: 4,
        nb_adultes: 2,
        options: JSON.stringify({ chiens: { enabled: true, nb: 1 } }),
        pricing_snapshot: JSON.stringify(pricing),
        hold_expires_at: new Date(Date.now() + 34 * 60000),
        payment: { create: prepared.data },
      },
      include: { payment: true },
    });
    const session = {
      id: `cs_test_${request.id}`,
      object: "checkout.session",
      mode: "payment",
      livemode: false,
      metadata: {
        booking_payment_id: request.payment!.id,
        organization_id: org,
      },
      client_reference_id: request.payment!.id,
      payment_status: "paid",
      consent: { terms_of_service: "accepted", promotions: null },
      status: "complete",
      amount_total: request.payment!.amount_cents,
      currency: "eur",
      payment_intent: `pi_${request.id}`,
    } as Stripe.Checkout.Session;
    return { request, session, token: prepared.token };
  });

before(async () => {
  Object.assign(process.env, {
    NODE_ENV: "test",
    DATA_DIR: temp,
    DATABASE_URL: `file:${temp}/test.db`,
    DATABASE_URL_SQLITE: `file:${temp}/test.db`,
    SMTP_HOST: "",
    SMTP_FROM: "",
    BOOKING_STRIPE_MODE: "test",
    BOOKING_STRIPE_SECRET_KEY: "sk_test_fake_no_network",
    BOOKING_STRIPE_ACCOUNT_ID: "acct_fake",
    BOOKING_STRIPE_ORGANIZATION_ID: org,
    BOOKING_STRIPE_RETURN_URL: "http://gites.local/confirmation/",
    BOOKING_STRIPE_WEBHOOK_SECRET: "whsec_local_fixture",
  });
  fs.writeFileSync(`${temp}/test.db`, "");
  const serverRoot = process.cwd().endsWith("/server")
    ? process.cwd()
    : path.join(process.cwd(), "server");
  const result = spawnSync(
    process.execPath,
    ["scripts/prisma.mjs", "migrate", "deploy"],
    { cwd: serverRoot, env: process.env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  db = await import("../src/db/prisma.js");
  context = await import("../src/modules/organizations/context.js");
  service = await import("../src/modules/bookingPayments/service.js");
  contracts = await import("../src/modules/bookingPayments/contracts.js");
  provider = await import("../src/modules/bookingPayments/provider.js");
  await db.systemPrisma.organization.create({
    data: { id: org, slug: org, name: "Organisme de test" },
  });
  await inOrg(() =>
    db.default.gite.create({
      data: {
        id: "gite-payment-test",
        nom: "Gîte fictif",
        prefixe_contrat: "PAY",
        adresse_ligne1: "Test",
        capacite_max: 4,
        proprietaires_noms: "Test",
        proprietaires_adresse: "Test",
        telephones: "",
        taxe_sejour_par_personne_par_nuit: 0,
        iban: "",
        titulaire: "Test",
      },
    }),
  );
});

const mockPaymentMessaging = async (t: TestContext) => {
  const { env } = await import("../src/config/env.js");
  const mailer = await import("../src/services/mailer.js");
  const { smsMessageChannel } =
    await import("../src/services/messageChannels/sms.js");
  const jobs = await import("../src/modules/bookingPayments/sms.js");
  const previous = { host: env.SMTP_HOST, from: env.SMTP_FROM };
  const sent = {
    emails: [] as any[],
    sms: [] as { message: string; recipients?: string[] }[],
    smsError: null as Error | null,
  };
  env.SMTP_HOST = "smtp.example.test";
  env.SMTP_FROM = "owner@example.test";
  mailer.resetSmtpTransportForTests();
  t.after(() => {
    env.SMTP_HOST = previous.host;
    env.SMTP_FROM = previous.from;
    mailer.resetSmtpTransportForTests();
  });
  t.mock.method(
    nodemailer,
    "createTransport",
    () =>
      ({
        verify: async () => true,
        sendMail: async (message: any) => {
          sent.emails.push(message);
          return { accepted: [message.to], rejected: [], pending: [] };
        },
      }) as any,
  );
  t.mock.method(smsMessageChannel, "send", async (input) => {
    if (sent.smsError) throw sent.smsError;
    sent.sms.push(input);
    return {
      channel: "sms",
      sent_count: 1,
      skipped_reason: null,
      deliveries: [],
    };
  });
  return { sent, jobs };
};

test("Checkout affiche les mêmes CGV pour chaque gîte, quel que soit le réglage du contrat", async (t) => {
  const sessions: Stripe.Checkout.SessionCreateParams[] = [];
  t.mock.method(Stripe.StripeResource.prototype, "_makeRequest", async (
    method: string,
    path: string,
    params: Stripe.Checkout.SessionCreateParams,
  ) => {
    if (method === "GET" && path === "/v1/account") return { id: "acct_fake" };
    assert.equal(method, "POST");
    assert.equal(path, "/v1/checkout/sessions");
    sessions.push(params);
    return { id: "cs_test_terms_" + sessions.length, url: "https://checkout.stripe.com/c/pay/cs_test_terms" };
  });
  await withStripeEnvironment({ BOOKING_STRIPE_SECRET_KEY: "sk_test_terms_fixture" }, async () => {
    const giteId = "gite-payment-test";
    try {
      for (const contractRequired of [false, true]) {
        await inOrg(() => db.default.gite.update({
          where: { id: giteId },
          data: { booking_contract_required: contractRequired },
        }));
        for (const purpose of ["deposit", "full"] as const) {
          const { request, token } = await fixture(purpose);
          await inOrg(() => service.createBookingCheckout(request.id, token));
        }
      }
    } finally {
      await inOrg(() => db.default.gite.update({
        where: { id: giteId },
        data: { booking_contract_required: false },
      }));
    }
  });
  assert.equal(sessions.length, 4);
  const termsUrl = sessions[0].metadata?.booking_terms_url;
  assert.ok(typeof termsUrl === "string");
  const termsPath = new URL(termsUrl).pathname;
  assert.match(termsPath, /^\/conditions-de-location\/\d{4}-\d{2}-\d{2}\.html$/);
  const termsFile = new URL(`../../client/public${termsPath}`, import.meta.url);
  assert.match(fs.readFileSync(termsFile, "utf8"), /Conditions générales de location/);
  for (const session of sessions) {
    assert.equal(session.consent_collection?.terms_of_service, "required");
    assert.equal(session.metadata?.booking_terms_url, termsUrl);
    assert.ok(session.custom_text?.terms_of_service_acceptance);
    assert.ok(session.custom_text.terms_of_service_acceptance.message.includes(termsUrl));
  }
});

test("Une option sans contrat confirme après acceptation et, si nécessaire, après réception des arrhes", async () => {
  const guest = await import("../src/modules/bookingPayments/guestBooking.js");
  const create = (required: number) => inOrg(() => {
    const date = new Date(Date.UTC(2088, 0, ++sequence * 8));
    return db.default.bookingRequest.create({ data: {
      gite_id: "gite-payment-test",
      hote_nom: "Voyageur de test",
      date_entree: date,
      date_sortie: new Date(+date + 4 * 86_400_000),
      nb_nuits: 4,
      nb_adultes: 2,
      pricing_snapshot: JSON.stringify(quote),
      hold_expires_at: new Date(Date.now() + 3_600_000),
      guest_code: guest.newGuestBookingCode(),
      guest_terms_version: guest.BOOKING_TERMS_VERSION,
      required_deposit_cents: required,
    } });
  });

  const noDeposit = await create(0);
  await assert.rejects(inOrg(() => guest.acceptGuestBooking(noDeposit, "ancienne-version")), /conditions ont changé/);
  const approved = await inOrg(() => guest.acceptGuestBooking(noDeposit, guest.BOOKING_TERMS_VERSION));
  assert.equal(approved.status, "approved");
  const repeated = await inOrg(() => guest.acceptGuestBooking(noDeposit, guest.BOOKING_TERMS_VERSION));
  assert.equal(repeated.approved_reservation_id, approved.approved_reservation_id);

  const termsFirst = await create(9_000);
  assert.equal((await inOrg(() => guest.acceptGuestBooking(termsFirst, guest.BOOKING_TERMS_VERSION))).status, "pending");
  const paidSecond = await inOrg(() => guest.recordGuestOfflineDeposit(termsFirst, "transfer"));
  assert.equal(paidSecond.status, "approved");

  const depositFirst = await create(9_000);
  assert.equal((await inOrg(() => guest.recordGuestOfflineDeposit(depositFirst, "check"))).status, "pending");
  const acceptedSecond = await inOrg(() => guest.acceptGuestBooking(depositFirst, guest.BOOKING_TERMS_VERSION));
  assert.equal(acceptedSecond.status, "approved");
  const ledger = await inOrg(() => db.default.reservationRecordedPayment.findMany({
    where: { reservation_id: acceptedSecond.approved_reservation_id! },
  }));
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].amount_cents, 9_000);

  const expired = await create(0);
  await inOrg(() => db.default.bookingRequest.update({ where: { id: expired.id }, data: { hold_expires_at: new Date(0) } }));
  await assert.rejects(inOrg(() => guest.acceptGuestBooking(expired, guest.BOOKING_TERMS_VERSION)), /option a expiré/);
});

test("Le lien voyageur recueille le consentement et Stripe seul ne confirme pas une option avec contrat", async () => {
  const guest = await import("../src/modules/bookingPayments/guestBooking.js");
  const { guestBookingRouter } = await import("../src/modules/bookingPayments/guestBookingRoutes.js");
  const { request } = await fixture();
  const code = guest.newGuestBookingCode();
  await inOrg(() => db.default.bookingRequest.update({
    where: { id: request.id },
    data: { guest_code: code, guest_terms_version: guest.BOOKING_TERMS_VERSION },
  }));
  await inOrg(() => db.default.bookingPayment.delete({ where: { id: request.payment!.id } }));
  const app = express();
  app.use("/api/sejours", guestBookingRouter);
  const server = app.listen(0);
  const address = server.address() as import("node:net").AddressInfo;
  const url = `http://localhost:${address.port}/api/sejours/${code}`;
  try {
    const page = await fetch(url);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(await page.text(), /J’accepte les conditions/);
    const submit = (origin: string) => fetch(url + "/accept", {
      method: "POST",
      redirect: "manual",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ accepted: "yes", version: guest.BOOKING_TERMS_VERSION }),
    });
    assert.equal((await submit("https://autre-site.example.test")).status, 403);
    assert.equal((await submit(new URL(guest.guestBookingUrl(code)).origin)).status, 303);
    assert.match(await (await fetch(url)).text(), /Réservation confirmée/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  const contractOption = await fixture();
  await inOrg(async () => {
    await db.default.bookingRequest.update({
      where: { id: contractOption.request.id },
      data: { guest_code: guest.newGuestBookingCode(), status: "option", contract_required: true },
    });
    await db.default.bookingPayment.update({
      where: { id: contractOption.request.payment!.id }, data: { terms_required: false },
    });
    await db.default.contrat.create({ data: {
      gite_id: contractOption.request.gite_id,
      booking_request_id: contractOption.request.id,
      numero_contrat: "GUEST-PAY-031",
      locataire_nom: "Voyageur test",
      locataire_tel: "",
      locataire_adresse: "",
      date_debut: contractOption.request.date_entree,
      date_fin: contractOption.request.date_sortie,
      heure_arrivee: "17:00",
      heure_depart: "12:00",
      nb_adultes: 2,
      nb_enfants_2_17: 0,
      options: "{}",
      clauses: "{}",
      nb_nuits: 4,
      prix_par_nuit: 75,
      arrhes_montant: 90,
      arrhes_date_limite: contractOption.request.hold_expires_at,
      solde_montant: 270,
      caution_montant: 0,
      cheque_menage_montant: 0,
      pdf_path: "contract.pdf",
    } });
  });
  const result = await inOrg(() => service.applyVerifiedSession({ ...contractOption.session, consent: null }));
  assert.equal(result, "paid");
  const stillPending = await inOrg(() => db.default.bookingRequest.findUniqueOrThrow({
    where: { id: contractOption.request.id }, include: { contract: true },
  }));
  assert.equal(stillPending.approved_reservation_id, null);
  assert.equal(stillPending.contract?.statut_paiement_arrhes, "recu");
});

test("Stripe confirme uniquement une nouvelle session qui atteste l’acceptation des CGV", async () => {
  await inOrg(async () => {
    const withoutConsent = await fixture();
    assert.equal(await service.applyVerifiedSession({ ...withoutConsent.session, consent: null }), "requires_review");
    const pending = await db.default.bookingRequest.findUniqueOrThrow({
      where: { id: withoutConsent.request.id }, include: { payment: true },
    });
    assert.equal(pending.approved_reservation_id, null);
    assert.equal(pending.payment?.terms_accepted_at, null);
    assert.match(pending.payment?.review_reason ?? "", /conditions générales/);

    const accepted = await fixture();
    assert.equal(await service.applyVerifiedSession(accepted.session), "confirmed");
    const approved = await db.default.bookingRequest.findUniqueOrThrow({
      where: { id: accepted.request.id }, include: { payment: true },
    });
    assert.ok(approved.approved_reservation_id);
    assert.ok(approved.payment?.terms_accepted_at);
  });
});

test("SMS après paiement des arrhes ou de la totalité : texte configuré et un seul envoi", async (t) => {
  const { sent, jobs } = await mockPaymentMessaging(t);
  const templates =
    await import("../src/services/documentEmailTemplateSettings.js");
  await inOrg(async () => {
    const previous = templates.readDocumentEmailTemplateSettings();
    const settings = templates.buildDefaultDocumentEmailTemplateSettings();
    settings.bookingRequestApproved.smsBody =
      "Merci {{clientName}}, séjour confirmé : {{giteName}}, du {{dateEntree}} au {{dateSortie}}.";
    templates.writeDocumentEmailTemplateSettings(settings);
    t.after(() =>
      inOrg(() => templates.writeDocumentEmailTemplateSettings(previous)),
    );

    for (const purpose of ["deposit", "full"] as const) {
      const f = await fixture(purpose);
      await db.default.bookingRequest.update({
        where: { id: f.request.id },
        data: { telephone: "06 00 00 00 00", email: "client@example.test" },
      });
      assert.equal(await service.applyVerifiedSession(f.session), "confirmed");
      await Promise.all([
        service.deliverPaymentNotification(f.request.payment!.id),
        service.deliverPaymentNotification(f.request.payment!.id),
      ]);
      assert.equal(await service.applyVerifiedSession(f.session), "duplicate");
      await service.deliverPaymentNotification(f.request.payment!.id);
      assert.equal(
        await db.default.organizationJob.count({
          where: {
            type: "booking.sms.confirmation",
            idempotency_key: { contains: f.request.payment!.id },
          },
        }),
        1,
      );
      assert.equal(sent.sms.length, purpose === "deposit" ? 0 : 1);
      await Promise.all([
        jobs.runBookingSmsJobBatch(),
        jobs.runBookingSmsJobBatch(),
      ]);
      await jobs.runBookingSmsJobBatch();
      const message = sent.sms.at(-1)!;
      assert.deepEqual(message.recipients, ["06 00 00 00 00"]);
      assert.match(
        message.message,
        /^Merci Client fictif, séjour confirmé : Gîte fictif, du /,
      );
      assert.ok(
        message.message.includes(
          f.request.date_entree.toISOString().slice(0, 10),
        ),
      );
      assert.doesNotMatch(message.message, /{{/);
    }
    assert.equal(sent.sms.length, 2);
    assert.equal(sent.emails.length, 2);
  });
});

test("un échec OVH est réessayé sans renvoyer l’email de confirmation", async (t) => {
  const { sent, jobs } = await mockPaymentMessaging(t);
  await inOrg(async () => {
    const f = await fixture();
    await db.default.bookingRequest.update({
      where: { id: f.request.id },
      data: { telephone: "0600000000", email: "client@example.test" },
    });
    await service.applyVerifiedSession(f.session);
    await service.deliverPaymentNotification(f.request.payment!.id);
    sent.smsError = new Error("OVH indisponible pendant le test");
    const [failed] = await jobs.runBookingSmsJobBatch();
    assert.equal(failed.status, "retrying");
    assert.equal(sent.emails.length, 1);
    assert.equal(sent.sms.length, 0);
    const payment = await db.default.bookingPayment.findUniqueOrThrow({
      where: { id: f.request.payment!.id },
    });
    assert.ok(payment.notification_sent_at);
    assert.equal(payment.status, "paid");

    sent.smsError = null;
    await db.default.organizationJob.update({
      where: { id: failed.jobId },
      data: { run_at: new Date(0) },
    });
    await service.deliverPaymentNotification(payment.id);
    const [retried] = await jobs.runBookingSmsJobBatch();
    assert.equal(retried.status, "succeeded");
    assert.equal(sent.sms.length, 1);
    assert.equal(sent.emails.length, 1);
    assert.equal(
      await db.default.organizationJobAttempt.count({
        where: { job_id: failed.jobId },
      }),
      2,
    );
  });
});

test("aucun SMS sans téléphone, pour un paiement non confirmé ou après remboursement", async (t) => {
  const { sent, jobs } = await mockPaymentMessaging(t);
  await inOrg(async () => {
    for (const scenario of [
      "missing_phone",
      "unpaid",
      "requires_review",
      "refunded",
      "partially_refunded",
    ] as const) {
      const f = await fixture();
      await db.default.bookingRequest.update({
        where: { id: f.request.id },
        data: { telephone: scenario === "missing_phone" ? "  " : "0600000000" },
      });
      await service.applyVerifiedSession({
        ...f.session,
        ...(scenario === "unpaid" ? { payment_status: "unpaid" } : {}),
        ...(scenario === "requires_review" ? { amount_total: 100 } : {}),
      });
      if (scenario === "refunded" || scenario === "partially_refunded") {
        await db.default.bookingPayment.update({
          where: { id: f.request.payment!.id },
          data: {
            status: scenario,
            refunded_amount_cents: scenario === "refunded" ? 9000 : 100,
          },
        });
      }
      await service.deliverPaymentNotification(f.request.payment!.id);
      assert.equal(
        await db.default.organizationJob.count({
          where: {
            type: "booking.sms.confirmation",
            idempotency_key: { contains: f.request.payment!.id },
          },
        }),
        0,
        scenario,
      );
    }
    await jobs.runBookingSmsJobBatch();
    assert.equal(sent.sms.length, 0);
  });
});

test("une confirmation SMS en attente est ignorée si le paiement ou la demande devient obsolète", async (t) => {
  const { sent, jobs } = await mockPaymentMessaging(t);
  await inOrg(async () => {
    for (const scenario of [
      "refunded",
      "request_rejected",
      "phone_removed",
      "other_mode",
    ] as const) {
      const f = await fixture();
      await db.default.bookingRequest.update({
        where: { id: f.request.id },
        data: { telephone: "0600000000" },
      });
      await service.applyVerifiedSession(f.session);
      await service.deliverPaymentNotification(f.request.payment!.id);
      if (scenario === "refunded" || scenario === "other_mode") {
        await db.default.bookingPayment.update({
          where: { id: f.request.payment!.id },
          data:
            scenario === "refunded"
              ? { status: "refunded", refunded_amount_cents: 9000 }
              : { stripe_mode: "live" },
        });
      } else {
        await db.default.bookingRequest.update({
          where: { id: f.request.id },
          data:
            scenario === "request_rejected"
              ? { status: "rejected" }
              : { telephone: null },
        });
      }
      const [result] = await jobs.runBookingSmsJobBatch();
      assert.equal(result.status, "succeeded");
      assert.deepEqual(result.result, { skipped: "not_confirmed" });
    }
    assert.equal(sent.sms.length, 0);
  });
});

test("Telegram après paiement : reprise par destinataire sans renvoi des emails, puis remboursement", async () => {
  const telegram = await import("../src/services/telegramNotifications.js");
  const jobs = await import("../src/modules/bookingPayments/telegram.js");
  const { telegramMessageChannel } =
    await import("../src/services/messageChannels/telegram.js");
  const originalSend = telegramMessageChannel.send;
  const received: Array<{ chat: string; message: string }> = [];
  let failSecond = true;
  telegramMessageChannel.send = async (input) => {
    const chat = input.recipients![0];
    if (chat === "chat-b" && failSecond)
      throw new Error("Indisponibilité de test");
    received.push({ chat, message: input.message });
    return {
      channel: "telegram",
      sent_count: 1,
      skipped_reason: null,
      deliveries: [],
    };
  };
  try {
    await inOrg(async () => {
      telegram.writeTelegramNotificationConfig({
        ...telegram.buildDefaultTelegramNotificationConfig(),
        enabled: true,
        bot_token: "fake-no-network",
        chat_ids: ["chat-a", "chat-b"],
      });
      const f = await fixture();
      await service.applyVerifiedSession(f.session);
      await service.deliverPaymentNotification(f.request.payment!.id);
      await service.deliverPaymentNotification(f.request.payment!.id);
      const filter = { idempotency_key: { contains: f.request.payment!.id } };
      assert.equal(
        await db.default.organizationJob.count({ where: filter }),
        2,
      );
      await jobs.runBookingTelegramJobBatch();
      assert.equal(received.filter((r) => r.chat === "chat-a").length, 1);
      assert.equal(received.filter((r) => r.chat === "chat-b").length, 0);
      const payment = await db.default.bookingPayment.findUniqueOrThrow({
        where: { id: f.request.payment!.id },
      });
      assert.ok(payment.notification_sent_at);
      failSecond = false;
      await db.default.organizationJob.updateMany({
        where: { ...filter, status: "queued" },
        data: { run_at: new Date(0) },
      });
      await jobs.runBookingTelegramJobBatch();
      assert.equal(received.filter((r) => r.chat === "chat-a").length, 1);
      assert.equal(received.filter((r) => r.chat === "chat-b").length, 1);
      assert.match(received[0].message, /Arrhes reçues/);
      assert.match(received[0].message, /focus=/);
      await jobs.runBookingTelegramJobBatch();
      assert.equal(received.length, 2);
      await db.default.bookingPayment.update({
        where: { id: payment.id },
        data: {
          status: "refunded",
          refunded_amount_cents: 9000,
          notification_sent_at: null,
        },
      });
      await service.deliverPaymentNotification(payment.id);
      await jobs.runBookingTelegramJobBatch();
      assert.equal(received.length, 4);
      assert.match(received[2].message, /Remboursement enregistré/);
      assert.doesNotMatch(received[2].message, /Réservation confirmée/);
      const obsolete = await fixture("full");
      await service.applyVerifiedSession(obsolete.session);
      await service.deliverPaymentNotification(obsolete.request.payment!.id);
      await db.default.bookingPayment.update({
        where: { id: obsolete.request.payment!.id },
        data: { status: "refunded", refunded_amount_cents: 36000 },
      });
      await jobs.runBookingTelegramJobBatch();
      assert.equal(
        received.length,
        4,
        "une confirmation devenue obsolète ne doit pas être envoyée",
      );
      const config = telegram.readTelegramNotificationConfig();
      telegram.writeTelegramNotificationConfig({
        ...config,
        notify_booking_request_approved: false,
      });
      const count = await db.default.organizationJob.count({});
      await jobs.queueBookingPaymentTelegram({
        ...payment,
        id: "disabled-event",
      });
      assert.equal(await db.default.organizationJob.count({}), count);
    });
  } finally {
    telegramMessageChannel.send = originalSend;
    await inOrg(() =>
      telegram.writeTelegramNotificationConfig(
        telegram.buildDefaultTelegramNotificationConfig(),
      ),
    );
  }
});
test("une confirmation Stripe personnalisée envoie un e-mail propriétaire distinct du reçu voyageur", async (t) => {
  const { sent } = await mockPaymentMessaging(t);
  const { saveOwnerNotificationSettings, saveOwnerNotificationEmails } =
    await import("../src/services/ownerNotificationSettings.js");
  const { runOwnerNotificationBatch } =
    await import("../src/services/ownerNotifications.js");

  await inOrg(async () => {
    await saveOwnerNotificationSettings({
      rules: {
        booking_confirmed: { push: false, telegram: "off", email: true },
      },
      taskOverrides: {},
      cleaningScope: "selected",
    });
    await saveOwnerNotificationEmails(["proprietaire@example.test"]);
    const f = await fixture();
    await db.default.bookingRequest.update({
      where: { id: f.request.id },
      data: { email: "voyageur@example.test" },
    });
    await service.applyVerifiedSession(f.session);
    await service.deliverPaymentNotification(f.request.payment!.id);
    await service.deliverPaymentNotification(f.request.payment!.id);
  });
  try {
    assert.deepEqual(
      sent.emails.map(({ to }) => to),
      ["voyageur@example.test"],
    );
    const [delivery] = await runOwnerNotificationBatch();
    assert.equal(delivery.status, "succeeded");
    await runOwnerNotificationBatch();
    assert.deepEqual(
      sent.emails.map(({ to }) => to),
      ["voyageur@example.test", "proprietaire@example.test"],
    );
  } finally {
    await inOrg(async () => {
      await saveOwnerNotificationSettings({
        rules: {},
        taskOverrides: {},
        cleaningScope: "selected",
      });
      await saveOwnerNotificationEmails([]);
    });
  }
});
test("les échéances choisies sont mises en file une seule fois sans module Telegram", async (t) => {
  const { sent } = await mockPaymentMessaging(t);
  const { env } = await import("../src/config/env.js");
  const { saveOwnerNotificationSettings, saveOwnerNotificationEmails } =
    await import("../src/services/ownerNotificationSettings.js");
  const { runOwnerNotificationBatch } =
    await import("../src/services/ownerNotifications.js");
  const { runOwnerDeadlineNotifications } =
    await import("../src/services/telegramDeadlineNotifications.js");
  const previousScheduler = env.MULTITENANT_AUTOMATION_ENABLED;
  env.MULTITENANT_AUTOMATION_ENABLED = false;
  const now = new Date("2026-11-19T09:00:00Z");
  try {
    await inOrg(async () => {
      await db.default.contrat.create({
        data: {
          numero_contrat: "SIGNED-OVERDUE",
          gite_id: "gite-payment-test",
          date_envoi_email: new Date("2026-11-01"),
          arrhes_date_limite: new Date("2026-11-15"),
          locataire_nom: "Client fictif",
          locataire_adresse: "",
          locataire_tel: "",
          nb_adultes: 2,
          nb_enfants_2_17: 0,
          nb_nuits: 3,
          prix_par_nuit: 100,
          date_debut: new Date("2026-12-01"),
          date_fin: new Date("2026-12-04"),
          heure_arrivee: "17:00",
          heure_depart: "11:00",
          arrhes_montant: 100,
          solde_montant: 200,
          caution_montant: 0,
          cheque_menage_montant: 0,
          options: "{}",
          clauses: "{}",
          pdf_path: "test.pdf",
        },
      });
      assert.equal((await runOwnerDeadlineNotifications(now)).sent_count, 0);
      await saveOwnerNotificationEmails(["proprietaire@example.test"]);
      await saveOwnerNotificationSettings({
        rules: { contract_overdue: { email: true } },
        taskOverrides: {},
        cleaningScope: "selected",
      });
      assert.equal((await runOwnerDeadlineNotifications(now)).sent_count, 1);
      assert.equal((await runOwnerDeadlineNotifications(now)).sent_count, 0);
    });
    await runOwnerNotificationBatch();
    assert.deepEqual(
      sent.emails.map(({ to }) => to),
      ["proprietaire@example.test"],
    );
    assert.match(sent.emails[0].text, /SIGNED-OVERDUE/);
  } finally {
    env.MULTITENANT_AUTOMATION_ENABLED = previousScheduler;
    await inOrg(async () => {
      await saveOwnerNotificationSettings({
        rules: {},
        taskOverrides: {},
        cleaningScope: "selected",
      });
      await saveOwnerNotificationEmails([]);
    });
  }
});
after(async () => {
  await db?.systemPrisma.$disconnect();
  fs.rmSync(temp, { recursive: true, force: true });
});

test("les arrhes gardent le calcul du gîte ; la totalité inclut toutes les options", () => {
  assert.deepEqual(service.paymentAmounts(quote as any, "deposit"), {
    amount: 9000,
    total: 36000,
  });
  assert.deepEqual(service.paymentAmounts(quote as any, "full"), {
    amount: 36000,
    total: 36000,
  });
  assert.throws(() =>
    service.paymentAmounts(
      { ...quote, arrhes_theoriques: 0 } as any,
      "deposit",
    ),
  );
  assert.throws(() =>
    service.paymentAmounts(
      { ...quote, arrhes_theoriques: 400 } as any,
      "deposit",
    ),
  );
  assert.throws(() => service.cents(NaN));
});
test("mode explicite par environnement : clés cohérentes, réel réservé à la production HTTPS avec webhook", async () => {
  assert.equal(await inOrg(() => provider.bookingPaymentsEnabled()), true);
  assert.equal(
    await inOrg(() => provider.bookingPaymentsEnabled(), otherOrg),
    false,
  );
  const cases: [
    string,
    Record<string, string | undefined>,
    "test" | "live" | null,
  ][] = [
    ["absence de choix : test", { BOOKING_STRIPE_MODE: undefined }, "test"],
    [
      "le mode SaaS ne choisit pas celui des séjours",
      { STRIPE_MODE: "live", BOOKING_STRIPE_MODE: undefined },
      "test",
    ],
    [
      "clé réelle seule refusée",
      { BOOKING_STRIPE_SECRET_KEY: "sk_live_fake" },
      null,
    ],
    ["choix invalide refusé", { BOOKING_STRIPE_MODE: "automatic" }, null],
    [
      "réel refusé en développement",
      { ...liveEnvironment, NODE_ENV: "development" },
      null,
    ],
    [
      "production de test possible",
      {
        NODE_ENV: "production",
        BOOKING_STRIPE_RETURN_URL: liveEnvironment.BOOKING_STRIPE_RETURN_URL,
      },
      "test",
    ],
    [
      "production ne bascule pas automatiquement en réel",
      { ...liveEnvironment, BOOKING_STRIPE_MODE: undefined },
      null,
    ],
    ["réel explicitement configuré", liveEnvironment, "live"],
    [
      "clé restreinte de test acceptée",
      { BOOKING_STRIPE_SECRET_KEY: "rk_test_fake_no_network" },
      "test",
    ],
    [
      "clé restreinte réelle explicitement configurée",
      {
        ...liveEnvironment,
        BOOKING_STRIPE_SECRET_KEY: "rk_live_fake_no_network",
      },
      "live",
    ],
    [
      "clé restreinte réelle refusée en développement",
      {
        ...liveEnvironment,
        NODE_ENV: "development",
        BOOKING_STRIPE_SECRET_KEY: "rk_live_fake_no_network",
      },
      null,
    ],
    [
      "clé restreinte réelle refusée en mode test",
      { BOOKING_STRIPE_SECRET_KEY: "rk_live_fake_no_network" },
      null,
    ],
    [
      "clé restreinte de test refusée en réel",
      {
        ...liveEnvironment,
        BOOKING_STRIPE_SECRET_KEY: "rk_test_fake_no_network",
      },
      null,
    ],
    [
      "clé publique refusée",
      {
        ...liveEnvironment,
        BOOKING_STRIPE_SECRET_KEY: "pk_live_fake_no_network",
      },
      null,
    ],
    [
      "réel avec clé de test refusé",
      { ...liveEnvironment, BOOKING_STRIPE_SECRET_KEY: "sk_test_fake" },
      null,
    ],
    [
      "réel sans webhook refusé",
      { ...liveEnvironment, BOOKING_STRIPE_WEBHOOK_SECRET: "" },
      null,
    ],
    [
      "production test sans webhook refusée",
      {
        NODE_ENV: "production",
        BOOKING_STRIPE_WEBHOOK_SECRET: "",
        BOOKING_STRIPE_RETURN_URL: liveEnvironment.BOOKING_STRIPE_RETURN_URL,
      },
      null,
    ],
    [
      "réel sans HTTPS refusé",
      {
        ...liveEnvironment,
        BOOKING_STRIPE_RETURN_URL: "http://gites.example.test/confirmation/",
      },
      null,
    ],
    [
      "réel vers Local refusé",
      {
        ...liveEnvironment,
        BOOKING_STRIPE_RETURN_URL: "https://gites.local/confirmation/",
      },
      null,
    ],
    [
      "réel vers localhost refusé",
      {
        ...liveEnvironment,
        BOOKING_STRIPE_RETURN_URL: "https://localhost/confirmation/",
      },
      null,
    ],
  ];
  for (const [name, values, expected] of cases) {
    await withStripeEnvironment(values, async () => {
      const config = provider.bookingStripeConfig();
      assert.equal(config?.mode ?? null, expected, name);
      assert.equal(
        await inOrg(() => provider.bookingPaymentsEnabled()),
        expected !== null,
        name,
      );
      if (config) assert.equal(config.livemode, expected === "live", name);
    });
  }
});
test("paiement des arrhes : une seule réservation, options conservées, contrat déjà renseigné", async () => {
  const f = await fixture();
  await inOrg(async () => {
    assert.equal(await service.applyVerifiedSession(f.session), "confirmed");
    assert.equal(await service.applyVerifiedSession(f.session), "duplicate");
    const request = await db.default.bookingRequest.findUniqueOrThrow({
      where: { id: f.request.id },
    });
    assert.equal(request.status, "approved");
    const reservation = await db.default.reservation.findUniqueOrThrow({
      where: { id: request.approved_reservation_id! },
    });
    assert.equal(reservation.prix_total, 300);
    assert.equal(reservation.frais_optionnels_montant, 60);
    assert.equal(JSON.parse(reservation.options).chiens.nb, 1);
    assert.equal(
      await db.default.reservation.count({
        where: { origin_reference: f.request.id },
      }),
      1,
    );
    const tracking = await contracts.contractStripeTracking(reservation.id, {
      giteId: request.gite_id,
      dateDebut: request.date_entree,
      dateFin: request.date_sortie,
      total: 360,
      arrhes: 90,
    });
    assert.equal(tracking.statut_paiement_arrhes, "recu");
    assert.equal(tracking.statut_paiement_solde, "non_regle");
    assert.equal(tracking.mode_paiement_arrhes, "Stripe");
    const summary = await contracts.reservationPaymentPrefill(reservation.id);
    assert.equal(summary!.amount_paid, 90);
    assert.equal(summary!.remaining, 270);
    assert.equal(summary!.purpose, "deposit");
    assert.equal(summary!.request_id, request.id);
    const { default: reservationRouter } =
      await import("../src/routes/reservations.js");
    const route = (reservationRouter as any).stack.find(
      (layer: any) => layer.route?.path === "/:id" && layer.route.methods.get,
    );
    let result: any;
    await route.route.stack[0].handle(
      { params: { id: reservation.id } },
      {
        json(value: any) {
          result = value;
        },
      },
      (error: unknown) => {
        throw error;
      },
    );
    assert.equal(result.online_payment.amount_paid, 90);
    assert.equal(result.online_payment.remaining, 270);
    assert.doesNotMatch(
      JSON.stringify(result.online_payment),
      /access_token|stripe_session|stripe_payment_intent/,
    );
    const { redactMonetaryValues } =
      await import("../src/services/accessControl.js");
    assert.deepEqual((redactMonetaryValues(result) as any).online_payment, {});
    assert.equal(
      await inOrg(
        () => contracts.reservationPaymentPrefill(reservation.id),
        otherOrg,
      ),
      null,
    );

    await assert.rejects(
      () =>
        contracts.contractStripeTracking(reservation.id, {
          giteId: request.gite_id,
          dateDebut: request.date_entree,
          dateFin: request.date_sortie,
          total: 400,
          arrhes: 90,
        }),
      /déjà été payée/,
    );
    assert.equal(
      await db
        .getTenantPrisma(otherOrg)
        .bookingPayment.findUnique({ where: { id: f.request.payment!.id } }),
      null,
    );
    await assert.rejects(
      () => service.publicPaymentStatus(f.request.payment!.id, "x".repeat(43)),
      /introuvable/,
    );
    const returned = await service.publicPaymentStatus(
      f.request.payment!.id,
      f.token,
    );
    assert.equal(returned.confirmed, true);
    assert.equal(returned.confirmation?.gite.name, "Gîte fictif");
    assert.equal(returned.confirmation?.stay.nights, 4);
    assert.match(
      returned.confirmation!.options[0],
      /Chiens : 15.*× 4 nuits = 60/,
    );
    assert.match(returned.confirmation!.message.text, /90,00/);
    assert.match(returned.confirmation!.message.text, /270,00/);
    assert.doesNotMatch(
      JSON.stringify(returned),
      /access_token|stripe_session|stripe_payment_intent|sk_test/,
    );
    await assert.rejects(
      () =>
        inOrg(
          () => service.publicPaymentStatus(f.request.payment!.id, f.token),
          otherOrg,
        ),
      /introuvable/,
    );
  });
});
test("paiement complet : le solde du contrat est marqué réglé", async () => {
  const f = await fixture("full");
  await inOrg(async () => {
    assert.equal(await service.applyVerifiedSession(f.session), "confirmed");
    const request = await db.default.bookingRequest.findUniqueOrThrow({
      where: { id: f.request.id },
    });
    const tracking = await contracts.contractStripeTracking(
      request.approved_reservation_id,
      {
        giteId: request.gite_id,
        dateDebut: request.date_entree,
        dateFin: request.date_sortie,
        total: 360,
        arrhes: 90,
      },
    );
    assert.equal(tracking.statut_paiement_solde, "regle");
    const summary = await contracts.reservationPaymentPrefill(
      request.approved_reservation_id!,
    );
    assert.equal(summary!.amount_paid, 360);
    assert.equal(summary!.remaining, 0);
    assert.equal(summary!.purpose, "full");
    const returned = await service.publicPaymentStatus(
      f.request.payment!.id,
      f.token,
    );
    assert.equal(returned.remaining, 0);
    assert.equal(returned.confirmed, true);
    assert.ok(returned.confirmation);
  });
});
test("webhook non payé, réel, autre organisme ou référence différente : aucune confirmation", async () => {
  const f = await fixture();
  await inOrg(async () => {
    for (const delta of [
      { payment_status: "unpaid" },
      { livemode: true },
      { client_reference_id: "other" },
      { metadata: { ...f.session.metadata, organization_id: otherOrg } },
    ])
      await service.applyVerifiedSession({ ...f.session, ...delta } as any);
    assert.equal(
      (
        await db.default.bookingRequest.findUniqueOrThrow({
          where: { id: f.request.id },
        })
      ).status,
      "pending",
    );
  });
});
test("montant ou devise incorrects : argent conservé dans le suivi, aucune réservation automatique", async () => {
  for (const delta of [{ amount_total: 100 }, { currency: "usd" }]) {
    const f = await fixture();
    await inOrg(async () => {
      assert.equal(
        await service.applyVerifiedSession({ ...f.session, ...delta } as any),
        "requires_review",
      );
      const payment = await db.default.bookingPayment.findUniqueOrThrow({
        where: { id: f.request.payment!.id },
      });
      assert.ok(payment.paid_at);
      assert.ok(payment.review_reason);
      const returned = await service.publicPaymentStatus(payment.id, f.token);
      assert.equal(returned.confirmed, false);
      assert.equal("confirmation" in returned, false);
      assert.equal(
        (
          await db.default.bookingRequest.findUniqueOrThrow({
            where: { id: f.request.id },
          })
        ).approved_reservation_id,
        null,
      );
    });
  }
});
test("paiement tardif : dates libres confirmées, dates réattribuées signalées sans double réservation", async () => {
  for (const conflict of [false, true]) {
    const f = await fixture();
    await inOrg(async () => {
      await db.default.bookingRequest.update({
        where: { id: f.request.id },
        data: { status: "expired" },
      });
      if (conflict)
        await db.default.bookingRequest.create({
          data: {
            ...Object.fromEntries(
              Object.entries(f.request).filter(
                ([key]) =>
                  !["id", "payment", "createdAt", "updatedAt"].includes(key),
              ),
            ),
            status: "pending",
          } as any,
        });
      assert.equal(
        await service.applyVerifiedSession(f.session),
        conflict ? "requires_review" : "confirmed",
      );
    });
  }
});
test("livraisons concurrentes puis répétées : une seule allocation du séjour", async () => {
  const f = await fixture();
  await inOrg(async () => {
    await Promise.allSettled([
      service.applyVerifiedSession(f.session),
      service.applyVerifiedSession(f.session),
    ]);
    await service.applyVerifiedSession(f.session);
    assert.equal(
      await db.default.reservation.count({
        where: { origin_reference: f.request.id },
      }),
      1,
    );
  });
});
test("expiration répétée ne déconfirme jamais un paiement reçu", async () => {
  const f = await fixture();
  await inOrg(async () => {
    await service.applyVerifiedSession({
      ...f.session,
      status: "expired",
      payment_status: "unpaid",
    });
    assert.equal(
      (
        await db.default.bookingRequest.findUniqueOrThrow({
          where: { id: f.request.id },
        })
      ).status,
      "expired",
    );
    await service.applyVerifiedSession(f.session);
    await service.applyVerifiedSession({
      ...f.session,
      status: "expired",
      payment_status: "unpaid",
    });
    assert.equal(
      (
        await db.default.bookingRequest.findUniqueOrThrow({
          where: { id: f.request.id },
        })
      ).status,
      "approved",
    );
  });
});
test("webhook HTTP : signature obligatoire, corps brut et remboursement idempotent", async () => {
  const { bookingStripeWebhook } =
    await import("../src/modules/bookingPayments/routes.js");
  const app = express();
  app.post(
    "/hook",
    express.raw({ type: "application/json" }),
    bookingStripeWebhook,
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}/hook`;
  const stripe = new Stripe("sk_test_fake");
  const f = await fixture("full");
  const post = async (
    type: string,
    data: unknown,
    valid = true,
    livemode = false,
    account?: string,
  ) => {
    const payload = JSON.stringify({
      id: crypto.randomUUID(),
      type,
      livemode,
      ...(account ? { account } : {}),
      data: { object: data },
    });
    return fetch(origin, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": valid
          ? stripe.webhooks.generateTestHeaderString({
              payload,
              secret: process.env.BOOKING_STRIPE_WEBHOOK_SECRET!,
            })
          : "bad",
      },
      body: payload,
    });
  };
  try {
    assert.equal(
      (await post("checkout.session.completed", f.session, false)).status,
      400,
    );
    assert.equal(
      (await post("checkout.session.completed", f.session)).status,
      200,
    );
    const refund = {
      payment_intent: f.session.payment_intent,
      amount_refunded: 36000,
      refunded: true,
    };
    assert.equal((await post("charge.refunded", refund)).status, 200);
    assert.equal(
      (
        await post("charge.refunded", {
          ...refund,
          amount_refunded: 100,
          refunded: false,
        })
      ).status,
      200,
    );
    await inOrg(async () => {
      const payment = await db.default.bookingPayment.findUniqueOrThrow({
        where: { id: f.request.payment!.id },
      });
      assert.equal(payment.status, "refunded");
      assert.equal(payment.refunded_amount_cents, 36000);
      const request = await db.default.bookingRequest.findUniqueOrThrow({
        where: { id: f.request.id },
      });
      const tracking = await contracts.contractStripeTracking(
        request.approved_reservation_id,
        {
          giteId: request.gite_id,
          dateDebut: request.date_entree,
          dateFin: request.date_sortie,
          total: 360,
          arrhes: 90,
        },
      );
      assert.equal(tracking.statut_paiement_arrhes, "non_recu");
      assert.equal(tracking.statut_paiement_solde, "non_regle");
      const summary = await contracts.reservationPaymentPrefill(
        request.approved_reservation_id!,
      );
      assert.equal(summary!.amount_paid, 0);
      assert.equal(summary!.remaining, 360);
      assert.equal(summary!.refunded_amount, 360);
    });
    const earlyRefund = await fixture("full");
    assert.equal(
      (
        await post("charge.refunded", {
          payment_intent: earlyRefund.session.payment_intent,
          metadata: { booking_payment_id: earlyRefund.request.payment!.id },
          amount_refunded: 36000,
          refunded: true,
        })
      ).status,
      200,
    );
    assert.equal(
      (await post("checkout.session.completed", earlyRefund.session)).status,
      200,
    );
    await inOrg(async () => {
      const payment = await db.default.bookingPayment.findUniqueOrThrow({
        where: { id: earlyRefund.request.payment!.id },
      });
      assert.equal(payment.status, "requires_review");
      assert.equal(payment.refunded_amount_cents, 36000);
      assert.equal(
        (
          await db.default.bookingRequest.findUniqueOrThrow({
            where: { id: earlyRefund.request.id },
          })
        ).approved_reservation_id,
        null,
      );
    });
    const sandboxPending = await fixture();
    await withStripeEnvironment(liveEnvironment, async () => {
      const f = await fixture("full");
      const session = {
        ...f.session,
        id: "cs_live_" + f.request.id,
        livemode: true,
      };
      assert.equal(
        (await post("checkout.session.completed", session)).status,
        400,
      );
      assert.equal(
        (
          await post(
            "checkout.session.completed",
            session,
            true,
            true,
            "acct_other",
          )
        ).status,
        400,
      );
      assert.equal(
        (await post("checkout.session.completed", session, false, true)).status,
        400,
      );
      assert.equal(
        (await post("checkout.session.completed", f.session, true, true))
          .status,
        200,
      );
      await inOrg(async () => {
        assert.equal(
          (
            await db.default.bookingRequest.findUniqueOrThrow({
              where: { id: f.request.id },
            })
          ).status,
          "pending",
        );
        assert.equal(
          await service.applyVerifiedSession({
            ...sandboxPending.session,
            livemode: true,
          }),
          "ignored",
        );
      });
      assert.equal(
        (
          await post(
            "charge.refunded",
            {
              payment_intent: sandboxPending.session.payment_intent,
              metadata: {
                booking_payment_id: sandboxPending.request.payment!.id,
              },
              amount_refunded: 9000,
              refunded: true,
            },
            true,
            true,
          )
        ).status,
        200,
      );
      await inOrg(async () => {
        const payment = await db.default.bookingPayment.findUniqueOrThrow({
          where: { id: sandboxPending.request.payment!.id },
        });
        assert.equal(payment.refunded_amount_cents, 0);
      });
      assert.equal(
        (await post("checkout.session.completed", session, true, true)).status,
        200,
      );
      assert.equal(
        (
          await post(
            "charge.refunded",
            {
              payment_intent: session.payment_intent,
              amount_refunded: 36000,
              refunded: true,
            },
            true,
            true,
          )
        ).status,
        200,
      );
      await inOrg(async () => {
        const payment = await db.default.bookingPayment.findUniqueOrThrow({
          where: { id: f.request.payment!.id },
        });
        assert.equal(payment.stripe_mode, "live");
        assert.equal(payment.status, "refunded");
        assert.equal(payment.refunded_amount_cents, 36000);
      });
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("arrhes Booked puis solde par lien : registre unique et contrat entièrement réglé", async () => {
  const f = await fixture();
  await inOrg(async () => {
    await service.applyVerifiedSession(f.session);
    const request = await db.default.bookingRequest.findUniqueOrThrow({
      where: { id: f.request.id },
    });
    const { createReservationPaymentLink } =
      await import("../src/modules/bookingPayments/reservationLinks.js");
    const link = await createReservationPaymentLink(
      request.approved_reservation_id!,
      "balance",
    );
    assert.equal(link.amount, 270);
    const row = await db.default.reservationPaymentLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    const receipt = await db.default.bookingPayment.create({
      data: {
        reservation_id: request.approved_reservation_id!,
        payment_link_id: row.id,
        purpose: "balance",
        amount_cents: 27000,
        total_cents: 36000,
        access_token_hash: crypto.randomBytes(32).toString("hex"),
        expires_at: new Date(),
        status: "pending",
      },
    });
    await service.applyVerifiedSession({
      ...f.session,
      id: "cs_test_balance_" + receipt.id,
      metadata: { organization_id: org, booking_payment_id: receipt.id },
      client_reference_id: receipt.id,
      payment_intent: "pi_balance_" + receipt.id,
      amount_total: 27000,
    });
    const summary = await contracts.reservationPaymentPrefill(
      request.approved_reservation_id!,
    );
    assert.equal(summary!.amount_paid, 360);
    assert.equal(summary!.remaining, 0);
    assert.equal(summary!.request_id, request.id);
    assert.equal(
      (
        await contracts.contractStripeTracking(
          request.approved_reservation_id,
          {
            giteId: request.gite_id,
            dateDebut: request.date_entree,
            dateFin: request.date_sortie,
            total: 360,
            arrhes: 90,
          },
        )
      ).statut_paiement_solde,
      "regle",
    );
  });
});

test("production réelle simulée : arrhes et totalité, liens et affichage du mode, aucun appel Stripe", async () => {
  const { publicReservationPaymentRouter } =
    await import("../src/modules/bookingPayments/linkRoutes.js");
  const { default: bookedRouter } = await import("../src/routes/booked.js");
  const { createReservationPaymentLink, paymentLinkChoices } =
    await import("../src/modules/bookingPayments/reservationLinks.js");
  const app = express();
  app.use((req, res, next) => {
    void inOrg(async () => next());
  });
  app.use("/p", publicReservationPaymentRouter);
  app.use("/booked", bookedRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    await withStripeEnvironment(liveEnvironment, async () => {
      const configResponse = await fetch(
        origin + "/booked/gites/gite-payment-test/config",
      );
      assert.equal(configResponse.status, 200);
      assert.deepEqual((await configResponse.json()).payments, {
        online: true,
        mode: "live",
      });
      for (const purpose of ["deposit", "full"] as const) {
        const f = await fixture(purpose);
        const liveSession = {
          ...f.session,
          id: "cs_live_" + f.request.id,
          livemode: true,
        };
        await inOrg(async () => {
          assert.equal(
            await service.applyVerifiedSession(f.session),
            "ignored",
          );
          assert.equal(
            await service.applyVerifiedSession(liveSession),
            "confirmed",
          );
          assert.equal(
            await service.applyVerifiedSession(liveSession),
            "duplicate",
          );
          const request = await db.default.bookingRequest.findUniqueOrThrow({
            where: { id: f.request.id },
          });
          const choices = await paymentLinkChoices(
            request.approved_reservation_id!,
          );
          assert.equal(choices.mode, "live");
          assert.equal(choices.received, purpose === "deposit" ? 90 : 360);
          assert.equal(choices.balance_due, purpose === "deposit" ? 270 : 0);
          const status = await service.publicPaymentStatus(
            f.request.payment!.id,
            f.token,
          );
          assert.equal(status.confirmed, true);
          if (purpose === "deposit") {
            const link = await createReservationPaymentLink(
              request.approved_reservation_id!,
              "balance",
            );
            const code = new URL(link.url).pathname.split("/").at(-1);
            const page = await fetch(origin + "/p/" + code);
            assert.equal(page.status, 200);
            assert.doesNotMatch(
              await page.text(),
              /Mode test Stripe|aucun paiement réel/,
            );
            await withStripeEnvironment(
              {
                BOOKING_STRIPE_MODE: "test",
                BOOKING_STRIPE_SECRET_KEY: "sk_test_fake_no_network",
              },
              async () => {
                const page = await fetch(origin + "/p/" + code);
                assert.equal(page.status, 410);
                assert.doesNotMatch(
                  await page.text(),
                  /Payer par carte avec Stripe/,
                );
                await assert.rejects(
                  inOrg(() =>
                    service.publicPaymentStatus(f.request.payment!.id, f.token),
                  ),
                  /Paiement introuvable/,
                );
              },
            );
          }
        });
      }
    });
    const response = await fetch(
      origin + "/booked/gites/gite-payment-test/config",
    );
    assert.deepEqual((await response.json()).payments, {
      online: true,
      mode: "test",
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("un paiement complet du formulaire conserve la ventilation du devis Stripe", async () => {
  const tourist_tax = createTouristTaxStayForSource(
    {
      version: 1,
      classified: true,
      stars: 2,
      included: false,
      fixed_rate: 0.75,
      percentage: 0,
      cap: 4,
      additional_percentage: 0,
      accommodation_vat_rate: 0,
      authority: "Test",
      effective_from: "2039-01-01",
    },
    "Direct",
    DEFAULT_TOURIST_TAX_COLLECTION,
  );
  const tourist_tax_result = computeTouristTax({
    stay: tourist_tax,
    nights: 4,
    adults: 2,
    children: 0,
    accommodation: 300,
    start: "2040-01-01",
  });
  const pricing = {
    ...quote,
    total_global: 366,
    tourist_tax,
    tourist_tax_result,
  };
  const full = await fixture("full", pricing);
  const deposit = await fixture("deposit", pricing);
  assert.equal(deposit.request.payment!.quoted_tourist_tax_cents, 0);
  assert.equal(full.request.payment!.quoted_tourist_tax_cents, 600);
  const { checkoutStayLines } =
    await import("../src/modules/bookingPayments/touristTax.js");
  const lines = checkoutStayLines(
    full.session.amount_total!,
    600,
    "Séjour",
    "Quatre nuits",
  );
  assert.deepEqual(
    lines.map((row) => row.price_data?.unit_amount),
    [36000, 600],
  );
  await inOrg(async () => {
    assert.equal(await service.applyVerifiedSession(full.session), "confirmed");
    const request = await db.default.bookingRequest.findUniqueOrThrow({
      where: { id: full.request.id },
    });
    const ledger = await import("../src/modules/reservationPayments/ledger.js");
    const tracking = await ledger.getReservationPaymentTracking(
      request.approved_reservation_id!,
    );
    assert.equal(tracking.received, 366);
    assert.equal(tracking.entries[0].tourist_tax?.amountCents, 600);
    assert.equal(tracking.entries[0].tourist_tax_stale, false);
  });
});

test("une ancienne demande reprend le mode du gîte puis conserve son option jusqu’à confirmation", async () => {
  const { default: requestsRouter } = await import("../src/routes/bookingRequests.js");
  const { default: contractsRouter } = await import("../src/routes/contracts.js");
  const { loadBookedConflicts } = await import("../src/services/booked.js");
  const app = express();
  app.use(express.json());
  app.use((_req, _res, next) => { void inOrg(async () => next()); });
  app.use("/requests", requestsRouter);
  app.use("/contracts", contractsRouter);
  app.use((error: any, _req: any, res: any, _next: any) => {
    res.status(error.statusCode ?? 500).json({ error: error.message });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (route: string, json = {}, method = "POST") => fetch(base + route, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(json),
  });
  const setContractMode = (booking_contract_required: boolean) => inOrg(() => db.default.gite.update({
    where: { id: "gite-payment-test" },
    data: { booking_contract_required },
  }));
  try {
    const request = await inOrg(() => db.default.bookingRequest.create({
      data: {
        gite_id: "gite-payment-test",
        hote_nom: "Voyageur en option",
        email: "option@example.test",
        telephone: "0600000000",
        date_entree: new Date("2090-07-01"),
        date_sortie: new Date("2090-07-04"),
        nb_nuits: 3,
        nb_adultes: 1,
        pricing_snapshot: JSON.stringify(quote),
        hold_expires_at: new Date(Date.now() + 3_600_000),
      },
    }));
    const detail = async (id = request.id) => (await fetch(base + `/requests/${id}`)).json();
    assert.equal(request.contract_required, false);
    assert.equal((await detail()).contract_required, false);
    const directMode = await post(`/requests/${request.id}/option`);
    assert.equal(directMode.status, 409);
    assert.equal((await directMode.json()).code, "contract_not_required");

    await setContractMode(true);
    assert.equal((await detail()).contract_required, true);
    const directApproval = await post(`/requests/${request.id}/approve`);
    assert.equal(directApproval.status, 409);
    assert.equal((await directApproval.json()).code, "contract_required");
    const stripe = await fixture();
    assert.equal((await detail(stripe.request.id)).contract_required, false);
    const stripeOption = await post(`/requests/${stripe.request.id}/option`);
    assert.equal(stripeOption.status, 409);
    assert.equal((await stripeOption.json()).code, "online_payment_locked");

    const optionResponse = await post(`/requests/${request.id}/option`);
    assert.equal(optionResponse.status, 200);
    const option = await optionResponse.json();
    assert.equal(option.status, "option");
    assert.equal(option.contract_required, true);
    assert.equal(option.approved_reservation_id, null);
    await setContractMode(false);
    assert.equal((await detail()).contract_required, true);
    const conflicts = await inOrg(() => loadBookedConflicts({
      giteId: request.gite_id,
      dateEntree: request.date_entree,
      dateSortie: request.date_sortie,
    }));
    assert.deepEqual(conflicts.bookingRequests.map((item) => item.id), [request.id]);
    assert.deepEqual(conflicts.reservations, []);

    const previousSkipPdf = process.env.SKIP_PDF_GENERATION;
    process.env.SKIP_PDF_GENERATION = "1";
    let contractResponse: Response;
    try {
      contractResponse = await post("/contracts", {
        gite_id: request.gite_id,
        booking_request_id: request.id,
        locataire_nom: request.hote_nom,
        locataire_email: request.email,
        locataire_tel: request.telephone,
        nb_adultes: 1,
        nb_enfants_2_17: 0,
        date_debut: request.date_entree.toISOString().slice(0, 10),
        date_fin: request.date_sortie.toISOString().slice(0, 10),
        heure_arrivee: "17:00",
        heure_depart: "12:00",
        prix_par_nuit: 100,
        arrhes_montant: 90,
        arrhes_date_limite: option.hold_expires_at.slice(0, 10),
        caution_montant: 0,
        cheque_menage_montant: 0,
      });
    } finally {
      if (previousSkipPdf === undefined) delete process.env.SKIP_PDF_GENERATION;
      else process.env.SKIP_PDF_GENERATION = previousSkipPdf;
    }
    const contract = await contractResponse.json();
    assert.equal(contractResponse.status, 201, JSON.stringify(contract));
    assert.equal(contract.booking_request_id, request.id);
    assert.equal(contract.reservation_id, null);
    const confirmPath = `/contracts/${contract.id}/confirm-option`;
    const emailStatusPath = `/contracts/${contract.id}/confirmation-email-status`;
    const returnPath = `/contracts/${contract.id}/return-processing`;
    assert.equal((await fetch(base + emailStatusPath)).status, 409);
    assert.equal((await post(`/contracts/${contract.id}/create-linked-reservation`)).status, 409);
    assert.equal((await post(confirmPath)).status, 409);
    assert.equal((await post(returnPath, { statut_reception_contrat: "recu" }, "PATCH")).status, 200);
    const elapsedDay = new Date(Date.now() - 2 * 86_400_000);
    await inOrg(async () => {
      await db.default.bookingRequest.update({ where: { id: request.id }, data: { hold_expires_at: elapsedDay } });
      await db.default.contrat.update({ where: { id: contract.id }, data: { arrhes_date_limite: elapsedDay } });
    });
    const expired = await (await fetch(base + `/requests/${request.id}`)).json();
    assert.equal(expired.status, "option_expired");
    assert.equal((await post(confirmPath)).status, 409);

    const overlapping = await inOrg(() => db.default.reservation.create({ data: {
      gite_id: request.gite_id,
      hote_nom: "Autre réservation",
      date_entree: request.date_entree,
      date_sortie: request.date_sortie,
      nb_nuits: 3,
      nb_adultes: 1,
      prix_par_nuit: 100,
      prix_total: 300,
    } }));
    assert.equal((await post(confirmPath, { accept_expired: true })).status, 409);
    await inOrg(() => db.default.reservation.delete({ where: { id: overlapping.id } }));
    const confirmed = await post(confirmPath, { accept_expired: true });
    assert.equal(confirmed.status, 200);
    const confirmedContract = await confirmed.json();
    assert.equal(confirmedContract.statut_paiement_arrhes, "non_recu");
    const reservationId = confirmedContract.reservation_id;
    assert.ok(reservationId);
    assert.equal((await (await post(confirmPath)).json()).reservation_id, reservationId);
    assert.deepEqual(await (await fetch(base + emailStatusPath)).json(), { status: "pending" });
    const emailJobKey = `booking.contract_confirmation.email:${request.id}`;
    await inOrg(() => db.default.organizationJob.update({
      where: { organization_id_idempotency_key: { organization_id: org, idempotency_key: emailJobKey } },
      data: { status: "completed" },
    }));
    assert.deepEqual(await (await fetch(base + emailStatusPath)).json(), { status: "sent" });
    await inOrg(() => db.default.organizationJob.update({
      where: { organization_id_idempotency_key: { organization_id: org, idempotency_key: emailJobKey } },
      data: { status: "failed" },
    }));
    assert.deepEqual(await (await fetch(base + emailStatusPath)).json(), { status: "failed" });
    await inOrg(async () => {
      const updated = await db.default.bookingRequest.findUniqueOrThrow({ where: { id: request.id } });
      assert.equal(updated.status, "approved");
      assert.equal(updated.approved_reservation_id, reservationId);
      assert.equal(await db.default.reservation.count({ where: { origin_reference: request.id } }), 1);
      assert.equal(await db.default.organizationJob.count({ where: {
        type: { startsWith: "booking.contract_confirmation." },
        idempotency_key: { endsWith: request.id },
      } }), 3);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await setContractMode(false);
  }
});

test("Stripe Connect isole les comptes et les webhooks des organisations", async () => {
  process.env.BOOKING_STRIPE_CONNECT_SECRET_KEY = "sk_test_connect_fake";
  const accountId = "acct_connect_booking_test";
  await inOrg(() =>
    db.default.stripeConnection.create({
      data: {
        organization_id: org,
        account_id: accountId,
        mode: "test",
        charges_enabled: true,
        details_submitted: true,
      },
    }),
  );
  assert.equal(await inOrg(() => provider.bookingPaymentsEnabled()), true);
  assert.equal(
    await inOrg(() => provider.bookingPaymentsEnabled(), otherOrg),
    false,
  );
  const merchant = await inOrg(() => provider.getBookingMerchant());
  assert.equal(merchant.config.accountId, accountId);
  assert.equal(merchant.config.secret, "sk_test_connect_fake");
  assert.equal(merchant.requestOptions.stripeAccount, accountId);

  const f = await fixture("full");
  await inOrg(() =>
    db.default.bookingPayment.update({
      where: { id: f.request.payment!.id },
      data: { stripe_account_id: accountId },
    }),
  );
  assert.equal(
    await inOrg(() => service.applyVerifiedSession(f.session)),
    "ignored",
  );
  assert.equal(
    await inOrg(() => service.applyVerifiedSession(f.session, "acct_other")),
    "ignored",
  );

  process.env.BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_connect_test";
  const { bookingStripeWebhook } =
    await import("../src/modules/bookingPayments/routes.js");
  const app = express();
  app.post(
    "/hook",
    express.raw({ type: "application/json" }),
    bookingStripeWebhook,
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/hook`;
  const signer = new Stripe("sk_test_fake");
  const post = (account: string) => {
    const body = JSON.stringify({
      id: crypto.randomUUID(),
      type: "checkout.session.completed",
      livemode: false,
      account,
      data: { object: f.session },
    });
    return fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature": signer.webhooks.generateTestHeaderString({
          payload: body,
          secret: process.env.BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET!,
        }),
      },
      body,
    });
  };
  try {
    assert.equal((await post("acct_other")).status, 200);
    assert.equal(
      await inOrg(() =>
        db.default.reservation.count({
          where: { origin_reference: f.request.id },
        }),
      ),
      0,
    );
    assert.equal((await post(accountId)).status, 200);
    assert.equal(
      await inOrg(() =>
        db.default.reservation.count({
          where: { origin_reference: f.request.id },
        }),
      ),
      1,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    delete process.env.BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET;
    delete process.env.BOOKING_STRIPE_CONNECT_SECRET_KEY;
  }
});

test("autorisation Stripe Connect : état lié au propriétaire et utilisable une seule fois", async () => {
  process.env.BOOKING_STRIPE_CONNECT_SECRET_KEY = "sk_test_connect_fake";
  process.env.BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_connect_test";
  process.env.BOOKING_STRIPE_CONNECT_CLIENT_ID = "ca_connect_fixture";
  const { createServerAuthSession } = await import("../src/services/serverAuth.js");
  const { stripeConnectRouter } = await import("../src/modules/bookingPayments/connectRoutes.js");
  const owner = await inOrg(() => db.default.appUser.create({ data: {
    display_name: "Propriétaire Connect", first_name: "Propriétaire", last_name: "Connect",
    roles: '["owner"]', status: "owner", is_owner: true, is_active: true,
    page_access: '["settings"]',
  } }));
  await inOrg(() => db.default.bookingPayment.updateMany({ where: { status: { in: ["creating", "pending"] } }, data: { status: "expired" } }));
  const session = await createServerAuthSession(owner.id, undefined, org);
  const app = express();
  app.use((_req, _res, next) => context.runWithOrganization({ organizationId: org, source: "test" }, next));
  app.use("/connect", stripeConnectRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/connect`;
  const cookie = `contrats_session=${session.id}`;
  try {
    const response = await fetch(base + "/start", { method: "POST", headers: { cookie } });
    assert.equal(response.status, 200);
    const { url } = await response.json();
    const authorize = new URL(url);
    assert.equal(authorize.origin, "https://connect.stripe.com");
    assert.equal(authorize.searchParams.get("client_id"), "ca_connect_fixture");
    const state = authorize.searchParams.get("state")!;
    assert.equal(state.length, 43);
    assert.equal(await inOrg(() => db.default.stripeOAuthState.count({ where: { state_hash: state } })), 0);
    const wrong = await fetch(`${base}/callback?state=invalid`, { headers: { cookie }, redirect: "manual" });
    assert.equal(wrong.status, 303);
    assert.match(wrong.headers.get("location") || "", /stripe=invalid/);
    const denied = await fetch(`${base}/callback?state=${state}&error=access_denied`, { headers: { cookie }, redirect: "manual" });
    assert.equal(denied.status, 303);
    assert.match(denied.headers.get("location") || "", /stripe=cancelled/);
    const replay = await fetch(`${base}/callback?state=${state}&error=access_denied`, { headers: { cookie }, redirect: "manual" });
    assert.match(replay.headers.get("location") || "", /stripe=invalid/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    delete process.env.BOOKING_STRIPE_CONNECT_SECRET_KEY;
    delete process.env.BOOKING_STRIPE_CONNECT_WEBHOOK_SECRET;
    delete process.env.BOOKING_STRIPE_CONNECT_CLIENT_ID;
  }
});
