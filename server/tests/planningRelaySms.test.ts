import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPlanningRelayProgramSmsMessages,
  buildPlanningRelayPublicUrl,
  extractPlanningRelayProgramVariables,
  formatPlanningRelaySmsTextDate,
  getPlanningRelayProgramHeading,
  getPlanningRelayProgramTargetIsoDate,
  getPlanningRelayRecipientChannel,
  getPlanningRelayTestProgramHeading,
  getPlanningRelayWorkerChannelAddress,
  isPlanningRelaySmsDue,
  normalizePlanningRelaySmsConfigs,
  normalizePlanningRelaySmsTime,
  resolvePlanningRelayRecipientDelivery,
  renderPlanningRelaySmsTemplate,
} from "../src/services/planningRelaySms.ts";

test("buildPlanningRelayProgramSmsMessages regroupe les interventions du jour sans noms d'hotes", () => {
  const messages = buildPlanningRelayProgramSmsMessages({
    targetIsoDate: "2026-07-11",
    reservations: [
      {
        id: "departure-1",
        gite_id: "gite-1",
        date_entree: new Date("2026-07-08T00:00:00.000Z"),
        date_sortie: new Date("2026-07-11T00:00:00.000Z"),
        options: { menage: { enabled: true } },
        gite: {
          id: "gite-1",
          nom: "Gîte Étang",
          ordre: 1,
          heure_arrivee_defaut: "17:00",
          heure_depart_defaut: "10:00",
        },
      },
      {
        id: "arrival-1",
        gite_id: "gite-1",
        date_entree: new Date("2026-07-11T00:00:00.000Z"),
        date_sortie: new Date("2026-07-14T00:00:00.000Z"),
        options: {},
        gite: {
          id: "gite-1",
          nom: "Gîte Étang",
          ordre: 1,
          heure_arrivee_defaut: "17:00",
          heure_depart_defaut: "10:00",
        },
      },
      {
        id: "departure-2",
        gite_id: "gite-2",
        date_entree: new Date("2026-07-08T00:00:00.000Z"),
        date_sortie: new Date("2026-07-11T00:00:00.000Z"),
        options: {},
        gite: {
          id: "gite-2",
          nom: "Le Liberté",
          ordre: 2,
          heure_arrivee_defaut: "17:00",
          heure_depart_defaut: "12:00",
        },
      },
    ],
    contracts: [
      {
        reservation_id: "departure-1",
        heure_arrivee: "17:00",
        heure_depart: "09:30",
      },
    ],
  });

  assert.deepEqual(messages, [
    [
      "Programme demain:",
      "Gite Etang: Entre 9h30 et 17h (entree + sortie) + menage",
      "Le Liberte: A partir de 12h (sortie)",
    ].join("\n"),
  ]);
});

test("les rappels du PDF respectent les filtres et conservent les entrées grisées", () => {
  const gite = {
    id: "gite-1", nom: "Tante Phonsine", ordre: 1,
    heure_arrivee_defaut: "17:00", heure_depart_defaut: "12:00",
  };
  const reservations = [
    { id: "avant", date_entree: new Date("2026-07-08"), date_sortie: new Date("2026-07-10"), options: {} },
    { id: "entree", date_entree: new Date("2026-07-11"), date_sortie: new Date("2026-07-12"), options: { draps: { enabled: true } } },
    { id: "sortie", date_entree: new Date("2026-07-11"), date_sortie: new Date("2026-07-12"), options: { menage: { enabled: true } } },
  ].map((reservation) => ({
    ...reservation, gite_id: reservation.id === "sortie" ? "gite-2" : gite.id,
    gite: reservation.id === "sortie" ? { ...gite, id: "gite-2", nom: "La Gree", ordre: 2 } : gite,
  }));
  const params = { reservations, contextStartIsoDate: "2026-07-08" };
  const arrivals = buildPlanningRelayProgramSmsMessages({
    ...params, targetIsoDate: "2026-07-11",
    documentEvents: { arrivals: true, departures: false, showOptions: false },
  });
  assert.deepEqual(arrivals, [
    "Programme demain:\nTante Phonsine: Avant 17h (entree)\nLa Gree: Avant 17h (entree)",
  ]);
  const departures = buildPlanningRelayProgramSmsMessages({
    ...params, targetIsoDate: "2026-07-12", arrivalsOnly: true,
    documentEvents: { arrivals: false, departures: true, showOptions: true },
  });
  assert.deepEqual(departures, [
    "Programme demain:\nTante Phonsine: A partir de 12h (sortie)\nLa Gree: A partir de 12h (sortie) + menage",
  ]);
  assert.equal(
    extractPlanningRelayProgramVariables(departures[0], "{{gite}} : {{prestation}} {{consignes}}").programme_gite,
    "Tante Phonsine : sortie\nLa Gree : sortie",
  );
});

