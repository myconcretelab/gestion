import { useEffect, useMemo, useState, type FormEvent } from "react";
import { touristTaxSettingsSchema, type TouristTaxSettings } from "@contrats/shared";
import TouristTaxSettingsEditor from "./shared/TouristTaxSettingsEditor";
import { apiFetch } from "../utils/api";
import type { OrganizationProfile } from "../utils/installation";
import "./clientOnboarding.css";

type Lodging = { name: string; address: string; capacity: number; contractPrefix: string; touristTaxStatus: "pending" | "applicable" | "not_applicable"; touristTaxSettings: TouristTaxSettings | null };
type Draft = { step: number; organization: OrganizationProfile; gites: Lodging[] };
type OnboardingState = { complete: boolean; draft: Draft; maxGites: number | null };

const steps = [
  { title: "Bienvenue", caption: "On fait connaissance" },
  { title: "Votre entreprise", caption: "L’identité de votre activité" },
  { title: "Vos coordonnées", caption: "Pour vos documents" },
  { title: "Vos gîtes", caption: "Les premiers hébergements" },
  { title: "Taxe de séjour", caption: "Le barème de chaque hébergement" },
  { title: "C’est prêt", caption: "Un dernier coup d’œil" },
];

const emptyLodging = (index: number): Lodging => ({ name: "", address: "", capacity: 2, contractPrefix: `GIT${index + 1}`, touristTaxStatus: "pending", touristTaxSettings: null });

function HouseIllustration() {
  return <svg viewBox="0 0 300 230" fill="none" aria-hidden="true"><circle cx="150" cy="112" r="93" fill="var(--primary-soft)" /><path d="M52 119 150 38l98 81v78H52v-78Z" fill="var(--card)" stroke="var(--primary)" strokeWidth="6" strokeLinejoin="round" /><path d="M37 121 150 26l113 95" stroke="var(--primary)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" /><path d="M126 197v-57h48v57" fill="var(--primary-soft)" stroke="var(--primary)" strokeWidth="5" /><rect x="72" y="137" width="35" height="32" rx="4" fill="var(--primary-soft)" stroke="var(--primary)" strokeWidth="5" /><rect x="193" y="137" width="35" height="32" rx="4" fill="var(--primary-soft)" stroke="var(--primary)" strokeWidth="5" /><path d="M46 204h208M235 49l5-12m16 30 14-3M64 59l-11-8" stroke="var(--primary)" strokeWidth="5" strokeLinecap="round" /></svg>;
}

