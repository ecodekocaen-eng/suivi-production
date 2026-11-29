// ─────────────────────────────────────────────────────────────
//  Service commandes : CRUD, filtres, tri, pagination, soft delete,
//  changement de statut avec purge automatique à l'expédition.
// ─────────────────────────────────────────────────────────────
import { prisma } from '../prisma.js';
import { addLog } from './log.service.js';
import { deleteFichiersForLigne } from './fichiers.service.js';
import { LOG_ACTIONS, STATUT_EXPEDIEE, STATUT_LABELS, ATELIER_ECODEKO, faiteParEcodeko } from '../constants.js';

const STATUT_TERMINE = 'Terminé';

// Colonnes triables autorisées (liste blanche).
const SORTABLE = new Set([
  'reference', 'client', 'nom', 'designation', 'typeMug', 'quantite', 'statut',
  'dateCommande', 'dateLivraison', 'createdAt',
]);

// Liste paginée avec filtres, recherche, tri.
export async function listCommandes({
  search, statuts, livraisonDebut, livraisonFin,
  page = 1, pageSize = 20, sortBy = 'dateCommande', sortDir = 'desc',
  inclureSupprimees = false, user = null, batEnAttente = false,
}) {
  const where = {};
  if (!inclureSupprimees) where.supprime = false;
  // BAT client pas encore validé : hors du tableau de suivi (liste à part pour les admins).
  where.batEnAttente = !!(batEnAttente && estAdmin(user));
  if (!estAdmin(user)) where.AND = [masqueEcodeko];
  if (Array.isArray(statuts) && statuts.length > 0) where.statut = { in: statuts };

  if (search) {
    where.OR = [
      { reference: { contains: search } },
      { client: { contains: search } },
      { nom: { contains: search } },
      { designation: { contains: search } },
    ];
  }

  if (livraisonDebut || livraisonFin) {
    where.dateLivraison = {};
    if (livraisonDebut) where.dateLivraison.gte = new Date(livraisonDebut);
    if (livraisonFin) where.dateLivraison.lte = new Date(livraisonFin);
  }

  const champTri = SORTABLE.has(sortBy) ? sortBy : 'dateCommande';
  const dir = sortDir === 'asc' ? 'asc' : 'desc';
  // Pour les colonnes de date, on relègue toujours les valeurs vides (commandes
  // sans date parsable : "ASAP", texte libre…) en bas, quel que soit le sens.
  const orderBy = (champTri === 'dateLivraison' || champTri === 'dateCommande')
    ? { [champTri]: { sort: dir, nulls: 'last' } }
    : { [champTri]: dir };

  const take = Math.min(Math.max(parseInt(pageSize, 10) || 20, 1), 200);
  const skip = (Math.max(parseInt(page, 10) || 1, 1) - 1) * take;

  const [total, items] = await Promise.all([
    prisma.commande.count({ where }),
    prisma.commande.findMany({
      where,
      orderBy,
      take,
      skip,
      include: {
        _count: { select: { fichiers: true } },
        // Le strict nécessaire pour repérer ce qui manque (voir manquesDeCommande).
        lignes: { select: { id: true, typeMug: true, quantite: true } },
        fichiers: { where: { categorie: 'VISUEL' }, select: { ligneId: true, categorie: true } },
      },
    }),
  ]);

  return {
    items,
    total,
    page: Math.max(parseInt(page, 10) || 1, 1),
    pageSize: take,
    totalPages: Math.ceil(total / take),
  };
}

export function getCommande(id) {
  return prisma.commande.findUnique({
    where: { id: Number(id) },
    include: {
      fichiers: { orderBy: { createdAt: 'asc' } },
      lignes: { orderBy: { ordre: 'asc' } },
      modifiePar: { select: { nom: true, email: true } },
    },
  });
}