test("le filtre d'entrées SMS conserve les rotations et masque les sorties seules", () => {
  const messages = buildPlanningRelayProgramSmsMessages({
    targetIsoDate: "2026-07-11",
    arrivalsOnly: true,
    reservations: [
      {
        id: "departure-1",
        gite_id: "gite-1",
        date_entree: new Date("2026-07-08T00:00:00.000Z"),
        date_sortie: new Date("2026-07-11T00:00:00.000Z"),
        options: {},
        gite: { id: "gite-1", nom: "Rotation", ordre: 1, heure_arrivee_defaut: "17:00", heure_depart_defaut: "10:00" },
      },
      {
        id: "arrival-1",
        gite_id: "gite-1",
        date_entree: new Date("2026-07-11T00:00:00.000Z"),
        date_sortie: new Date("2026-07-14T00:00:00.000Z"),
        options: {},
        gite: { id: "gite-1", nom: "Rotation", ordre: 1, heure_arrivee_defaut: "17:00", heure_depart_defaut: "10:00" },
      },
      {
        id: "departure-2",
        gite_id: "gite-2",
        date_entree: new Date("2026-07-08T00:00:00.000Z"),
        date_sortie: new Date("2026-07-11T00:00:00.000Z"),
        options: {},
        gite: { id: "gite-2", nom: "Sortie seule", ordre: 2, heure_arrivee_defaut: "17:00", heure_depart_defaut: "10:00" },
      },
    ],
  });

  assert.deepEqual(messages, ["Programme demain:\nRotation: Entre 10h et 17h (entree + sortie)"]);
});

test("utilise le domaine public de la requête et refuse localhost pour un envoi automatique", () => {
  const period = { share_nonce: "preview-origin-test", public_origin: "http://localhost:5173" };
  assert.match(
    buildPlanningRelayPublicUrl(period, "https://gestion.example.fr"),
    /^https:\/\/gestion\.example\.fr\/r\//,
  );
  assert.throws(
    () => buildPlanningRelayPublicUrl(period, undefined, true),
    /URL publique manquante/,
  );
});

test("personnalise un SMS avec les variables disponibles", () => {
  assert.equal(
    renderPlanningRelaySmsTemplate("Bonjour {{intervenant}}, {{programme}} — {{date}} — {{periode}} — {{lien}}", {
      intervenant: "Élodie",
      programme: "Gîte Étang: ménage",
      programme_gite: "Gîte Étang: ménage",
      gite: "Gîte Étang",
      horaire: "Entre 10h et 17h",
      in_out: "entrée + sortie",
      date: "21/07/2026",
      date_texte: "mardi 21 juillet",
      periode: "Vacances Espagne",
      lien: "https://example.test/r/ABC12345",
    }),
    "Bonjour Elodie, Gite Etang: menage — 21/07/2026 — Vacances Espagne — https://example.test/r/ABC12345",
  );
});