export default function ClientOnboardingPage({ onComplete, onLogout }: { onComplete: () => void; onLogout: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [step, setStep] = useState(0);
  const [maxGites, setMaxGites] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    void apiFetch<OnboardingState>("/installation/client-onboarding").then((state) => {
      if (!active) return;
      if (state.complete) { onComplete(); return; }
      setDraft(state.draft); setStep(state.draft.step); setMaxGites(state.maxGites);
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Impossible de reprendre votre parcours."); });
    return () => { active = false; };
  }, [onComplete]);

  const organization = draft?.organization;
  const progress = useMemo(() => Math.round((step / (steps.length - 1)) * 100), [step]);
  const updateOrganization = (key: keyof OrganizationProfile, value: string) => setDraft((current) => current ? { ...current, organization: { ...current.organization, [key]: value } } : current);
  const updateLodging = (index: number, patch: Partial<Lodging>) => setDraft((current) => current ? { ...current, gites: current.gites.map((gite, position) => position === index ? { ...gite, ...patch } : gite) } : current);

  const validateStep = (currentStep: number) => {
    if (!draft) return "Le formulaire n’est pas encore prêt.";
    const org = draft.organization;
    if (currentStep === 1 && (!org.tradeName.trim() || !org.legalName.trim())) return "Indiquez le nom commercial et la raison sociale de votre entreprise.";
    if (currentStep === 2 && (!org.addressLine1.trim() || !org.postalCode.trim() || !org.city.trim() || !org.email.trim())) return "Complétez l’adresse et l’e-mail de votre entreprise.";
    if (currentStep === 2 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(org.email.trim())) return "Saisissez une adresse e-mail valide.";
    if (currentStep === 2 && org.website.trim()) {
      try { new URL(/^https?:\/\//i.test(org.website) ? org.website : `https://${org.website}`); }
      catch { return "Saisissez une adresse de site web valide."; }
    }
    if (currentStep === 3 && draft.gites.some((gite) => !gite.name.trim() || !gite.address.trim() || !/^[A-Za-z0-9_-]{2,12}$/.test(gite.contractPrefix) || !Number.isInteger(gite.capacity) || gite.capacity < 1 || gite.capacity > 100)) return "Complétez chaque gîte : nom, adresse, capacité et préfixe de contrat (2 à 12 caractères).";
    if (currentStep === 3 && maxGites !== null && draft.gites.length > maxGites) return `Votre forfait permet ${maxGites} gîte(s). Retirez-en un ou contactez l’administrateur.`;
    if (currentStep === 4) {
      for (const gite of draft.gites) {
        if (gite.touristTaxStatus === "pending") return `Indiquez si la taxe de séjour s’applique à « ${gite.name} ».`;
        if (gite.touristTaxStatus === "applicable") {
          if (!gite.touristTaxSettings) return `Configurez la taxe de séjour de « ${gite.name} » avant de continuer.`;
          const result = touristTaxSettingsSchema.safeParse(gite.touristTaxSettings);
          if (!result.success) return `Complétez le barème de « ${gite.name} » : ${result.error.issues[0]?.message ?? "valeurs invalides"}`;
          if (!gite.touristTaxSettings.authority.trim()) return `Indiquez la collectivité bénéficiaire pour « ${gite.name} ».`;
          if (gite.touristTaxSettings.classified && gite.touristTaxSettings.fixed_rate <= 0) return `Indiquez un tarif positif pour « ${gite.name} ».`;
        }
      }
    }
    return "";
  };

  const continueTo = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const issue = validateStep(step);
    if (issue) { setError(issue); return; }
    setBusy(true); setError("");
    const nextStep = Math.min(steps.length - 1, step + 1);
    try {
      await apiFetch("/installation/client-onboarding/draft", { method: "PUT", json: { ...draft, step: nextStep } });
      setDraft({ ...draft, step: nextStep }); setStep(nextStep);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Enregistrement impossible."); }
    finally { setBusy(false); }
  };

  const finish = async () => {
    if (!draft) return;
    for (const index of [1, 2, 3, 4]) {
      const issue = validateStep(index);
      if (issue) { setStep(index); setError(issue); return; }
    }
    setBusy(true); setError("");
    try { await apiFetch("/installation/client-onboarding/complete", { method: "POST", json: draft }); setDone(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Finalisation impossible."); }
    finally { setBusy(false); }
  };

  if (!draft) return <main className="client-onboarding client-onboarding--loading"><div className="client-onboarding__loading-card"><HouseIllustration /><h1>Préparation de votre espace…</h1>{error ? <p role="alert">{error}</p> : <p>Nous retrouvons les étapes déjà enregistrées.</p>}<button type="button" className="client-onboarding__quiet-button" onClick={onLogout}>Se déconnecter</button></div></main>;

  return <main className="client-onboarding">
    <div className="client-onboarding__shell">
      <aside className="client-onboarding__aside">
        <div className="client-onboarding__brand"><span className="client-onboarding__brand-mark">✦</span><span>Votre espace<br /><strong>prend forme</strong></span></div>
        <div className="client-onboarding__aside-art"><HouseIllustration /></div>
        <p className="client-onboarding__aside-copy">Quelques petites étapes pour que votre application vous ressemble dès le premier jour.</p>
        <ol className="client-onboarding__steps">{steps.map((item, index) => <li key={item.title} className={index === step ? "is-current" : index < step ? "is-complete" : ""}><span className="client-onboarding__step-number">{index < step || done ? "✓" : index + 1}</span><span><strong>{item.title}</strong><small>{item.caption}</small></span></li>)}</ol>
        <div className="client-onboarding__aside-foot">Votre progression est enregistrée à chaque étape.</div>
      </aside>

      <section className="client-onboarding__main">
        <header className="client-onboarding__topline"><span>Configuration du compte</span><button type="button" className="client-onboarding__quiet-button" onClick={onLogout}>Se déconnecter</button></header>
        <div className="client-onboarding__mobile-progress"><span>Étape {step + 1} sur {steps.length}</span><span>{progress} %</span><div><i style={{ width: `${progress}%` }} /></div></div>
        <div className="client-onboarding__content">
          {done ? <div className="client-onboarding__finish"><div className="client-onboarding__finish-icon">✓</div><span className="client-onboarding__eyebrow">Tout est prêt</span><h1>Bienvenue chez vous !</h1><p>Votre entreprise, vos hébergements et leurs réglages de taxe de séjour sont enregistrés. Vérifiez les règles de collecte dans Paramètres → Taxe de séjour avant vos premières réservations.</p><button type="button" onClick={onComplete}>Découvrir mon espace <span aria-hidden="true">→</span></button>{draft.gites.some((gite) => gite.touristTaxStatus === "applicable") ? <a className="client-onboarding__tax-link" href="/parametres/taxe-sejour">Vérifier les règles de collecte →</a> : null}</div> : <>
            {step === 0 ? <div className="client-onboarding__welcome"><span className="client-onboarding__eyebrow">Bienvenue dans l’application</span><h1>On installe votre activité, <em>ensemble.</em></h1><p>Vous nous présentez votre entreprise et vos gîtes. Ensuite, vous pourrez affiner les tarifs, ajouter des photos et inviter votre équipe à votre rythme.</p><div className="client-onboarding__welcome-cards"><div><span>01</span><strong>Votre activité</strong><small>Les informations utiles aux documents</small></div><div><span>02</span><strong>Vos gîtes</strong><small>Le cœur de votre espace</small></div><div><span>03</span><strong>À vous de jouer</strong><small>Tout reste modifiable ensuite</small></div></div></div> : null}
            {step === 1 ? <div><span className="client-onboarding__eyebrow">Étape 1 · Votre activité</span><h1>Comment s’appelle votre entreprise ?</h1><p className="client-onboarding__intro">Ces noms apparaîtront dans votre espace et sur vos documents. Vous pourrez les modifier plus tard.</p><div className="client-onboarding__field-grid"><label>Nom commercial <span>*</span><input autoFocus required maxLength={160} value={organization?.tradeName ?? ""} onChange={(event) => updateOrganization("tradeName", event.target.value)} placeholder="Ex. Les Gîtes de Brocéliande" /><small>Le nom que vos clients reconnaissent.</small></label><label>Raison sociale <span>*</span><input required maxLength={200} value={organization?.legalName ?? ""} onChange={(event) => updateOrganization("legalName", event.target.value)} placeholder="Ex. Société Exemple" /><small>Le nom juridique de votre entreprise.</small></label><label className="client-onboarding__field-wide">Nom affiché publiquement<input maxLength={160} value={organization?.publicDisplayName ?? ""} onChange={(event) => updateOrganization("publicDisplayName", event.target.value)} placeholder="Facultatif, sinon le nom commercial" /></label></div><div className="client-onboarding__help"><span>✦</span><p>Les données fiscales comme le SIREN, le SIRET et la TVA se complètent ensuite dans <strong>Paramètres → Entreprises</strong>.</p></div></div> : null}
            {step === 2 ? <div><span className="client-onboarding__eyebrow">Étape 2 · Vos coordonnées</span><h1>Où peut-on vous retrouver ?</h1><p className="client-onboarding__intro">Cette adresse et ces contacts alimenteront vos futurs documents et communications.</p><div className="client-onboarding__field-grid"><label className="client-onboarding__field-wide">Adresse de l’entreprise <span>*</span><input autoFocus required maxLength={200} value={organization?.addressLine1 ?? ""} onChange={(event) => updateOrganization("addressLine1", event.target.value)} placeholder="Numéro et rue" /></label><label>Code postal <span>*</span><input required maxLength={32} value={organization?.postalCode ?? ""} onChange={(event) => updateOrganization("postalCode", event.target.value)} placeholder="35000" /></label><label>Ville <span>*</span><input required maxLength={120} value={organization?.city ?? ""} onChange={(event) => updateOrganization("city", event.target.value)} placeholder="Rennes" /></label><label>E-mail <span>*</span><input required type="email" maxLength={180} value={organization?.email ?? ""} onChange={(event) => updateOrganization("email", event.target.value)} placeholder="bonjour@mon-entreprise.fr" /></label><label>Téléphone<input type="tel" maxLength={60} value={organization?.phone ?? ""} onChange={(event) => updateOrganization("phone", event.target.value)} placeholder="06 00 00 00 00" /></label><label className="client-onboarding__field-wide">Site web<input type="url" value={organization?.website ?? ""} onChange={(event) => updateOrganization("website", event.target.value)} placeholder="https://mon-site.fr" /></label></div><details className="client-onboarding__optional"><summary>Ajouter les coordonnées bancaires maintenant <span>Facultatif</span></summary><div className="client-onboarding__field-grid"><label className="client-onboarding__field-wide">IBAN<input value={organization?.iban ?? ""} onChange={(event) => updateOrganization("iban", event.target.value)} placeholder="FR76…" /></label><label>BIC<input value={organization?.bic ?? ""} onChange={(event) => updateOrganization("bic", event.target.value)} /></label><label>Titulaire du compte<input value={organization?.bankAccountHolder ?? ""} onChange={(event) => updateOrganization("bankAccountHolder", event.target.value)} /></label></div></details></div> : null}
            {step === 3 ? <div><span className="client-onboarding__eyebrow">Étape 3 · Vos hébergements</span><h1>Présentez vos gîtes.</h1><p className="client-onboarding__intro">Commençons avec les informations essentielles. Photos, tarifs et détails pourront être ajoutés ensuite.</p><div className="client-onboarding__lodgings">{draft.gites.map((gite, index) => <article className="client-onboarding__lodging" key={index}><div className="client-onboarding__lodging-heading"><span className="client-onboarding__lodging-icon">⌂</span><div><small>Hébergement {index + 1}</small><h2>{gite.name || "Votre nouveau gîte"}</h2></div>{draft.gites.length > 1 ? <button type="button" className="client-onboarding__quiet-button" onClick={() => setDraft({ ...draft, gites: draft.gites.filter((_, position) => position !== index) })}>Retirer</button> : null}</div><div className="client-onboarding__field-grid"><label>Nom du gîte <span>*</span><input autoFocus={index === 0} required maxLength={160} value={gite.name} onChange={(event) => updateLodging(index, { name: event.target.value })} placeholder="Ex. La Maison des Chênes" /></label><label>Capacité maximale <span>*</span><input required type="number" min="1" max="100" value={gite.capacity} onChange={(event) => updateLodging(index, { capacity: Number(event.target.value) })} /></label><label className="client-onboarding__field-wide">Adresse du gîte <span>*</span><input required maxLength={240} value={gite.address} onChange={(event) => updateLodging(index, { address: event.target.value })} placeholder="Numéro, rue et commune" /></label><label>Préfixe des contrats <span>*</span><input required minLength={2} maxLength={12} pattern="[A-Za-z0-9_-]+" value={gite.contractPrefix} onChange={(event) => updateLodging(index, { contractPrefix: event.target.value.toUpperCase() })} /><small>Ex. GIT1, utilisé dans les références.</small></label></div></article>)}</div>{draft.gites.length < Math.min(maxGites ?? 10, 10) ? <button type="button" className="client-onboarding__add" onClick={() => setDraft({ ...draft, gites: [...draft.gites, emptyLodging(draft.gites.length)] })}><span>+</span> Ajouter un autre gîte</button> : null}{maxGites !== null ? <p className="client-onboarding__quota">Votre forfait comprend jusqu’à {maxGites} gîte{maxGites > 1 ? "s" : ""}.</p> : null}</div> : null}
            {step === 4 ? <div><span className="client-onboarding__eyebrow">Étape 4 · Taxe de séjour</span><h1>Réglez la taxe de séjour dès le départ.</h1><p className="client-onboarding__intro">Pour chaque gîte ou chambre d’hôtes, indiquez si la taxe de séjour s’applique, même lorsqu’une plateforme la collecte. Si oui, renseignez le barème maintenant : il servira aux calculs et aux rapports dès les premières réservations.</p><div className="client-onboarding__lodgings">{draft.gites.map((gite, index) => <article className="client-onboarding__lodging" key={index}><div className="client-onboarding__lodging-heading"><span className="client-onboarding__lodging-icon">⌂</span><div><small>Hébergement {index + 1}</small><h2>{gite.name}</h2></div></div><fieldset className="client-onboarding__tax-choice"><legend>Cet hébergement est-il soumis à la taxe de séjour ? <span>*</span></legend><label><input type="radio" name={`tourist-tax-${index}`} checked={gite.touristTaxStatus === "applicable"} onChange={() => updateLodging(index, { touristTaxStatus: "applicable" })} />Oui, configurer le barème</label><label><input type="radio" name={`tourist-tax-${index}`} checked={gite.touristTaxStatus === "not_applicable"} onChange={() => updateLodging(index, { touristTaxStatus: "not_applicable" })} />Non, pas pour cet hébergement</label></fieldset>{gite.touristTaxStatus === "applicable" ? <TouristTaxSettingsEditor idPrefix={`onboarding-tax-${index}`} value={gite.touristTaxSettings} onChange={(touristTaxSettings) => updateLodging(index, { touristTaxSettings })} /> : null}</article>)}</div><div className="client-onboarding__help"><span>✦</span><p>Le barème est propre à chaque hébergement. Vérifiez le tarif et la collectivité auprès de votre portail de déclaration. Vous pourrez corriger ces réglages dans la fiche du gîte.</p></div></div> : null}
            {step === 5 ? <div><span className="client-onboarding__eyebrow">Dernière étape</span><h1>Votre espace est presque prêt.</h1><p className="client-onboarding__intro">Vérifiez les informations principales. Vous pourrez tout ajuster depuis les paramètres et les fiches des gîtes.</p><div className="client-onboarding__summary"><div><span>Votre entreprise</span><strong>{organization?.tradeName}</strong><small>{organization?.legalName}</small><small>{organization?.addressLine1}, {organization?.postalCode} {organization?.city}</small><button type="button" onClick={() => setStep(1)}>Modifier</button></div><div><span>Vos gîtes</span><strong>{draft.gites.length} hébergement{draft.gites.length > 1 ? "s" : ""}</strong>{draft.gites.map((gite, index) => <small key={index}>{gite.name} · {gite.capacity} personne{gite.capacity > 1 ? "s" : ""}</small>)}<button type="button" onClick={() => setStep(3)}>Modifier</button></div><div><span>Taxe de séjour</span>{draft.gites.map((gite, index) => <small key={index}>{gite.name} · {gite.touristTaxStatus === "applicable" ? "Barème configuré" : "Non applicable"}</small>)}<button type="button" onClick={() => setStep(4)}>Modifier</button></div></div><div className="client-onboarding__help"><span>✦</span><p>Après l’ouverture, pensez aux photos, aux tarifs et à vos informations fiscales. Le barème de taxe de séjour de chaque hébergement concerné est enregistré. Vérifiez aussi les règles de collecte selon l’origine des réservations dans <strong>Paramètres → Taxe de séjour</strong> avant vos premières réservations.</p></div></div> : null}
            {error ? <div className="client-onboarding__error" role="alert">{error}</div> : null}
            <div className="client-onboarding__actions">{step > 0 ? <button type="button" className="client-onboarding__back" disabled={busy} onClick={() => { setError(""); setStep(Math.max(0, step - 1)); }}>← Retour</button> : <span />} {step < 5 ? <form onSubmit={continueTo}><button type="submit" disabled={busy}>{busy ? "Enregistrement…" : step === 0 ? "C’est parti" : "Continuer"} <span aria-hidden="true">→</span></button></form> : <button type="button" disabled={busy} onClick={() => void finish()}>{busy ? "Création de votre espace…" : "Ouvrir mon espace"} <span aria-hidden="true">→</span></button>}</div>
          </>}
        </div>
      </section>
    </div>
  </main>;
}
