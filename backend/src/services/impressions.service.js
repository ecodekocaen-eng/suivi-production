// ─────────────────────────────────────────────────────────────
//  Service impression : file des transferts à imprimer, suivie par
//  l'agent du PC atelier (Edge Print). Quand toutes les lignes d'une
//  commande sont imprimées, elle passe seule en « Impression OK ».
// ─────────────────────────────────────────────────────────────
import crypto from 'node:crypto';
import { prisma } from '../prisma.js';
import { addLog } from './log.service.js';
import { updateCommande, typesNonComptes, estAccessoire, apercusDesModeles, masqueEcodeko, estAdmin } from './commandes.service.js';
import { LOG_ACTIONS, IMPRIMANTES, IMPRIMANTE_NUMEROS, faiteParEcodeko } from '../constants.js';

// Bornes d'un envoi.
const QUANTITE_MAX = 2000;
const VISUELS_MAX = 200;
// Sans nouvelles de l'agent depuis ce délai, le PC atelier est affiché hors ligne.
const DELAI_EN_LIGNE_MS = 90 * 1000;
// Commandes affichées dans « Envois récents ».
const COMMANDES_RECENTES = 30;
// Envois que l'agent doit encore déposer (EN_FILE) ou surveiller (ENVOYE).
const STATUTS_ACTIFS = ['EN_FILE', 'ENVOYE'];
// Envois pas encore aboutis : on peut les annuler ou les marquer imprimés.
const STATUTS_OUVERTS = [...STATUTS_ACTIFS, 'ERREUR'];
// État affiché pour une commande : ce qui demande le plus d'attention d'abord.
const PRIORITE_ETATS = ['ERREUR', 'EN_FILE', 'ENVOYE', 'IMPRIME', 'ANNULE'];
// États que l'agent peut signaler, selon l'état courant. Un envoi annulé
// ou déjà imprimé n'est jamais écrasé.
const TRANSITIONS_AGENT = {
  ENVOYE: ['EN_FILE', 'ERREUR'],
  IMPRIME: ['EN_FILE', 'ENVOYE', 'ERREUR'],
  ERREUR: ['EN_FILE', 'ENVOYE'],
};

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const texteCourt = (s, max = 300) => (s == null ? null : String(s).trim().slice(0, max) || null);
const nomImprimante = (code) => `imprimante ${IMPRIMANTE_NUMEROS[code] ?? code}`;

async function trouverEnvoi(id) {
  const envoi = await prisma.impression.findUnique({ where: { id: Number(id) } });
  if (!envoi) throw httpError(404, 'Envoi introuvable.');
  return envoi;
}