// Ce qu'il reste à compléter sur une commande en cours : une liste de libellés courts.
// Une commande expédiée ne compte plus, et une fois terminée son visuel a déjà servi.
// `accessoires` : voir typesNonComptes ; `admin` : le prix de vente n'est visible qu'à eux.
export function manquesDeCommande(commande, accessoires, { admin = false } = {}) {
  if (commande.supprime || commande.statut === STATUT_EXPEDIEE) return [];
  const manques = [];
  const lignes = commande.lignes || [];
  const aImprimer = lignes.filter((l) => !accessoires.has((l.typeMug || '').trim().toUpperCase()));

  if (commande.statut !== STATUT_TERMINE && !commande.fichiersSupprimes && (lignes.length === 0 || aImprimer.length > 0)) {
    const visuels = commande.fichiers.filter((f) => f.categorie === 'VISUEL');
    const couvertes = new Set(visuels.map((f) => f.ligneId));
    const sansVisuel = aImprimer.filter((l) => !couvertes.has(l.id)).length;
    if (visuels.length === 0) manques.push('Aucun visuel');
    else if (sansVisuel > 0 && !couvertes.has(null)) manques.push(`${sansVisuel} ligne${sansVisuel > 1 ? 's' : ''} sans visuel`);
  }
  if (!commande.dateSortieTexte && !commande.dateLivraison) manques.push('Date de sortie');
  if (commande.prixEsat == null && !faiteParEcodeko(commande)) manques.push('Prix ESAT');
  if (admin && commande.prixVente == null) manques.push('Prix de vente');
  if (lignes.length ? lignes.some((l) => !l.typeMug) : !commande.typeMug) manques.push('Type de mug');
  if (lignes.length ? lignes.some((l) => !l.quantite) : !commande.quantite) manques.push('Quantité');
  return manques;
}

// Vignettes des visuels repris de la base de données : { [id du fichier]: adresse de
// celle du modèle }. Une copie se reconnaît à son nom et à sa taille.
export async function apercusDesModeles(fichiers) {
  const pdf = fichiers.filter((f) => f.categorie === 'VISUEL' && !(f.type || '').startsWith('image/'));
  if (pdf.length === 0) return {};
  const modeles = await prisma.modele.findMany({
    where: { fichierNom: { in: pdf.map((f) => f.nom) }, apercuChemin: { not: null } },
    select: { id: true, fichierNom: true, fichierTaille: true, updatedAt: true },
  });
  const apercus = {};
  for (const f of pdf) {
    const m = modeles.find((x) => x.fichierNom === f.nom && x.fichierTaille === f.taille);
    if (m) apercus[f.id] = `/api/modeles/${m.id}/apercu?v=${encodeURIComponent(m.updatedAt.toISOString())}`;
  }
  return apercus;
}

// Noms (normalisés) des produits non comptés en mugs (étiquettes, accessoires…).
export async function typesNonComptes() {
  const rows = await prisma.produit.findMany({
    where: { compteMugs: false },
    select: { nom: true },
  });
  return new Set(rows.map((r) => r.nom.trim().toUpperCase()));
}

// Ligne d'accessoire (étiquette…) : ni comptée en mugs, ni imprimée en sublimation.
// `accessoires` : voir typesNonComptes.
export const estAccessoire = (ligne, accessoires) => accessoires.has((ligne?.typeMug || '').trim().toUpperCase());

// Dérive les champs d'en-tête (quantité totale, type, désignation) à partir des lignes,
// pour que le tableau, la recherche et les stats restent cohérents.
// Les lignes de produits « non comptés » (étiquettes…) n'entrent ni dans la
// quantité de mugs ni dans le type ; la désignation reflète toutes les lignes.
function deriveHeader(lignes, exclus = new Set()) {
  const compte = (l) => !exclus.has((l.typeMug || '').trim().toUpperCase());
  const comptees = lignes.filter(compte);
  // Si toutes les lignes sont des accessoires, on retombe sur l'ensemble.
  const base = comptees.length > 0 ? comptees : lignes;

  const quantite = comptees.reduce((s, l) => s + (l.quantite || 0), 0);
  const types = [...new Set(base.map((l) => (l.typeMug || '').trim()).filter(Boolean))];
  const typeMug = types.length === 0 ? null : (types.length === 1 ? types[0] : 'MULTI');
  const designation = lignes.length === 1
    ? (lignes[0].visuel || '')
    : `Multi visuels (${lignes.length})`;
  return { quantite, typeMug, designation };
}