test("décompose le programme en variables gîte, horaire et entrée-sortie", () => {
  const variables = extractPlanningRelayProgramVariables([
    "Programme demain:",
    "Tante Phonsine: Entre 12h et 17h (entree + sortie)",
    "Le Liberte: A partir de 12h (sortie) + menage",
  ].join("\n"));
  assert.deepEqual(variables, {
    programme_gite: "Tante Phonsine : Entre 12h et 17h - entree + sortie\nLe Liberte : A partir de 12h - sortie",
    gite: "Tante Phonsine / Le Liberte",
    horaire: "Entre 12h et 17h / A partir de 12h",
    in_out: "entree + sortie / sortie",
    options: "(menage)",
  });
  assert.equal(
    renderPlanningRelaySmsTemplate("{{gite}} | {{horaire}} | {{in-out}}", {
      ...variables,
      date: "21/07/2026",
      date_texte: "mardi 21 juillet",
      programme: "",
      intervenant: "Mathilde",
      periode: "Relais",
      lien: "https://example.test/r/ABC12345",
    }),
    "Tante Phonsine / Le Liberte | Entre 12h et 17h / A partir de 12h | entree + sortie / sortie",
  );
  assert.equal(
    renderPlanningRelaySmsTemplate("{{date_texte}}\n{{programme_gite}}", {
      ...variables,
      date: "21/07/2026",
      date_texte: "mardi 21 juillet",
      programme: "",
      intervenant: "Mathilde",
      periode: "Relais",
      lien: "https://example.test/r/ABC12345",
    }),
    "mardi 21 juillet\nTante Phonsine : Entre 12h et 17h - entree + sortie\nLe Liberte : A partir de 12h - sortie",
  );
  assert.equal(
    renderPlanningRelaySmsTemplate("{{programme_detaille}}", {
      ...variables,
      programme_detaille: "Tante Phonsine puis Le Liberte",
      date: "21/07/2026",
      date_texte: "mardi 21 juillet",
      programme: "",
      intervenant: "Mathilde",
      periode: "Relais",
      lien: "https://example.test/r/ABC12345",
    }),
    "Tante Phonsine puis Le Liberte",
  );
  assert.equal(
    extractPlanningRelayProgramVariables([
      "Programme demain:",
      "Tante Phonsine: Entre 12h et 17h (entree + sortie) + draps 2 lits + menage",
      "Le Liberte: A partir de 12h (sortie)",
    ].join("\n"), "{{gite}} {{options}}").programme_gite,
    "Tante Phonsine (draps 2 lits, menage)\nLe Liberte",
  );
});

test("ajoute les options du séjour à chaque intervention SMS", () => {
  const messages = buildPlanningRelayProgramSmsMessages({
    targetIsoDate: "2026-07-11",
    reservations: [{
      id: "arrival-options",
      gite_id: "gite-1",
      date_entree: new Date("2026-07-11T00:00:00.000Z"),
      date_sortie: new Date("2026-07-14T00:00:00.000Z"),
      options: {
        draps: { enabled: true, nb_lits: 2 },
        linge_toilette: { enabled: true, nb_personnes: 4 },
      },
      gite: {
        id: "gite-1",
        nom: "Tante Phonsine",
        ordre: 1,
        heure_arrivee_defaut: "17:00",
        heure_depart_defaut: "10:00",
      },
    }],
  });

  assert.deepEqual(messages, [
    "Programme demain:\nTante Phonsine: Avant 17h (entree) + draps 2 lits + serviettes 4 pers.",
  ]);
  assert.equal(
    extractPlanningRelayProgramVariables(messages[0], "{{gite}} : {{options}}").programme_gite,
    "Tante Phonsine : (draps 2 lits, serviettes 4 pers.)",
  );
});

test("formate la date textuelle de l'intervention", () => {
  assert.equal(formatPlanningRelaySmsTextDate("2026-07-24"), "vendredi 24 juillet");
});