// Crée un lot d'impression : [{ fichierId, quantite, imprimante }]. Les visuels
// peuvent venir de plusieurs commandes (page Impression), et un même visuel
// peut être réparti entre les deux imprimantes. L'`imprimante` commune sert
// aux éléments qui n'en précisent pas.
export async function creerEnvoi({ imprimante, elements } = {}, user) {
  if (!Array.isArray(elements) || elements.length === 0) throw httpError(400, 'Aucun visuel à imprimer.');
  if (elements.length > VISUELS_MAX) throw httpError(400, `Trop de visuels en un envoi (${VISUELS_MAX} au maximum).`);

  const demandes = elements.map((e) => ({
    fichierId: Number(e?.fichierId), quantite: Number(e?.quantite), imprimante: e?.imprimante ?? imprimante,
  }));
  if (demandes.some((d) => !IMPRIMANTES.includes(d.imprimante))) throw httpError(400, 'Choisissez l’imprimante 1 ou 2.');
  if (demandes.some((d) => !Number.isInteger(d.fichierId) || !Number.isInteger(d.quantite)
      || d.quantite < 1 || d.quantite > QUANTITE_MAX)) {
    throw httpError(400, `Quantité invalide : de 1 à ${QUANTITE_MAX} transferts par visuel.`);
  }
  const cles = new Set(demandes.map((d) => `${d.fichierId}-${d.imprimante}`));
  if (cles.size !== demandes.length) throw httpError(400, 'Un même visuel figure deux fois sur la même imprimante.');

  const ids = [...new Set(demandes.map((d) => d.fichierId))];
  const [fichiers, accessoires] = await Promise.all([
    prisma.fichier.findMany({
      where: { id: { in: ids }, categorie: 'VISUEL' },
      include: { commande: { select: { supprime: true, atelier: true } }, ligne: { select: { typeMug: true } } },
    }),
    typesNonComptes(),
  ]);
  // Une commande faite par ECO'DEKO n'existe pas pour un non-admin.
  const visibles = estAdmin(user) ? fichiers : fichiers.filter((f) => !faiteParEcodeko(f.commande));
  if (visibles.length !== ids.length) throw httpError(404, 'Visuel introuvable : il a peut-être été supprimé entre-temps.');
  if (fichiers.some((f) => f.commande.supprime)) throw httpError(400, 'Commande à la corbeille : impression impossible.');
  // Les accessoires (étiquettes…) ne passent pas sur les imprimantes de sublimation.
  const accessoire = fichiers.find((f) => estAccessoire(f.ligne, accessoires));
  if (accessoire) {
    throw httpError(400, `« ${accessoire.nom} » est le visuel d’une ligne ${accessoire.ligne.typeMug} : il ne s’imprime pas en sublimation.`);
  }

  const parId = new Map(fichiers.map((f) => [f.id, f]));
  const lot = crypto.randomUUID();
  const creees = await prisma.$transaction(demandes.map((d) => {
    const f = parId.get(d.fichierId);
    return prisma.impression.create({
      data: {
        commandeId: f.commandeId, ligneId: f.ligneId, fichierId: f.id, fichierNom: f.nom,
        quantite: d.quantite, imprimante: d.imprimante, lot, creeParId: user.id, creeParNom: user.nom,
      },
    });
  }));

  // Une ligne d'historique par commande concernée.
  const parCommande = new Map();
  for (const i of creees) {
    const c = parCommande.get(i.commandeId) || { transferts: 0, visuels: new Set(), parImprimante: new Map() };
    c.transferts += i.quantite;
    c.visuels.add(i.fichierId);
    c.parImprimante.set(i.imprimante, (c.parImprimante.get(i.imprimante) || 0) + i.quantite);
    parCommande.set(i.commandeId, c);
  }
  for (const [commandeId, c] of parCommande) {
    const repartition = [...c.parImprimante];
    const ou = repartition.length === 1
      ? ` sur l'${nomImprimante(repartition[0][0])}`
      : `, dont ${repartition.map(([code, n]) => `${n} sur l'${nomImprimante(code)}`).join(' et ')}`;
    await addLog({
      action: LOG_ACTIONS.IMPRESSION_DEMANDEE,
      detail: `Envoi à l'impression : ${pluriel(c.transferts, 'transfert')} (${pluriel(c.visuels.size, 'visuel')})${ou}`,
      userId: user.id,
      commandeId,
    });
  }
  return creees;
}

// Envois d'une commande (fiche commande), du plus récent au plus ancien.
export function impressionsDeCommande(commandeId) {
  return prisma.impression.findMany({
    where: { commandeId: Number(commandeId) },
    orderBy: { createdAt: 'desc' },
  });
}

// État du PC atelier (agent) : en ligne ou non, imprimantes déclarées.
export async function etatPoste() {
  const poste = await prisma.posteImpression.findFirst({ orderBy: { derniereVue: 'desc' } });
  if (!poste) return { connu: false, enLigne: false, imprimantes: [] };
  let imprimantes = [];
  try { imprimantes = JSON.parse(poste.imprimantes || '[]'); } catch { /* JSON illisible : liste vide */ }
  return {
    connu: true,
    nom: poste.nom,
    version: poste.version,
    derniereVue: poste.derniereVue,
    enLigne: Date.now() - poste.derniereVue.getTime() < DELAI_EN_LIGNE_MS,
    imprimantes,
  };
}

// Envoi en erreur refait depuis, par un envoi plus récent du même visuel. Un envoi
// du même lot n'est pas une reprise : c'est l'autre part d'un visuel réparti.
const estRefait = (envoi, envois) => envoi.statut === 'ERREUR' && envois.some((e) => e.fichierId === envoi.fichierId
  && e.lot !== envoi.lot && e.id > envoi.id && e.statut !== 'ANNULE');

// Envois qui font l'état d'une commande (du plus récent au plus ancien) : ni annulés,
// ni en erreur puis refaits. Si tout est annulé : le dernier lot.
function envoisQuiComptent(envois) {
  const vivants = envois.filter((e) => e.statut !== 'ANNULE' && !estRefait(e, envois));
  return vivants.length ? vivants : envois.filter((e) => e.lot === envois[0].lot);
}

