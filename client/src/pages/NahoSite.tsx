import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

type DemoView = "aujourdhui" | "reservations" | "contrats";

const stays = [
  { guest: "Camille Martin", place: "La Maison des Pins", dates: "12–19 juillet", status: "Confirmée", amount: "840 €" },
  { guest: "Sofia Bernard", place: "Le Petit Jardin", dates: "15–22 juillet", status: "À confirmer", amount: "695 €" },
  { guest: "Noé Petit", place: "La Maison des Pins", dates: "23–30 juillet", status: "Confirmée", amount: "910 €" },
];

const tasks = [
  { label: "Préparer l’arrivée de Camille", detail: "La Maison des Pins · 12 juillet" },
  { label: "Vérifier le ménage", detail: "Le Petit Jardin · 15 juillet" },
  { label: "Envoyer le contrat à Sofia", detail: "Le Petit Jardin · avant le 16 juillet" },
];

const logoOptions = [
  { title: "Le lien", file: "/naho-mark.svg", description: "Un N qui relie les personnes, les lieux et les étapes du séjour.", tag: "Identité proposée" },
  { title: "L’escale", file: "/naho-mark-escale.svg", description: "Une maison accueillante, facile à reconnaître au premier regard.", tag: "Autre piste" },
  { title: "Le carnet", file: "/naho-mark-carnet.svg", description: "Le clin d’œil aux documents et aux détails bien rangés.", tag: "Autre piste" },
];

function Wordmark({ compact = false }: { compact?: boolean }) {
  return <span className={`naho-wordmark${compact ? " naho-wordmark--compact" : ""}`}><img src="/naho-mark.svg" alt="" /><span>Naho</span></span>;
}

function SiteHeader({ demo }: { demo: boolean }) {
  return <header className="naho-site__header">
    <Link className="naho-site__brand" to="/decouvrir" aria-label="Naho, accueil"><Wordmark /></Link>
    <nav aria-label="Navigation Naho">
      <Link to="/decouvrir#pourquoi">Le logiciel</Link>
      <Link to="/decouvrir#identite">Les logos</Link>
      <Link to={demo ? "/decouvrir" : "/demo"} className="naho-site__nav-demo">{demo ? "Présentation" : "Essayer la démo"}</Link>
      <Link to="/" className="naho-site__nav-login">Se connecter</Link>
    </nav>
  </header>;
}

function SiteFooter() {
  return <footer className="naho-site__footer"><Wordmark compact /><span>La gestion locative, à hauteur de personne.</span><Link to="/">Accéder à mon espace</Link></footer>;
}

function MiniDashboard() {
  return <div className="naho-preview" aria-label="Aperçu illustratif de Naho">
    <div className="naho-preview__top"><Wordmark compact /><span>La Maison des Pins <i /> Le Petit Jardin</span></div>
    <div className="naho-preview__body"><aside><strong>Aujourd’hui</strong><span>Réservations</span><span>Calendrier</span><span>Contrats</span><span>Tâches</span></aside>
      <div className="naho-preview__content"><small>VOTRE ACTIVITÉ EN UN COUP D’ŒIL</small><h3>Bonjour, Marion</h3><p>Voilà ce qui compte pour vos prochains séjours.</p>
        <div className="naho-preview__stats"><div><b>3</b><span>séjours à venir</span></div><div><b>1</b><span>contrat à envoyer</span></div><div><b>2</b><span>tâches à suivre</span></div></div>
        <div className="naho-preview__card"><span>PROCHAINE ARRIVÉE</span><strong>Camille Martin</strong><small>La Maison des Pins · 12 juillet</small><em>Contrat signé</em></div>
      </div>
    </div>
  </div>;
}