test("limite chaque période à une configuration SMS et migre le destinataire historique", () => {
  const configs = normalizePlanningRelaySmsConfigs(JSON.stringify([
    {
      id: "sms-1",
      worker_id: "worker-1",
      enabled: true,
      send_time: "8:05",
      send_day: "same_day",
      template: "{{programme}}",
      programme_templates: [
        { id: "compact", key: "programme_compact", template: "{{gite}}" },
        { id: "detail", key: "programme_detaille", template: "{{gite}} : {{horaire}}" },
      ],
    },
    { id: "sms-2", worker_id: "worker-2", enabled: false, send_time: "18:00", send_day: "previous_day", template: "Bonjour {{intervenant}}" },
  ]));
  assert.equal(configs.length, 1);
  assert.equal(configs[0].send_time, "08:05");
  assert.equal(configs[0].worker_id, "worker-1");
  assert.deepEqual(configs[0].worker_ids, ["worker-1"]);
  assert.equal(configs[0].channel, "sms");
  assert.equal(configs[0].programme_templates?.length, 2);
  assert.equal(configs[0].programme_templates?.[1].key, "programme_detaille");

  const legacy = normalizePlanningRelaySmsConfigs("[]", {
    sms_enabled: true,
    sms_worker_id: "worker-old",
    sms_send_time: "19:00",
    sms_send_day: "previous_day",
  });
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].worker_id, "worker-old");
  assert.deepEqual(legacy[0].worker_ids, ["worker-old"]);
  assert.equal(legacy[0].channel, "sms");
  assert.equal(legacy[0].template, "{{programme_gite}}");
  assert.equal(legacy[0].programme_template, "{{gite}} : {{horaire}} - {{in-out}}");
});

test("normalise Telegram et résout l'adresse du destinataire", () => {
  const [config] = normalizePlanningRelaySmsConfigs(JSON.stringify([{
    id: "telegram-1",
    channel: "telegram",
    worker_ids: ["worker-1"],
    enabled: true,
    send_time: "18:00",
    send_day: "previous_day",
    template: "{{programme_gite}}",
  }]));

  assert.equal(config.channel, "telegram");
  assert.equal(
    getPlanningRelayWorkerChannelAddress({
      telephone: "06 00 00 00 00",
      message_channel_addresses: JSON.stringify({ telegram: "123456789" }),
    }, "telegram"),
    "123456789",
  );
  assert.equal(
    getPlanningRelayWorkerChannelAddress({
      telephone: "06 00 00 00 00",
      message_channel_addresses: {},
    }, "sms"),
    "06 00 00 00 00",
  );
});

test("utilise l'identifiant Telegram de la fiche utilisateur", () => {
  const [config] = normalizePlanningRelaySmsConfigs([{
    id: "telegram-user",
    channel: "telegram",
    worker_id: "worker-1",
    worker_ids: ["worker-1"],
  }]);
  assert.deepEqual(resolvePlanningRelayRecipientDelivery(config, {
    id: "worker-1",
    telephone: "0600000000",
    message_channel_addresses: JSON.stringify({}),
    app_user: { telephone: "0611111111", telegram_chat_id: "987654321" },
  }), { channel: "telegram", recipient: "987654321" });
});

test("retombe sur SMS quand un destinataire n'a pas d'identifiant Telegram", () => {
  const delivery = resolvePlanningRelayRecipientDelivery({
    channel: "telegram",
    recipient_channels: { christine: "telegram" },
  }, {
    id: "christine",
    telephone: "06 00 00 00 00",
    message_channel_addresses: {},
  });

  assert.deepEqual(delivery, {
    channel: "sms",
    recipient: "06 00 00 00 00",
  });
});