// Ce qu'on peut relancer d'un coup : les erreurs, ou tout le dernier lot s'il a été annulé.
function envoisARelancer(envois) {
  const comptent = envoisQuiComptent(envois);
  return comptent.every((e) => e.statut === 'ANNULE') ? comptent : comptent.filter((e) => e.statut === 'ERREUR');
}

// Une ligne de « Envois récents » : une commande, ses envois et leur résumé.
function resumeCommande(envois) {
  const comptent = envoisQuiComptent(envois);
  const visuels = new Map(); // visuel → tous ses envois sont imprimés ?
  for (const e of comptent) {
    const cle = e.fichierId ?? e.fichierNom;
    visuels.set(cle, (visuels.get(cle) ?? true) && e.statut === 'IMPRIME');
  }
  return {
    id: envois[0].commandeId,
    commande: envois[0].commande,
    createdAt: comptent[0].createdAt,
    creeParNom: comptent[0].creeParNom,
    statut: PRIORITE_ETATS.find((s) => comptent.some((e) => e.statut === s)),
    imprimantes: [...new Set(comptent.map((e) => e.imprimante))].sort(),
    visuels: visuels.size,
    visuelsImprimes: [...visuels.values()].filter(Boolean).length,
    transferts: comptent.reduce((s, e) => s + e.quantite, 0),
    ouverts: comptent.filter((e) => STATUTS_OUVERTS.includes(e.statut)).length,
    aRelancer: envoisARelancer(envois).length,
    envois,
  };
}

