import { Router } from "express";
import { quoteReadySchema } from "@contrats/shared";
import { buildQuoteHtml } from "../services/quoteDocument.js";
import { generatePlanningPdf } from "../services/pdfService.js";
import {
  changeQuoteStatus,
  createCatalogItem,
  createQuote,
  duplicateQuote,
  getQuote,
  getQuoteContractPrefill,
  getQuoteForPdf,
  listCatalog,
  listQuotes,
  normalizeQuote,
  updateCatalogItem,
  updateQuote,
} from "../services/quoteStore.js";

const router = Router();

router.get("/catalog", async (_req, res, next) => {
  try {
    res.json(await listCatalog());
  } catch (error) {
    next(error);
  }
});
router.post("/catalog", async (req, res, next) => {
  try {
    res.status(201).json(await createCatalogItem(req.body));
  } catch (error) {
    next(error);
  }
});
router.put("/catalog/:id", async (req, res, next) => {
  try {
    res.json(await updateCatalogItem(req.params.id, req.body));
  } catch (error) {
    next(error);
  }
});
router.post("/preview", async (req, res, next) => {
  try {
    const content = await normalizeQuote(req.body?.content ?? req.body);
    quoteReadySchema.parse(content);
    res.type("html").send(await buildQuoteHtml(content));
  } catch (error) {
    next(error);
  }
});
router.get("/", async (_req, res, next) => {
  try {
    res.json(await listQuotes());
  } catch (error) {
    next(error);
  }
});
router.post("/", async (req, res, next) => {
  try {
    res.status(201).json(await createQuote(req.body?.content));
  } catch (error) {
    next(error);
  }
});
router.get("/:id", async (req, res, next) => {
  try {
    res.json(await getQuote(req.params.id));
  } catch (error) {
    next(error);
  }
});
router.get("/:id/contract-prefill/:stayId", async (req, res, next) => {
  try {
    res.json(await getQuoteContractPrefill(req.params.id, req.params.stayId));
  } catch (error) {
    next(error);
  }
});
router.put("/:id", async (req, res, next) => {
  try {
    res.json(await updateQuote(req.params.id, req.body?.content));
  } catch (error) {
    next(error);
  }
});
router.post("/:id/duplicate", async (req, res, next) => {
  try {
    res.status(201).json(await duplicateQuote(req.params.id));
  } catch (error) {
    next(error);
  }
});
router.patch("/:id/status", async (req, res, next) => {
  try {
    res.json(await changeQuoteStatus(req.params.id, req.body));
  } catch (error) {
    next(error);
  }
});
router.get("/:id/pdf", async (req, res, next) => {
  try {
    const { content, number, createdAt, issuer } = await getQuoteForPdf(
      req.params.id,
    );
    const pdf = await generatePlanningPdf(
      await buildQuoteHtml(content, number, createdAt, issuer),
      { pageNumbers: true },
    );
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${number}.pdf"`);
    res.send(pdf);
  } catch (error) {
    next(error);
  }
});

export default router;
