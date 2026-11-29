// ─────────────────────────────────────────────────────────────
//  BAT validé par OBJETRAMA → commande de production.
//  Remplit la commande comme une saisie à la main : client OBJETRAMA, nom
//  « OBJ… · client final », type de mug, prix ESAT (0,20 €), prix client
//  (PU du mug sur l'AR), date de sortie, livraison (adresse du bon de commande,
//  n° OBJ), fichiers d'impression sur la ligne, BAT et rendu 3D en documents.
//  Jamais deux fois : ArObjetrama.commandeId garde le lien.
// ─────────────────────────────────────────────────────────────
import { prisma } from '../prisma.js';
import { copyKey, makeFilename } from '../storage.js';
import { dossierFichiers } from './fichiers.service.js';
import { createCommande } from './commandes.service.js';
import { construireAR } from './pennylane/arObjetrama.js';
import { pl, pennylaneConfigure } from './pennylane/client.js';

// Valeurs par défaut, ajustables sans toucher au code (variables d'environnement).
export const OBJ_COMMANDE = {
  client: process.env.OBJETRAMA_CLIENT || 'OBJETRAMA',
  prixEsat: 0.2,
  typeMug: { '671375': 'MUG BLANC AVEC BOITE', '100246': 'MUG BLANC MAT' },
  atelier: process.env.OBJETRAMA_ATELIER || null,
  joursOuvres: 10, // délai annoncé sur l'AR : 10 jours ouvrés après validation du BAT
};

const prix = (s) => Number(String(s ?? '0').replace(/\s/g, '').replace(',', '.')) || 0;
const lire = (s, d) => { try { return JSON.parse(s || ''); } catch { return d; } };

function plusJoursOuvres(date, n) {
  const d = new Date(date);
  while (n > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) n -= 1; }
  return d;
}
const frDate = (d) => d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });

// Prix client unitaire = PU du mug (+ PU de la personnalisation nominative s'il y en a), comme saisi à la main.
// Pris sur le devis Pennylane s'il existe (ce que le client a accepté), sinon sur le bon de commande.
async function prixClient(rec) {
  let lignes = null;
  if (rec.arId && pennylaneConfigure()) {
    try {
      const r = await pl(`/quotes/${rec.arId}/invoice_lines`);
      lignes = (r.items || r || []).map((l) => ({ produit: l.product?.id, label: l.label || '', pu: prix(l.raw_currency_unit_price) }));
    } catch { /* on retombe sur le bon de commande */ }
  }
  if (!lignes) lignes = construireAR(rec).corps.invoice_lines.map((l) => ({ produit: l.product_id, label: l.label || '', pu: prix(l.raw_currency_unit_price) }));
  const mug = lignes.find((l) => l.produit === 10581309 || /^mug/i.test(l.label));
  const perso = lignes.find((l) => l.produit === 11583763 || /personnalisation/i.test(l.label));
  return Math.round(((mug?.pu || 0) + (perso?.pu || 0)) * 10000) / 10000 || null;
}

// Commande déjà saisie à la main pour ce bon (même n° OBJ en livraison) ?
export async function commandeExistante(rec) {
  if (!rec.refObj) return null;
  const l = await prisma.livraison.findFirst({ where: { refClient: rec.refObj, commande: { supprime: false } }, include: { commande: true } });
  return l?.commande || null;
}