test("conserve plusieurs intervenants dans une configuration SMS partagée", () => {
  const [config] = normalizePlanningRelaySmsConfigs(JSON.stringify([{
    id: "sms-shared",
    worker_id: "worker-1",
    worker_ids: ["worker-1", "worker-2", "worker-1"],
    recipient_channels: {
      "worker-1": "sms",
      "worker-2": "telegram",
    },
    enabled: true,
    send_time: "18:00",
    send_day: "previous_day",
    template: "Bonjour {{intervenant}}\n{{programme_gite}}",
  }]));

  assert.equal(config.worker_id, "worker-1");
  assert.deepEqual(config.worker_ids, ["worker-1", "worker-2"]);
  assert.deepEqual(config.recipient_channels, {
    "worker-1": "sms",
    "worker-2": "telegram",
  });
  assert.equal(getPlanningRelayRecipientChannel(config, "worker-1"), "sms");
  assert.equal(getPlanningRelayRecipientChannel(config, "worker-2"), "telegram");
  assert.equal(config.send_time, "18:00");
});

test("calcule le programme vise selon l'option veille ou jour meme", () => {
  assert.equal(getPlanningRelayProgramTargetIsoDate("2026-07-10", "previous_day"), "2026-07-11");
  assert.equal(getPlanningRelayProgramTargetIsoDate("2026-07-10", "same_day"), "2026-07-10");
  assert.equal(getPlanningRelayProgramHeading("same_day"), "Programme aujourd'hui");
  assert.deepEqual(
    buildPlanningRelayProgramSmsMessages({
      targetIsoDate: "2026-07-10",
      heading: getPlanningRelayProgramHeading("same_day"),
      reservations: [],
    }),
    [],
  );
});

test("buildPlanningRelayProgramSmsMessages ignore les arrivees deja traitees par une sortie precedente", () => {
  const gite = {
    id: "gite-1",
    nom: "Oncle Edmond",
    ordre: 1,
    heure_arrivee_defaut: "17:00",
    heure_depart_defaut: "12:00",
  };

  assert.deepEqual(
    buildPlanningRelayProgramSmsMessages({
      contextStartIsoDate: "2026-07-10",
      targetIsoDate: "2026-07-13",
      reservations: [
        {
          id: "departure-previous",
          gite_id: "gite-1",
          date_entree: new Date("2026-07-10T00:00:00.000Z"),
          date_sortie: new Date("2026-07-12T00:00:00.000Z"),
          options: { menage: { enabled: true } },
          gite,
        },
        {
          id: "handled-arrival",
          gite_id: "gite-1",
          date_entree: new Date("2026-07-13T00:00:00.000Z"),
          date_sortie: new Date("2026-07-27T00:00:00.000Z"),
          options: {},
          gite,
        },
      ],
    }),
    [],
  );

  assert.deepEqual(
    buildPlanningRelayProgramSmsMessages({
      contextStartIsoDate: "2026-07-10",
      targetIsoDate: "2026-07-13",
      arrivalsOnly: true,
      reservations: [
        {
          id: "departure-previous",
          gite_id: "gite-1",
          date_entree: new Date("2026-07-10T00:00:00.000Z"),
          date_sortie: new Date("2026-07-12T00:00:00.000Z"),
          options: { menage: { enabled: true } },
          gite,
        },
        {
          id: "handled-arrival",
          gite_id: "gite-1",
          date_entree: new Date("2026-07-13T00:00:00.000Z"),
          date_sortie: new Date("2026-07-27T00:00:00.000Z"),
          options: {},
          gite,
        },
      ],
    }),
    ["Programme demain:\nOncle Edmond: Avant 17h (entree)"],
  );
});

test("isPlanningRelaySmsDue evite les doublons quotidiens", () => {
  assert.equal(getPlanningRelayTestProgramHeading("2026-07-13"), "TEST - Programme du 13/07/2026");
  assert.equal(normalizePlanningRelaySmsTime("8:05"), "08:05");
  assert.equal(
    isPlanningRelaySmsDue({
      nowTime: "18:10",
      sendTime: "18:00",
      targetIsoDate: "2026-07-11",
      lastAttemptForDate: null,
    }),
    true,
  );
  assert.equal(
    isPlanningRelaySmsDue({
      nowTime: "18:10",
      sendTime: "18:00",
      targetIsoDate: "2026-07-11",
      lastAttemptForDate: "2026-07-11",
    }),
    false,
  );
});