// Marque la commande comme ouverte (première consultation). Idempotent :
// ne touche que les commandes jamais ouvertes.
export function marquerOuverte(id) {
  return prisma.commande.updateMany({
    where: { id: Number(id), ouverteAt: null },
    data: { ouverteAt: new Date() },
  });
}

// Lu / non lu à la main (commun à toute l'équipe) : « non lue » la refait
// apparaître comme nouvelle dans le tableau. Renvoie false si la commande n'existe pas.
export async function marquerLecture(id, lue) {
  const { count } = await prisma.commande.updateMany({
    where: { id: Number(id) },
    data: { ouverteAt: lue ? new Date() : null },
  });
  return count > 0;
}

// Atelier ECO'DEKO (commande faite en boutique) : visible des admins seulement, pour
// que l'ESAT ne la produise pas en double ; sans prix ESAT, hors facturation de l'ESAT.
// L'atelier est enregistré sous la forme exacte ATELIER_ECODEKO (voir buildData).
export const estAdmin = (user) => user?.role === 'ADMIN';
// Filtre Prisma des commandes visibles d'un non-admin (un atelier vide reste visible).
export const masqueEcodeko = { OR: [{ atelier: null }, { atelier: { not: ATELIER_ECODEKO } }] };

// Passage à l'atelier ECO'DEKO : réservé aux admins, et refusé si l'ESAT a déjà
// facturé la commande. `id` absent : création.
export async function verifierAtelierEcodeko(data, user, id = null) {
  if (data.atelier === undefined || !faiteParEcodeko(data)) return;
  const refus = (status, message) => Object.assign(new Error(message), { status });
  if (!estAdmin(user)) throw refus(403, 'Seul un administrateur peut attribuer une commande à ECO’DEKO.');
  if (id == null) return;
  const commande = await prisma.commande.findUnique({
    where: { id: Number(id) },
    select: { atelier: true, releveId: true, factureAt: true, releve: { select: { numero: true } } },
  });
  if (!commande || faiteParEcodeko(commande) || (!commande.releveId && !commande.factureAt)) return;
  throw refus(409, commande.releve
    ? `Déjà facturée à l’ESAT dans le relevé ${commande.releve.numero} : annulez d’abord ce relevé.`
    : 'Déjà marquée comme facturée à l’ESAT.');
}

// Statuts pour lesquels la commande a consommé le stock (production démarrée
// ou au-delà). Le stock se décrémente au passage « En cours de prod ».
const STATUTS_STOCK = new Set(['En cours de prod', 'Terminé', 'Expédié']);

// Synchronise le stock des produits avec l'état de la commande :
// - décrémente à la première entrée en production ;
// - restitue si la commande repasse avant production.
// Idempotent grâce au drapeau stockConsomme (pas de double décompte).
// Ne touche que les produits qui suivent un stock (stock non null).
async function syncStock(commandeId) {
  const cmd = await prisma.commande.findUnique({
    where: { id: Number(commandeId) },
    include: { lignes: { select: { typeMug: true, quantite: true } } },
  });
  if (!cmd) return;

  const doitConsommer = STATUTS_STOCK.has(cmd.statut);
  if (doitConsommer === cmd.stockConsomme) return; // déjà à jour, rien à faire

  // Quantité par produit : à partir des lignes, sinon de l'en-tête.
  const source = cmd.lignes.length ? cmd.lignes : [{ typeMug: cmd.typeMug, quantite: cmd.quantite }];
  const parProduit = new Map();
  for (const l of source) {
    const nom = (l.typeMug || '').trim();
    if (!nom || !l.quantite) continue;
    parProduit.set(nom, (parProduit.get(nom) || 0) + l.quantite);
  }

  const signe = doitConsommer ? -1 : 1; // -1 = consomme, +1 = restitue
  for (const [nom, q] of parProduit) {
    await prisma.produit.updateMany({
      where: { nom, stock: { not: null } },
      data: { stock: { increment: signe * q } },
    });
  }
  await prisma.commande.update({ where: { id: cmd.id }, data: { stockConsomme: doitConsommer } });
}