export async function creerCommandeObjetrama(rec, userId) {
  if (rec.commandeId) return { commande: await prisma.commande.findUnique({ where: { id: rec.commandeId } }), existante: true };
  const deja = await commandeExistante(rec);
  if (deja) {
    await prisma.arObjetrama.update({ where: { id: rec.id }, data: { commandeId: deja.id } });
    return { commande: deja, existante: true };
  }
  const d = lire(rec.donnees, {});
  const pieces = lire(rec.pieces, []);
  const lignesBC = (d.lignes || []).filter((l) => /^\d{6}$/.test(String(l.article || '')));
  const article = lignesBC[0]?.article || '671375';
  const typeMug = OBJ_COMMANDE.typeMug[article] || OBJ_COMMANDE.typeMug['671375'];
  const impressions = pieces.filter((p) => p.type === 'impression');
  const valideLe = rec.validationLe ? new Date(rec.validationLe) : new Date();
  // Date choisie à la main (délai express) sinon délai standard de l'AR.
  const sortie = rec.sortieSouhaitee ? new Date(`${rec.sortieSouhaitee}T12:00:00Z`) : plusJoursOuvres(valideLe, OBJ_COMMANDE.joursOuvres);

  // Une ligne par fichier d'impression (nominatif : plusieurs fichiers), sinon une ligne unique.
  const quantite = rec.quantite || lignesBC.reduce((s, l) => s + (Number(l.qte) || 0), 0);
  const lignes = (impressions.length ? impressions : [null]).map((p, i, t) => ({
    typeMug,
    visuel: impressions.length > 1 && p ? p.nom.replace(/\.pdf$/i, '') : (rec.clientFinal || rec.numero),
    quantite: t.length === 1 ? quantite : (i === 0 ? quantite - Math.floor(quantite / t.length) * (t.length - 1) : Math.floor(quantite / t.length)),
    commentaire: null,
    lien: null,
  }));
  if (impressions.length > 1) lignes.forEach((l) => { l.commentaire = 'Quantité à répartir entre les visuels (à vérifier)'; });

  const notes = [
    `OBJETRAMA cde ${rec.numero}${rec.refObj ? ` (${rec.refObj})` : ''} · AR ${rec.arNumero || '—'}`,
    rec.validationPar ? `BAT validé par ${rec.validationPar} le ${frDate(valideLe)}` : null,
    ...(d.alertes || []).map((a) => `⚠ ${a}`),
  ].filter(Boolean).join('\n');

  const data = {
    reference: null,
    client: OBJ_COMMANDE.client,
    nom: (rec.clientFinal || rec.numero).slice(0, 80),
    designation: impressions.length > 1 ? `Multi visuels (${impressions.length})` : (rec.clientFinal || rec.numero),
    quantite,
    statut: 'En attente',
    dateCommande: new Date(new Date().toISOString().slice(0, 10)),
    dateSortieTexte: frDate(sortie),
    dateLivraison: sortie,
    notes,
    typeMug,
    prixEsat: OBJ_COMMANDE.prixEsat,
    prixVente: await prixClient(rec),
    atelier: OBJ_COMMANDE.atelier,
    rebut: 0,
    noteTransport: null,
    aFacturer: null,
  };
  const commande = await createCommande(data, userId, lignes);
  const lignesCrees = await prisma.ligneCommande.findMany({ where: { commandeId: commande.id }, orderBy: { ordre: 'asc' } });

  // Fichiers : impression sur la ligne (VISUEL), BAT OBJETRAMA + rendu 3D en DOCUMENTS (conservés).
  const joindre = async (p, categorie, ligneId = null) => {
    const filename = makeFilename(p.nom);
    const sub = dossierFichiers(commande.id, ligneId, categorie);
    const { key, url } = await copyKey(p.key, `${p.key.slice(0, p.key.indexOf('objetrama/'))}${sub}/${filename}`, p.contentType);
    await prisma.fichier.create({ data: { nom: p.nom, nomStockage: filename, chemin: key, url, taille: p.taille || 0, type: p.contentType, categorie, commandeId: commande.id, ligneId } });
  };
  for (const [i, p] of impressions.entries()) await joindre(p, 'VISUEL', lignesCrees[i]?.id || null);
  for (const p of pieces.filter((x) => ['bc', 'bat', 'bat3d'].includes(x.type))) await joindre(p, 'DOCUMENT');

  // Livraison : adresse du bon de commande, n° OBJ, expéditeur selon le client.
  const l = d.livraison || {};
  const destinataire = {
    nom: rec.clientFinal || '', contact: l.contact || '', adresse1: l.adresse || '', adresse2: '',
    cp: String(l.cp || '').replace(/\s/g, ''), ville: l.ville || '', pays: 'FR', telephone: l.tel || '', email: l.email || '',
  };
  await prisma.livraison.create({ data: {
    commandeId: commande.id,
    destinataire: destinataire.cp || destinataire.adresse1 ? JSON.stringify(destinataire) : null,
    expediteur: null,
    refClient: rec.refObj || null,
    source: `Cde_${rec.refObj}_${rec.numero}.pdf (outil MY SUBLI)`,
  } });

  await prisma.arObjetrama.update({ where: { id: rec.id }, data: { commandeId: commande.id } });
  return { commande, existante: false };
}
