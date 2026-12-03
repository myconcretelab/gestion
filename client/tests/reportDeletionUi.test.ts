import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  createReport,
  reportPeriodKey,
  type ReportWorkspaceData,
} from "@contrats/shared";
import ReportEditor from "../src/features/finance/reports/ReportEditor.tsx";
import ReportDetail from "../src/features/finance/reports/ReportDetail.tsx";
import ReportsOverview from "../src/features/finance/reports/ReportsOverview.tsx";
import type { ReportWorkspace } from "../src/features/finance/reports/ReportsPage.tsx";

test("les réglages proposent la suppression même avec une copie confirmée", () => {
  const report = {
    ...createReport("tourist", "nights"),
    propertyIds: ["gite"],
    recipient: "Gestion interne",
  };
  const state = {
    version: 3,
    reports: [report],
    drafts: {},
    overrides: {},
    progress: {
      [reportPeriodKey(report, "2026-10")]: {
        snapshot: {
          confirmedAt: "2026-11-01T12:00:00.000Z",
          definition: report,
          result: {
            rows: [],
            total: 0,
            includedCount: 0,
            reviewCount: 0,
            excludedCount: 0,
          },
        },
      },
    },
    properties: [{ id: "gite", name: "Gîte", initials: "G" }],
    operators: [],
    operations: [],
    propertyOperators: { gite: null },
    operationEdits: {},
    legacyDeclarations: [],
    organizationId: "org",
    revision: 1,
    factsRevision: "revision",
    year: 2026,
  } as ReportWorkspaceData;
  const workspace = {
    state,
    month: "2026-10",
    canEdit: true,
    saving: false,
    loading: false,
    storageError: false,
    setDraft: () => {},
    mutate: async () => true,
    refresh: async () => {},
    setMonth: () => {},
    href: (path = "") => `/rapports${path}?periode=2026-10`,
    notify: () => {},
    propertyName: () => "Gîte",
  } as ReportWorkspace;
  const html = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: ["/rapports/nights/modifier"] },
      createElement(
        Routes,
        null,
        createElement(Route, {
          path: "/rapports/:reportId/modifier",
          element: createElement(ReportEditor, { workspace }),
        }),
      ),
    ),
  );
  assert.match(html, /Supprimer le rapport/);
  workspace.state = { ...state, reports: [], archivedReports: [report] };
  const archive = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: ["/rapports/nights"] },
      createElement(
        Routes,
        null,
        createElement(Route, {
          path: "/rapports/:reportId",
          element: createElement(ReportDetail, { workspace }),
        }),
      ),
    ),
  );
  assert.match(archive, /Rapport retiré/);
  assert.match(archive, /Copie confirmée/);
  assert.doesNotMatch(archive, /Réglages/);
  const overview = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(ReportsOverview, { workspace }),
    ),
  );
  assert.match(overview, /Rapports retirés/);
  assert.match(overview, /Consulter les copies/);
});
