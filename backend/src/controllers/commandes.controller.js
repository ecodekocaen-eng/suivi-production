// ─────────────────────────────────────────────────────────────
//  Contrôleur des commandes
// ─────────────────────────────────────────────────────────────
import * as service from '../services/commandes.service.js';
import { getLogsForCommande } from '../services/log.service.js';
import { getReglagesForVisuels } from '../services/reglages.service.js';
import { impressionsDeCommande } from '../services/impressions.service.js';
import { expeditionsDeCommande, livraisonDeCommande } from '../services/expeditions.service.js';
import { STATUTS, ATELIER_ECODEKO, faiteParEcodeko } from '../constants.js';
import { parseFrDate, parseIntSafe, parsePrice, cleanStr } from '../utils/parse.js';

// Construit un objet de données validé à partir du corps de requête.
// partial=true : ne renvoie que les champs présents (pour une mise à jour).
export function buildData(body, { partial = false } = {}) {
  const data = {};
  const setIf = (key, value) => {
    if (!partial || body[key] !== undefined) data[key] = value;
  };

  if (!partial || body.reference !== undefined) data.reference = cleanStr(body.reference);
  if (!partial || body.client !== undefined) data.client = cleanStr(body.client) || '';
  if (!partial || body.nom !== undefined) data.nom = cleanStr(body.nom);
  if (!partial || body.designation !== undefined) data.designation = cleanStr(body.designation) || '';
  setIf('quantite', parseIntSafe(body.quantite, 0));
  if (body.statut !== undefined && STATUTS.includes(body.statut)) data.statut = body.statut;
  else if (!partial) data.statut = 'En attente';

  if (!partial || body.dateCommande !== undefined) data.dateCommande = body.dateCommande ? new Date(body.dateCommande) : null;
  if (!partial || body.dateLivraison !== undefined) data.dateLivraison = body.dateLivraison ? new Date(body.dateLivraison) : null;
  if (!partial || body.notes !== undefined) data.notes = cleanStr(body.notes);
  if (body.batEnAttente !== undefined) data.batEnAttente = body.batEnAttente === true || body.batEnAttente === 'true';

  // Colonnes métier.
  if (!partial || body.typeMug !== undefined) data.typeMug = cleanStr(body.typeMug);
  if (!partial || body.prixEsat !== undefined) data.prixEsat = parsePrice(body.prixEsat);
  if (!partial || body.prixVente !== undefined) data.prixVente = parsePrice(body.prixVente);
  if (!partial || body.atelier !== undefined) data.atelier = cleanStr(body.atelier);
  // Faite par ECO'DEKO : jamais de prix ESAT.
  // Toujours la même écriture, pour que le filtre des non-admins la reconnaisse.
  if (data.atelier !== undefined && faiteParEcodeko(data)) {
    data.atelier = ATELIER_ECODEKO;
    data.prixEsat = null;
  }
  setIf('rebut', parseIntSafe(body.rebut, 0));
  if (!partial || body.noteTransport !== undefined) data.noteTransport = cleanStr(body.noteTransport);
  if (!partial || body.aFacturer !== undefined) data.aFacturer = cleanStr(body.aFacturer);
  // La date de sortie est saisie en texte (ex : "23/10/2026" ou "ASAP").
  // On en déduit la date parsée (dateLivraison) pour que le tri chronologique
  // fonctionne ; un texte non daté (ASAP…) laisse la date à null.
  if (!partial || body.dateSortieTexte !== undefined) {
    const texte = cleanStr(body.dateSortieTexte);
    data.dateSortieTexte = texte;
    data.dateLivraison = texte ? parseFrDate(texte) : null;
  }

  return data;
}

// Nettoie le tableau de lignes envoyé par le formulaire.
// Retourne undefined si le champ n'est pas fourni (pour ne pas toucher aux lignes),
// ou un tableau filtré (lignes vides ignorées).
export function buildLignes(body) {
  if (body.lignes === undefined) return undefined;
  const arr = Array.isArray(body.lignes) ? body.lignes : [];
  return arr
    .map((l) => ({
      id: l.id ? Number(l.id) : undefined, // conserve l'identité des lignes existantes
      typeMug: cleanStr(l.typeMug),
      visuel: cleanStr(l.visuel),
      quantite: parseIntSafe(l.quantite, 0),
      commentaire: cleanStr(l.commentaire),
      lien: cleanStr(l.lien),
    }))
    // On ignore les lignes totalement vides (et sans id).
    .filter((l) => l.id || l.typeMug || l.visuel || l.quantite || l.commentaire || l.lien);
}

// Le prix de vente (et donc la marge) est réservé aux ADMIN.
export function masquerMarge(commande, role) {
  if (!commande || role === 'ADMIN') return commande;
  const { prixVente, ...reste } = commande;
  return reste;
}

export async function index(req, res) {
  const statuts = (req.query.statut || '').split(',').map((s) => s.trim()).filter(Boolean);
  // Liste et compteurs par statut sont indépendants → en parallèle.
  const [result, counts, accessoires] = await Promise.all([
    service.listCommandes({
      search: req.query.search,
      statuts,
      livraisonDebut: req.query.livraisonDebut,
      livraisonFin: req.query.livraisonFin,
      page: req.query.page,
      pageSize: req.query.pageSize,
      sortBy: req.query.sortBy,
      sortDir: req.query.sortDir,
      // Seul un ADMIN peut voir la corbeille.
      inclureSupprimees: req.user.role === 'ADMIN' && req.query.inclureSupprimees === 'true',
      batEnAttente: req.query.bat === 'attente',
      user: req.user,
    }),
    service.countByStatut(req.user),
    service.typesNonComptes(),
  ]);
  const admin = req.user.role === 'ADMIN';
  result.items = result.items.map((c) => {
    const { lignes, fichiers, ...commande } = c;
    return masquerMarge({ ...commande, manques: service.manquesDeCommande(c, accessoires, { admin }) }, req.user.role);
  });
  res.json({ ...result, counts });
}