function Landing() {
  return <>
    <section className="naho-hero">
      <div className="naho-hero__copy"><span className="naho-eyebrow">Pour celles et ceux qui accueillent</span><h1>Vos séjours bien suivis.<br /><em>Vos journées plus simples.</em></h1><p>Naho rassemble vos réservations, vos contrats et les choses à faire au même endroit. Vous savez où vous en êtes, sans passer votre journée à chercher une information.</p><div className="naho-hero__actions"><Link className="naho-button" to="/demo">Essayer la démo</Link><a className="naho-text-link" href="#pourquoi">Découvrir Naho</a></div><small>Une démo libre avec des données fictives. Aucun compte à créer.</small></div>
      <div className="naho-hero__visual"><div className="naho-hero__visual-label">UN ESPACE CLAIR POUR VOTRE ACTIVITÉ</div><MiniDashboard /><div className="naho-hero__note"><span>✓</span><div><strong>Tout est au bon endroit</strong><small>Du premier contact au départ du voyageur.</small></div></div></div>
    </section>
    <section className="naho-intro" id="pourquoi"><div><span className="naho-eyebrow">Le quotidien, concrètement</span><h2>Moins de petites choses à retenir. Plus de temps pour bien recevoir.</h2></div><p>Une arrivée approche. Un contrat attend une signature. Le ménage est à vérifier. Naho vous montre la suite, avec les informations utiles sous les yeux.</p></section>
    <section className="naho-features" aria-label="Ce que Naho vous aide à faire"><article><span className="naho-feature-icon">▦</span><h3>Voir les séjours</h3><p>Retrouvez les dates, les voyageurs et les hébergements dans un planning lisible.</p></article><article><span className="naho-feature-icon">▤</span><h3>Préparer les documents</h3><p>Créez vos contrats, devis et factures à partir des informations du séjour.</p></article><article><span className="naho-feature-icon">✓</span><h3>Suivre ce qui reste à faire</h3><p>Gardez les arrivées, les départs et les interventions dans votre ligne de mire.</p></article></section>
    <section className="naho-story"><div className="naho-story__text"><span className="naho-eyebrow">Un fil simple</span><h2>De la demande au séjour, sans perdre le fil.</h2><p>Chaque étape trouve sa place. L’équipe voit ce qu’elle doit faire, et vous gardez une vue d’ensemble.</p><Link className="naho-button naho-button--outline" to="/demo">Parcourir un exemple</Link></div><div className="naho-story__steps"><div><span>01</span><strong>Une réservation arrive</strong><p>Vous retrouvez le voyageur, les dates et le logement.</p></div><div><span>02</span><strong>Le contrat se prépare</strong><p>Les informations utiles sont réunies pour avancer.</p></div><div><span>03</span><strong>Le séjour se suit</strong><p>Les tâches du jour restent visibles jusqu’au départ.</p></div></div></section>
    <section className="naho-identity" id="identite"><div className="naho-identity__intro"><span className="naho-eyebrow">L’identité de Naho</span><h2>Trois idées pour un même esprit.</h2><p>Un nom court, chaleureux et facile à retenir. Voici trois directions de logo. « Le lien » habille cette première version du logiciel ; les deux autres restent proposées à votre choix.</p></div><div className="naho-identity__grid">{logoOptions.map((option) => <article key={option.title}><div className="naho-identity__logo"><img src={option.file} alt={`Logo ${option.title}`} /><span>Naho</span></div><small>{option.tag}</small><h3>{option.title}</h3><p>{option.description}</p></article>)}</div></section>
    <section className="naho-cta"><span className="naho-eyebrow">À vous de voir</span><h2>Faites un tour dans Naho.</h2><p>Quelques réservations fictives, des tâches et un exemple de contrat vous attendent. Cliquez, explorez, prenez vos repères.</p><Link className="naho-button naho-button--light" to="/demo">Ouvrir la démo</Link></section>
  </>;
}