// Compte des commandes (non supprimées) par statut, pour le tableau de bord.
export async function countByStatut(user = null) {
  const rows = await prisma.commande.groupBy({
    by: ['statut'],
    where: { supprime: false, batEnAttente: false, ...(estAdmin(user) ? {} : { AND: [masqueEcodeko] }) },
    _count: { _all: true },
  });
  const counts = {};
  for (const s of Object.keys(STATUT_LABELS)) counts[s] = 0;
  for (const r of rows) counts[r.statut] = r._count._all;
  if (estAdmin(user)) counts.batEnAttente = await prisma.commande.count({ where: { supprime: false, batEnAttente: true } });
  return counts;
}

// Calcule la prochaine référence au format AAAA-NNNN (séquence par année).
// Ex : première commande de 2026 → "2026-0001", puis "2026-0002"…
export async function nextReference() {
  const annee = new Date().getFullYear();
  const prefixe = `${annee}-`;
  const rows = await prisma.commande.findMany({
    where: { reference: { startsWith: prefixe } },
    select: { reference: true },
  });
  let max = 0;
  for (const r of rows) {
    const m = /-(\d+)\s*$/.exec(r.reference || '');
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefixe}${String(max + 1).padStart(4, '0')}`;
}

export async function createCommande(data, userId, lignes = null) {
  const payload = { ...data, modifieParId: userId };
  // Si des lignes sont fournies, l'en-tête (quantité/type/désignation) en découle.
  if (Array.isArray(lignes) && lignes.length > 0) {
    Object.assign(payload, deriveHeader(lignes, await typesNonComptes()));
  }

  // Référence automatique si non fournie.
  const refAuto = !payload.reference;
  if (refAuto) payload.reference = await nextReference();

  // Création avec petit retry si collision sur une référence auto-générée.
  let commande;
  for (let essai = 0; ; essai += 1) {
    try {
      commande = await prisma.commande.create({ data: payload });
      break;
    } catch (e) {
      if (e.code === 'P2002' && refAuto && essai < 5) {
        payload.reference = await nextReference();
        continue;
      }
      throw e;
    }
  }

  if (Array.isArray(lignes) && lignes.length > 0) {
    await prisma.ligneCommande.createMany({
      data: lignes.map((l, i) => ({
        typeMug: l.typeMug, visuel: l.visuel, quantite: l.quantite,
        commentaire: l.commentaire, lien: l.lien, ordre: i, commandeId: commande.id,
      })),
    });
  }

  await addLog({
    action: LOG_ACTIONS.COMMANDE_CREEE,
    detail: `Commande ${commande.reference} créée`,
    userId,
    commandeId: commande.id,
  });
  // Si la commande est créée directement en production, on consomme le stock.
  await syncStock(commande.id);
  return commande;
}

// Met à jour une commande et gère le changement de statut + purge à l'expédition.
export async function updateCommande(id, data, userId, lignes = null) {
  const existing = await prisma.commande.findUnique({ where: { id: Number(id) } });
  if (!existing) return null;

  const nouveauStatut = data.statut;
  const statutChange = nouveauStatut && nouveauStatut !== existing.statut;

  // Si on passe à EXPEDIEE, on date l'expédition.
  if (statutChange && nouveauStatut === STATUT_EXPEDIEE && existing.statut !== STATUT_EXPEDIEE) {
    data.dateExpedition = new Date();
  }

  // Si des lignes sont fournies, elles remplacent les précédentes et redéfinissent l'en-tête.
  const majLignes = Array.isArray(lignes);
  if (majLignes && lignes.length > 0) Object.assign(data, deriveHeader(lignes, await typesNonComptes()));

  const commande = await prisma.commande.update({
    where: { id: Number(id) },
    data: { ...data, modifieParId: userId },
  });

  if (majLignes) {
    // Diff par id pour PRÉSERVER l'identité des lignes (donc leurs visuels) :
    // - lignes existantes absentes du payload → supprimées (avec leurs fichiers)
    // - lignes avec id → mises à jour
    // - lignes sans id → créées
    const existantes = await prisma.ligneCommande.findMany({ where: { commandeId: commande.id } });
    const idsExistants = new Set(existantes.map((e) => e.id));
    const idsRecus = new Set(lignes.filter((l) => l.id).map((l) => Number(l.id)));

    for (const e of existantes) {
      if (!idsRecus.has(e.id)) {
        await deleteFichiersForLigne(e.id, userId); // nettoie les visuels sur disque
        await prisma.ligneCommande.delete({ where: { id: e.id } });
      }
    }

    let ordre = 0;
    for (const l of lignes) {
      const dataL = {
        typeMug: l.typeMug, visuel: l.visuel, quantite: l.quantite,
        commentaire: l.commentaire, lien: l.lien, ordre,
      };
      if (l.id && idsExistants.has(Number(l.id))) {
        await prisma.ligneCommande.update({ where: { id: Number(l.id) }, data: dataL });
      } else {
        await prisma.ligneCommande.create({ data: { ...dataL, commandeId: commande.id } });
      }
      ordre += 1;
    }
  }

  if (statutChange) {
    await addLog({
      action: LOG_ACTIONS.STATUT_MODIFIE,
      detail: `Statut modifié : ${STATUT_LABELS[existing.statut] || existing.statut} → ${STATUT_LABELS[nouveauStatut] || nouveauStatut}`,
      userId,
      commandeId: commande.id,
    });
    // Les visuels ne sont PLUS supprimés à l'expédition : ils sont conservés
    // (rétention) puis purgés par le nettoyage automatique (voir purgeExpiredFichiers).
  } else {
    await addLog({
      action: LOG_ACTIONS.COMMANDE_MODIFIEE,
      detail: `Commande ${commande.reference} modifiée`,
      userId,
      commandeId: commande.id,
    });
  }

  // Ajuste le stock des produits si la commande change d'état de production.
  if (statutChange) await syncStock(commande.id);

  // prisma.commande.update ci-dessus renvoie déjà la ligne à jour ; les
  // opérations sur les lignes ne modifient pas l'en-tête → pas de relecture.
  return commande;
}

// Soft delete (réservé ADMIN).
export async function softDeleteCommande(id, userId) {
  const existing = await prisma.commande.findUnique({ where: { id: Number(id) } });
  if (!existing) return null;
  const commande = await prisma.commande.update({
    where: { id: Number(id) },
    data: { supprime: true, supprimeAt: new Date() },
  });
  await addLog({
    action: LOG_ACTIONS.COMMANDE_SUPPRIMEE,
    detail: `Commande ${commande.reference} supprimée (corbeille)`,
    userId,
    commandeId: commande.id,
  });
  return commande;
}

// Restauration depuis la corbeille (réservé ADMIN).
export async function restoreCommande(id, userId) {
  const commande = await prisma.commande.update({
    where: { id: Number(id) },
    data: { supprime: false, supprimeAt: null },
  });
  await addLog({
    action: LOG_ACTIONS.COMMANDE_RESTAUREE,
    detail: `Commande ${commande.reference} restaurée`,
    userId,
    commandeId: commande.id,
  });
  return commande;
}