// Les dernières commandes envoyées, avec tous leurs envois.
async function envoisRecents(user) {
  const recentes = await prisma.impression.groupBy({
    by: ['commandeId'],
    _max: { createdAt: true },
    orderBy: { _max: { createdAt: 'desc' } },
    take: COMMANDES_RECENTES,
  });
  const envois = await prisma.impression.findMany({
    where: { commandeId: { in: recentes.map((r) => r.commandeId) } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { commande: { select: { id: true, reference: true, client: true, atelier: true } } },
  });
  // Les commandes faites par ECO'DEKO ne sont visibles que des admins.
  const visibles = estAdmin(user) ? envois : envois.filter((e) => !faiteParEcodeko(e.commande));
  return recentes
    .map((r) => visibles.filter((e) => e.commandeId === r.commandeId))
    .filter((liste) => liste.length > 0)
    .map(resumeCommande);
}

// Page « Impression » : commandes en attente qui ont des visuels à sublimer (hors
// accessoires : étiquettes…), derniers envois regroupés par commande, état du PC atelier.
export async function fileImpression(user) {
  const [commandes, envois, poste, accessoires] = await Promise.all([
    prisma.commande.findMany({
      where: {
        supprime: false, batEnAttente: false, statut: 'En attente', fichiers: { some: { categorie: 'VISUEL' } },
        ...(estAdmin(user) ? {} : { AND: [masqueEcodeko] }),
      },
      orderBy: [{ dateLivraison: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      take: 100,
      select: {
        id: true, reference: true, client: true, nom: true, designation: true, quantite: true,
        typeMug: true, statut: true, dateLivraison: true, dateSortieTexte: true,
        lignes: { orderBy: { ordre: 'asc' }, select: { id: true, visuel: true, typeMug: true, quantite: true } },
        fichiers: {
          where: { categorie: 'VISUEL' },
          orderBy: { createdAt: 'asc' },
          select: { id: true, nom: true, type: true, taille: true, categorie: true, ligneId: true },
        },
        impressions: {
          orderBy: { createdAt: 'desc' },
          select: { id: true, fichierId: true, ligneId: true, lot: true, statut: true, imprimante: true, quantite: true, createdAt: true, imprimeAt: true },
        },
      },
    }),
    envoisRecents(user),
    etatPoste(),
    typesNonComptes(),
  ]);
  // Les visuels des lignes d'accessoires ne sont ni proposés ni comptés ; une commande
  // qui n'a que ceux-là n'a rien à imprimer.
  const aImprimer = commandes.map((c) => {
    const exclues = new Set(c.lignes.filter((l) => estAccessoire(l, accessoires)).map((l) => l.id));
    return exclues.size ? { ...c, fichiers: c.fichiers.filter((f) => !exclues.has(f.ligneId)) } : c;
  }).filter((c) => c.fichiers.length > 0);
  // Vignettes déjà prêtes (visuels de la base de données). Sans elles, le navigateur
  // rend le PDF : un souci ici ne doit pas priver l'atelier de sa file d'impression.
  const apercus = await apercusDesModeles(aImprimer.flatMap((c) => c.fichiers)).catch((err) => {
    console.error('Aperçus des modèles :', err.message);
    return {};
  });
  return { aImprimer, envois, poste, apercus };
}

// Envoi qui retient sa ligne : encore en file ou dans Edge Print, ou en erreur
// sans avoir été refait depuis.
const retientSaLigne = (envoi, envois) => STATUTS_ACTIFS.includes(envoi.statut)
  || (envoi.statut === 'ERREUR' && !estRefait(envoi, envois));

// Passage de la commande en « Impression OK » si toutes ses lignes (hors accessoires)
// ont été imprimées.
async function verifierCommande(commandeId, userId) {
  const commande = await prisma.commande.findUnique({
    where: { id: commandeId },
    include: {
      lignes: { select: { id: true, typeMug: true } },
      fichiers: { where: { categorie: 'VISUEL' }, select: { ligneId: true } },
      impressions: { select: { id: true, ligneId: true, fichierId: true, lot: true, statut: true } },
    },
  });
  if (!commande || commande.supprime || commande.statut !== 'En attente') return;

  const accessoires = await typesNonComptes();
  // Comme pour « À compléter » (manquesDeCommande) : une ligne de mugs sans visuel reste
  // à imprimer, sauf si des visuels non rattachés à une ligne peuvent la couvrir.
  const couvertes = new Set(commande.fichiers.map((f) => f.ligneId));
  const aImprimer = commande.lignes.filter((l) => !accessoires.has((l.typeMug || '').trim().toUpperCase())
    && (couvertes.has(l.id) || !couvertes.has(null)));
  const imprimees = new Set(commande.impressions.filter((i) => i.statut === 'IMPRIME').map((i) => i.ligneId));
  const retenues = new Set(commande.impressions.filter((i) => retientSaLigne(i, commande.impressions)).map((i) => i.ligneId));
  // Visuels au niveau de la commande (sans ligne) : un visuel imprimé suffit.
  const complete = aImprimer.length > 0
    ? aImprimer.every((l) => imprimees.has(l.id) && !retenues.has(l.id))
    : imprimees.size > 0 && retenues.size === 0;
  if (complete) await updateCommande(commande.id, { statut: 'Impression OK' }, userId);
}

// Après chaque visuel imprimé : historique, puis contrôle de la commande.
async function apresImpression(envoi, userId) {
  await addLog({
    action: LOG_ACTIONS.IMPRESSION_TERMINEE,
    detail: `Imprimé : « ${envoi.fichierNom} » × ${envoi.quantite} (${nomImprimante(envoi.imprimante)})`,
    userId,
    commandeId: envoi.commandeId,
  });
  await verifierCommande(envoi.commandeId, userId);
}

// Annulation par un utilisateur. Si le visuel est déjà dans Edge Print,
// le travail doit aussi y être supprimé (l'agent n'y touche pas).
export async function annuler(id, user) {
  const envoi = await trouverEnvoi(id);
  if (!['EN_FILE', 'ENVOYE', 'ERREUR'].includes(envoi.statut)) throw httpError(400, 'Cet envoi ne peut plus être annulé.');
  const maj = await prisma.impression.update({
    where: { id: envoi.id },
    data: { statut: 'ANNULE', message: texteCourt(`Annulé par ${user.nom}`) },
  });
  await addLog({
    action: LOG_ACTIONS.IMPRESSION_ANNULEE,
    detail: `Impression de « ${envoi.fichierNom} » annulée`,
    userId: user.id,
    commandeId: envoi.commandeId,
  });
  return maj;
}

// Relance d'un envoi en erreur ou annulé : nouvel envoi identique (nouvel
// identifiant, pour que l'agent le dépose de nouveau dans Edge Print).
export async function relancer(id, user) {
  const envoi = await trouverEnvoi(id);
  if (!['ERREUR', 'ANNULE'].includes(envoi.statut)) throw httpError(400, 'Seul un envoi en erreur ou annulé peut être relancé.');
  const fichier = envoi.fichierId
    && await prisma.fichier.findUnique({ where: { id: envoi.fichierId }, select: { id: true } });
  if (!fichier) throw httpError(400, 'Le visuel n’existe plus : renvoyez-le depuis la commande.');
  const [nouveau] = await creerEnvoi(
    { imprimante: envoi.imprimante, elements: [{ fichierId: envoi.fichierId, quantite: envoi.quantite }] },
    user,
  );
  return nouveau;
}

// Fin d'impression signalée à la main (agent arrêté, ou fin non détectée).
export async function marquerImprime(id, user) {
  const envoi = await trouverEnvoi(id);
  if (!['EN_FILE', 'ENVOYE', 'ERREUR'].includes(envoi.statut)) throw httpError(400, 'Cet envoi est déjà imprimé ou annulé.');
  const maj = await prisma.impression.update({
    where: { id: envoi.id },
    data: { statut: 'IMPRIME', imprimeAt: new Date(), message: texteCourt(`Marqué imprimé par ${user.nom}`) },
  });
  await apresImpression(maj, user.id);
  return maj;
}

// ── Actions sur toute une commande (« Envois récents ») ──────
// Une seule ligne d'historique, et le rythme d'un seul appel, même pour 45 visuels.

async function envoisDeCommande(commandeId) {
  const envois = await prisma.impression.findMany({
    where: { commandeId: Number(commandeId) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  if (envois.length === 0) throw httpError(404, 'Aucun envoi pour cette commande.');
  return envois;
}

const ouvertsDe = (envois) => envoisQuiComptent(envois).filter((e) => STATUTS_OUVERTS.includes(e.statut));

export async function annulerCommande(commandeId, user) {
  const envois = await envoisDeCommande(commandeId);
  const cibles = ouvertsDe(envois);
  if (cibles.length === 0) throw httpError(400, 'Plus rien à annuler sur cette commande.');
  await prisma.impression.updateMany({
    where: { id: { in: cibles.map((e) => e.id) } },
    data: { statut: 'ANNULE', message: texteCourt(`Annulé par ${user.nom}`) },
  });
  await addLog({
    action: LOG_ACTIONS.IMPRESSION_ANNULEE,
    detail: `Impression annulée : ${pluriel(cibles.length, 'envoi')}`,
    userId: user.id,
    commandeId: cibles[0].commandeId,
  });
  return cibles.length;
}

export async function marquerCommandeImprimee(commandeId, user) {
  const envois = await envoisDeCommande(commandeId);
  const cibles = ouvertsDe(envois);
  if (cibles.length === 0) throw httpError(400, 'Plus rien à marquer imprimé sur cette commande.');
  await prisma.impression.updateMany({
    where: { id: { in: cibles.map((e) => e.id) } },
    data: { statut: 'IMPRIME', imprimeAt: new Date(), message: texteCourt(`Marqué imprimé par ${user.nom}`) },
  });
  await addLog({
    action: LOG_ACTIONS.IMPRESSION_TERMINEE,
    detail: `Marqué imprimé à la main : ${pluriel(cibles.length, 'envoi')}`,
    userId: user.id,
    commandeId: cibles[0].commandeId,
  });
  await verifierCommande(cibles[0].commandeId, user.id);
  return cibles.length;
}

// Relance en un seul lot : les transferts à l'unité repartent regroupés en rangées.
export async function relancerCommande(commandeId, user) {
  const envois = await envoisDeCommande(commandeId);
  const cibles = envoisARelancer(envois);
  if (cibles.length === 0) throw httpError(400, 'Rien à relancer sur cette commande.');
  const parties = [...new Map(cibles.map((e) => [`${e.fichierId}-${e.imprimante}`, e])).values()];
  const [fichiers, accessoires] = await Promise.all([
    prisma.fichier.findMany({
      where: { id: { in: parties.map((e) => e.fichierId).filter(Boolean) } },
      select: { id: true, ligne: { select: { typeMug: true } } },
    }),
    typesNonComptes(),
  ]);
  // Un ancien envoi d'étiquette (accessoire) ne repart pas en sublimation.
  const existants = new Set(fichiers.filter((f) => !estAccessoire(f.ligne, accessoires)).map((f) => f.id));
  const elements = parties.filter((e) => existants.has(e.fichierId))
    .reverse() // retrouve l'ordre de l'envoi d'origine
    .map((e) => ({ fichierId: e.fichierId, quantite: e.quantite, imprimante: e.imprimante }));
  if (elements.length === 0) {
    throw httpError(400, fichiers.length
      ? 'Rien à relancer : ces visuels sont des accessoires (étiquettes…), qui ne s’impriment pas en sublimation.'
      : 'Les visuels n’existent plus : renvoyez-les depuis la commande.');
  }
  const nouveaux = await creerEnvoi({ elements }, user);
  return nouveaux.length;
}

// ── Agent d'impression (PC atelier) ──────────────────────────

// Signe de vie, à chaque passage de l'agent : poste, version, imprimantes.
export async function battement({ poste, version, imprimantes } = {}) {
  const nom = texteCourt(poste, 60) || 'PC atelier';
  const liste = (Array.isArray(imprimantes) ? imprimantes : [])
    .filter((p) => IMPRIMANTES.includes(p?.code))
    .map((p) => ({ code: p.code, libelle: texteCourt(p.libelle, 60) || p.code }));
  const data = { version: texteCourt(version, 30), imprimantes: JSON.stringify(liste), derniereVue: new Date() };
  await prisma.posteImpression.upsert({ where: { nom }, create: { nom, ...data }, update: data });
}

// Travaux de l'agent : envois à déposer (EN_FILE) ou à surveiller (ENVOYE).
export async function travauxPourAgent() {
  const envois = await prisma.impression.findMany({
    where: { statut: { in: STATUTS_ACTIFS } },
    // Un lot est créé d'un coup : l'identifiant garde l'ordre de la liste d'envoi.
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 200,
    include: { commande: { select: { reference: true, client: true } } },
  });
  const [fichiers, lignes] = await Promise.all([
    prisma.fichier.findMany({
      where: { id: { in: envois.map((e) => e.fichierId).filter(Boolean) } },
      select: { id: true, nom: true, taille: true, type: true },
    }),
    prisma.ligneCommande.findMany({
      where: { id: { in: envois.map((e) => e.ligneId).filter(Boolean) } },
      select: { id: true, visuel: true, ordre: true },
    }),
  ]);
  const fichierParId = new Map(fichiers.map((f) => [f.id, f]));
  const ligneParId = new Map(lignes.map((l) => [l.id, l]));
  return envois.map((e) => ({
    id: e.id,
    statut: e.statut,
    imprimante: e.imprimante,
    quantite: e.quantite,
    lot: e.lot,
    createdAt: e.createdAt,
    commande: e.commande,
    ligne: ligneParId.get(e.ligneId) || null,
    fichierNom: e.fichierNom,
    fichier: fichierParId.get(e.fichierId) || null,
  }));
}

// Visuel téléchargeable par l'agent : seulement s'il fait partie d'un envoi en cours.
export async function fichierPourAgent(fichierId) {
  const id = Number(fichierId);
  if (!Number.isInteger(id)) return null;
  const enCours = await prisma.impression.findFirst({
    where: { fichierId: id, statut: { in: STATUTS_ACTIFS } },
    select: { id: true },
  });
  if (!enCours) return null;
  return prisma.fichier.findUnique({ where: { id } });
}

// L'agent signale un changement : ENVOYE (déposé dans Edge Print), IMPRIME, ERREUR.
export async function etatParAgent(id, { etat, message } = {}) {
  if (!TRANSITIONS_AGENT[etat]) throw httpError(400, 'État inconnu.');
  const envoi = await trouverEnvoi(id);
  // Déjà dans cet état, ou annulé / imprimé entre-temps : rien à faire.
  if (!TRANSITIONS_AGENT[etat].includes(envoi.statut)) return envoi;

  const data = { statut: etat, message: texteCourt(message) };
  if (etat === 'ENVOYE') data.envoyeAt = new Date();
  if (etat === 'IMPRIME') data.imprimeAt = new Date();
  const maj = await prisma.impression.update({ where: { id: envoi.id }, data });

  if (etat === 'ERREUR') {
    await addLog({
      action: LOG_ACTIONS.IMPRESSION_ERREUR,
      detail: `Impression de « ${envoi.fichierNom} » en erreur : ${data.message || 'raison inconnue'}`,
      commandeId: envoi.commandeId,
    });
  }
  if (etat === 'IMPRIME') await apresImpression(maj, envoi.creeParId);
  return maj;
}