function Demo() {
  const [view, setView] = useState<DemoView>("aujourdhui");
  const [doneTasks, setDoneTasks] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [selectedGuest, setSelectedGuest] = useState(0);
  const visibleStays = stays.filter((stay) => `${stay.guest} ${stay.place}`.toLocaleLowerCase("fr").includes(search.toLocaleLowerCase("fr")));
  const selectTask = (index: number) => setDoneTasks((current) => current.includes(index) ? current.filter((value) => value !== index) : [...current, index]);

  return <>
    <div className="naho-demo-banner"><strong>Démo Naho</strong><span>Toutes les personnes, les adresses et les réservations présentées ici sont fictives. Rien n’est enregistré.</span></div>
    <section className="naho-demo-intro"><span className="naho-eyebrow">Explorez à votre rythme</span><h1>Bienvenue dans un espace Naho.</h1><p>Choisissez une rubrique. Vous pouvez chercher une réservation, cocher une tâche et regarder un contrat d’exemple.</p></section>
    <section className="naho-demo-app" aria-label="Démonstration interactive de Naho">
      <aside className="naho-demo-app__sidebar"><div className="naho-demo-app__workspace"><span>ESPACE EXEMPLE</span><strong>Les Maisons du Parc</strong><small>2 hébergements</small></div><nav aria-label="Rubriques de la démo"><button type="button" className={view === "aujourdhui" ? "is-active" : ""} onClick={() => setView("aujourdhui")}>Aujourd’hui</button><button type="button" className={view === "reservations" ? "is-active" : ""} onClick={() => setView("reservations")}>Réservations</button><button type="button" className={view === "contrats" ? "is-active" : ""} onClick={() => setView("contrats")}>Contrats</button></nav><p>Un aperçu avec des exemples. Pour utiliser Naho avec vos propres données, connectez-vous à votre espace.</p></aside>
      <div className="naho-demo-app__main">
        {view === "aujourdhui" && <><div className="naho-demo-app__heading"><div><small>VUE D’ENSEMBLE</small><h2>Bonjour, Marion</h2><p>Les prochaines étapes de vos séjours.</p></div><span>Exemple fictif</span></div><div className="naho-demo-stats"><article><strong>3</strong><span>réservations à venir</span></article><article><strong>1</strong><span>contrat à préparer</span></article><article><strong>{tasks.length - doneTasks.length}</strong><span>tâches à suivre</span></article></div><div className="naho-demo-columns"><article className="naho-demo-panel"><h3>À faire</h3><p>Cochez une tâche pour voir le suivi se mettre à jour.</p><div className="naho-demo-tasks">{tasks.map((task, index) => <label key={task.label} className={doneTasks.includes(index) ? "is-done" : ""}><input type="checkbox" checked={doneTasks.includes(index)} onChange={() => selectTask(index)} /><span><strong>{task.label}</strong><small>{task.detail}</small></span></label>)}</div></article><article className="naho-demo-panel"><h3>Prochaine arrivée</h3><div className="naho-demo-arrival"><span className="naho-demo-arrival__date">12 <small>JUIL.</small></span><div><strong>Camille Martin</strong><span>La Maison des Pins</span><small>7 nuits · 2 voyageurs</small></div></div><div className="naho-demo-panel__foot">Contrat signé <span>✓</span></div><button type="button" className="naho-demo-inline" onClick={() => setView("reservations")}>Voir les réservations</button></article></div></>}
        {view === "reservations" && <><div className="naho-demo-app__heading"><div><small>LES SÉJOURS</small><h2>Réservations</h2><p>Les informations essentielles, sans fouiller vos messages.</p></div><span>3 exemples</span></div><label className="naho-demo-search">Rechercher un voyageur ou un hébergement<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Essayez « Camille »" /></label><div className="naho-demo-list">{visibleStays.length ? visibleStays.map((stay) => <article key={stay.guest}><div className="naho-demo-avatar" aria-hidden="true">{stay.guest.slice(0, 1)}</div><div><strong>{stay.guest}</strong><small>{stay.place} · {stay.dates}</small></div><span className={stay.status === "Confirmée" ? "naho-demo-status" : "naho-demo-status naho-demo-status--waiting"}>{stay.status}</span><b>{stay.amount}</b></article>) : <p className="naho-demo-empty">Aucune réservation ne correspond à cette recherche.</p>}</div></>}
        {view === "contrats" && <><div className="naho-demo-app__heading"><div><small>LES DOCUMENTS</small><h2>Contrats</h2><p>Un exemple pour voir les informations regroupées.</p></div><span>Aperçu fictif</span></div><div className="naho-demo-contract"><div className="naho-demo-contract__select"><h3>Choisissez un séjour</h3>{stays.map((stay, index) => <button type="button" key={stay.guest} className={selectedGuest === index ? "is-active" : ""} onClick={() => setSelectedGuest(index)}><strong>{stay.guest}</strong><small>{stay.place} · {stay.dates}</small></button>)}</div><div className="naho-demo-contract__paper"><div className="naho-demo-contract__paper-head"><strong>Les Maisons du Parc</strong><span>EXEMPLE DE CONTRAT</span></div><h3>Contrat de location saisonnière</h3><p><strong>Voyageur</strong><span>{stays[selectedGuest].guest}</span></p><p><strong>Hébergement</strong><span>{stays[selectedGuest].place}</span></p><p><strong>Séjour</strong><span>{stays[selectedGuest].dates}</span></p><p><strong>Montant du séjour</strong><span>{stays[selectedGuest].amount}</span></p><div className="naho-demo-contract__paper-foot">Aperçu illustratif · aucun document réel n’est créé</div></div></div></>}
      </div>
    </section>
    <div className="naho-demo-outro"><p>Vous avez fait le tour ? Retrouvez le reste de Naho dans la présentation.</p><Link className="naho-button naho-button--outline" to="/decouvrir">Retour à la présentation</Link></div>
  </>;
}

export default function NahoSite({ demo = false }: { demo?: boolean }) {
  const location = useLocation();
  useEffect(() => {
    document.title = demo ? "Démo · Naho" : "Naho · La gestion locative, simplement";
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (meta) meta.content = demo ? "Explorez Naho avec des réservations et des contrats fictifs, sans créer de compte." : "Naho réunit vos réservations, contrats et tâches pour simplifier votre gestion locative.";
  }, [demo]);

  useEffect(() => {
    if (!location.hash) return;
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (!target) return;
    const frame = window.requestAnimationFrame(() => target.scrollIntoView());
    return () => window.cancelAnimationFrame(frame);
  }, [location.hash, location.pathname]);

  return <div className="naho-site"><SiteHeader demo={demo} /><main>{demo ? <Demo /> : <Landing />}</main><SiteFooter /></div>;
}