export async function show(req, res) {
  const commande = await service.getCommande(req.params.id);
  if (!commande) return res.status(404).json({ error: 'Commande introuvable.' });
  // Première consultation : la commande n'est plus « nouvelle » dans le tableau.
  await service.marquerOuverte(commande.id);
  const logs = await getLogsForCommande(commande.id);
  // Réglages de production connus pour les visuels de la commande.
  const visuels = commande.lignes?.length
    ? commande.lignes.map((l) => l.visuel)
    : [commande.designation];
  const reglages = await getReglagesForVisuels(visuels);
  // Envois à l'impression (état par ligne sur la fiche). Un souci de ce côté
  // ne doit jamais empêcher d'ouvrir une commande.
  const impressions = await impressionsDeCommande(commande.id).catch((err) => {
    console.error('Envois à l’impression indisponibles :', err.message);
    return [];
  });
  // Sans vignette, la fiche s'ouvre quand même : le navigateur rendra le PDF.
  const apercus = await service.apercusDesModeles(commande.fichiers).catch((err) => {
    console.error('Vignettes des modèles indisponibles :', err.message);
    return {};
  });
  const accessoires = await service.typesNonComptes();
  const manques = service.manquesDeCommande(commande, accessoires, { admin: req.user.role === 'ADMIN' });
  // Lignes d'accessoires (étiquettes…) signalées : leurs visuels ne partent pas à l'impression.
  commande.lignes = (commande.lignes || []).map((l) => ({ ...l, accessoire: service.estAccessoire(l, accessoires) }));
  // Étiquettes d'expédition (Chronopost ou importées) : la fiche s'ouvre même si elles manquent.
  const [expeditions, livraison] = await Promise.all([
    expeditionsDeCommande(commande.id).catch((err) => {
      console.error('Expéditions indisponibles :', err.message);
      return [];
    }),
    livraisonDeCommande(commande.id).catch((err) => {
      console.error('Livraison indisponible :', err.message);
      return null;
    }),
  ]);
  res.json({ commande: masquerMarge(commande, req.user.role), logs, reglages, impressions, apercus, manques, expeditions, livraison });
}

// Prochaine référence disponible (pour préremplir le formulaire).
export async function nextReference(req, res) {
  res.json({ reference: await service.nextReference() });
}

export async function create(req, res) {
  const data = buildData(req.body);
  if (req.user.role !== 'ADMIN') delete data.batEnAttente; // hors production : réservé aux admins
  if (req.user.role !== 'ADMIN') delete data.prixVente; // écriture réservée ADMIN
  await service.verifierAtelierEcodeko(data, req.user);
  // La référence est facultative : générée automatiquement si vide.
  try {
    const commande = await service.createCommande(data, req.user.id, buildLignes(req.body));
    // On renvoie la commande complète (avec ses lignes) pour permettre l'upload par ligne.
    res.status(201).json({ commande: masquerMarge(await service.getCommande(commande.id), req.user.role) });
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'Cette référence existe déjà.' });
    throw err;
  }
}

export async function update(req, res) {
  const data = buildData(req.body, { partial: true });
  if (req.user.role !== 'ADMIN') delete data.batEnAttente;
  if (req.user.role !== 'ADMIN') delete data.prixVente; // écriture réservée ADMIN
  await service.verifierAtelierEcodeko(data, req.user, req.params.id);
  try {
    const commande = await service.updateCommande(req.params.id, data, req.user.id, buildLignes(req.body));
    if (!commande) return res.status(404).json({ error: 'Commande introuvable.' });
    res.json({ commande: masquerMarge(commande, req.user.role) });
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'Cette référence existe déjà.' });
    throw err;
  }
}

// Modification rapide du statut uniquement (action inline du tableau).
// Accessible aux opérateurs : on masque donc la marge dans la réponse.
export async function updateStatut(req, res) {
  const { statut } = req.body;
  if (!STATUTS.includes(statut)) return res.status(400).json({ error: 'Statut invalide.' });
  const commande = await service.updateCommande(req.params.id, { statut }, req.user.id);
  if (!commande) return res.status(404).json({ error: 'Commande introuvable.' });
  // Changer le statut depuis le tableau vaut prise de connaissance.
  await service.marquerOuverte(commande.id);
  res.json({ commande: masquerMarge(commande, req.user.role) });
}

// Lu / non lu : { lue: true | false }.
export async function updateLecture(req, res) {
  const { lue } = req.body || {};
  if (typeof lue !== 'boolean') return res.status(400).json({ error: 'Indiquez « lue » : true ou false.' });
  if (!(await service.marquerLecture(req.params.id, lue))) return res.status(404).json({ error: 'Commande introuvable.' });
  res.json({ ok: true, lue });
}

export async function remove(req, res) {
  const commande = await service.softDeleteCommande(req.params.id, req.user.id);
  if (!commande) return res.status(404).json({ error: 'Commande introuvable.' });
  res.json({ ok: true });
}

// Restauration : route réservée ADMIN, mais on masque par cohérence.
export async function restore(req, res) {
  const commande = await service.restoreCommande(req.params.id, req.user.id);
  res.json({ commande: masquerMarge(commande, req.user.role) });
}
