// ─────────────────────────────────────────────────────────────
//  Onglet « BAT clients » MY SUBLI (tous clients hors OBJETRAMA).
//  La commande est préparée ici en brouillon (mêmes champs que le formulaire de
//  commande), avec sa maquette fabriquée dans le navigateur (gabarit, BAT 3D,
//  vidéo), son lien de validation et, si besoin, son AR Pennylane.
//  Elle n'entre dans le suivi de production qu'à la validation du client
//  (ou sur ordre d'un admin) : commande créée, fichiers et livraison remplis.
// ─────────────────────────────────────────────────────────────
import crypto from 'node:crypto';
import { prisma } from '../prisma.js';
import { readStream, infosFichier, copyKey, makeFilename, STORAGE_DRIVER, BLOB_PREFIX } from '../storage.js';
import { dossierFichiers, recordFichierDirect } from '../services/fichiers.service.js';
import { addLog } from '../services/log.service.js';
import { LOG_ACTIONS } from '../constants.js';
import { pl, plTous, pennylaneConfigure } from '../services/pennylane/client.js';
import { PL_OBJETRAMA, fraisDePortBat } from '../services/pennylane/arObjetrama.js';
import { createCommande, getCommande } from '../services/commandes.service.js';
import { enregistrerLivraison } from '../services/expeditions.service.js';
import { buildData } from './commandes.controller.js';
import { lienLecture } from './objetrama.controller.js';

const TYPES = ['video', 'bat3d', 'impression'];
export const PRIX_NOMINATIF = 0.65; // personnalisation nominative, par mug
const MIME = { pdf: 'application/pdf', mp4: 'video/mp4' };
const MUGS = { blanc: 'MUG BLANC AVEC BOITE', mat: 'MUG BLANC MAT', bicolore: 'MUG BICOLORE' };
const lire = (s, d) => { try { return JSON.parse(s || ''); } catch { return d; } };
const nomPiece = (n) => String(n || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120);
const ext = (n) => (n.split('.').pop() || '').toLowerCase();
const prix = (s) => Number(String(s ?? '0').replace(/\s/g, '').replace(',', '.')) || 0;
const riche = (...p) => JSON.stringify(p.map((t) => ({ type: 'paragraph', children: [{ text: t }] })));
const texte = (d) => { try { return JSON.parse(d).map((p) => (p.children || []).map((c) => c.text).join('')).join('\n'); } catch { return d || ''; } };

// Plusieurs visuels par BAT : [{ id, nom, quantite, mug, couleur, couleurNom, position, prixVente, pieces[] }].
// Anciens BAT (un seul visuel) : reconstitués depuis les colonnes d'origine.
function visuelsDe(b) {
  const v = lire(b.visuels, null);
  if (Array.isArray(v)) return v;
  return [{ id: 'v1', nom: '', quantite: b.quantite || 0, mug: b.mug || 'blanc', couleur: b.couleur, couleurNom: b.couleurNom, position: b.position || 'centre', prixVente: null, pieces: lire(b.pieces, []) }];
}
const totalQte = (vs) => vs.reduce((t, v) => t + (Number(v.quantite) || 0), 0);
// Pièces de tous les visuels, numérotées globalement (i) pour les liens d'affichage.
const piecesPlates = (vs) => vs.flatMap((v, vi) => (v.pieces || []).map((p) => ({ ...p, visuel: vi })));
const libelleMug = (v) => (v.mug === 'bicolore' ? `Bicolore ${(v.couleurNom || '').toLowerCase()}`.trim() : v.mug === 'mat' ? 'Blanc mat' : 'Blanc');

const vue = (b) => {
  if (!b) return b;
  const vs = visuelsDe(b);
  let i = 0;
  const visuels = vs.map((v) => ({ ...v, pieces: (v.pieces || []).map(({ type, nom, taille, contentType }) => ({ i: i++, type, nom, taille, contentType })) }));
  return { ...b, brouillon: lire(b.brouillon, { form: {}, livraison: null }), visuels, quantite: totalQte(vs), pieces: visuels.flatMap((v) => v.pieces) };
};

async function batOu404(req, res) {
  const b = await prisma.batCommande.findUnique({ where: { id: Number(req.params.id) } });
  if (!b) { res.status(404).json({ error: 'BAT introuvable.' }); return null; }
  return b;
}
const verrou = (b, res) => { if (b.commandeId) { res.status(409).json({ error: 'Commande déjà en production : modifiez-la dans le suivi.' }); return true; } return false; };
const infos = (b) => { const f = lire(b.brouillon, {}).form || {}; return { client: f.client || '', nom: f.nom || '', prixVente: f.prixVente, dateSortieTexte: f.dateSortieTexte }; };
const prixNum = (v) => (v === '' || v == null ? null : prix(v));

// BAT validé (ou ordre d'un admin) : création de la commande de production, remplie comme le
// formulaire (champs du brouillon), une ligne avec le fichier d'impression, BAT 3D en document,
// livraison. Sans date de sortie (ou date passée) : 10 jours ouvrés, délai annoncé sur l'AR.
function plusJoursOuvres(date, n) {
  const d = new Date(date);
  while (n > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) n -= 1; }
  return d;
}
const frDate = (d) => d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
function dateFr(t) { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(t || '').trim()); return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T12:00:00Z`) : null; }

export async function creerCommandeDepuisBat(batId, user, raison) {
  const bat = await prisma.batCommande.findUnique({ where: { id: batId } });
  if (!bat) throw Object.assign(new Error('BAT introuvable.'), { status: 404 });
  if (bat.commandeId) return getCommande(bat.commandeId);
  const { form = {}, livraison = null } = lire(bat.brouillon, {});
  const vs = visuelsDe(bat);
  let sortie = form.dateSortieTexte;
  const d = dateFr(sortie);
  if (!sortie || (d && d < new Date(new Date().toISOString().slice(0, 10)))) sortie = frDate(plusJoursOuvres(new Date(), 10));
  const nomVisuel = (v, k) => v.nom || (vs.length > 1 ? `${form.nom || form.client || 'Visuel'} ${k + 1}` : (form.nom || form.client || 'BAT'));
  const types = [...new Set(vs.map((v) => MUGS[v.mug] || MUGS.blanc))];
  // Prix client par mug : celui de la commande (ou du 1er visuel), + personnalisation nominative cochée.
  const base = prixNum(form.prixVente) ?? vs.find((v) => v.prixVente != null)?.prixVente ?? null;
  const prixVente = base == null ? '' : String(Math.round((base + (bat.nominatif ? PRIX_NOMINATIF : 0)) * 10000) / 10000);
  const data = buildData({ ...form, prixVente, reference: form.reference || null, quantite: totalQte(vs), typeMug: types.length === 1 ? types[0] : 'Multi', statut: 'En attente',
    designation: vs.length > 1 ? `Multi visuels (${vs.length})` : (form.nom || form.client), dateSortieTexte: sortie, dateCommande: form.dateCommande || new Date().toISOString().slice(0, 10),
    notes: [form.notes, bat.nominatif ? `Nominatif : +${String(PRIX_NOMINATIF).replace('.', ',')} € par mug` : null, bat.validationPar ? `BAT validé par ${bat.validationPar} le ${frDate(bat.validationLe || new Date())}` : null,
      bat.arNumero ? `AR Pennylane ${bat.arNumero}` : null].filter(Boolean).join('\n') || null });
  data.batEnAttente = false;
  const lignes = vs.map((v, k) => ({ typeMug: MUGS[v.mug] || MUGS.blanc, quantite: Number(v.quantite) || 0, visuel: nomVisuel(v, k),
    commentaire: v.mug === 'bicolore' ? `Bicolore ${v.couleurNom || ''}`.trim() : null, lien: null }));
  const commande = await createCommande(data, user?.id ?? null, lignes);
  const c = await getCommande(commande.id);
  const lignesCrees = [...(c.lignes || [])].sort((x, y) => (x.ordre ?? 0) - (y.ordre ?? 0));
  for (const [k, v] of vs.entries()) {
    for (const p of v.pieces || []) {
      if (p.type === 'video') continue;
      const categorie = p.type === 'impression' ? 'VISUEL' : 'DOCUMENT';
      const lid = categorie === 'VISUEL' ? (lignesCrees[k]?.id ?? null) : null;
      const dest = `${BLOB_PREFIX}${dossierFichiers(c.id, lid, categorie)}/${makeFilename(p.nom)}`;
      const { key, url } = await copyKey(p.key, dest, p.contentType);
      await recordFichierDirect(c.id, { pathname: key, url, nom: p.nom, taille: p.taille || 0, type: p.contentType }, user?.id ?? null, lid, categorie);
    }
  }
  if (livraison && (livraison.destinataire || livraison.refClient || livraison.expediteur)) {
    await enregistrerLivraison(c.id, livraison, user || { role: 'ADMIN' }).catch((e) => console.error('Livraison BAT non enregistrée :', e.message));
  }
  await prisma.batCommande.update({ where: { id: bat.id }, data: { commandeId: c.id } });
  await addLog({ action: LOG_ACTIONS.COMMANDE_MODIFIEE, userId: user?.id ?? null, commandeId: c.id, detail: `Créée depuis l’onglet BAT clients (${raison})` });
  return c;
}

export async function production(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  const c = await creerCommandeDepuisBat(b.id, req.user, 'forcé par un admin');
  res.json({ commande: { id: c.id, reference: c.reference } });
}

// ── ADMIN ─────────────────────────────────────────────────────
export async function lister(req, res) {
  const liste = await prisma.batCommande.findMany({ orderBy: { id: 'desc' }, take: 300 });
  const ids = liste.map((b) => b.commandeId).filter(Boolean);
  const cmd = new Map((await prisma.commande.findMany({ where: { id: { in: ids } }, select: { id: true, reference: true, statut: true } })).map((c) => [c.id, c]));
  res.json({ bats: liste.map((b) => ({ ...vue(b), commande: b.commandeId ? cmd.get(b.commandeId) || null : null })), pennylane: pennylaneConfigure() });
}

export async function lire_(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  res.json({ bat: vue(b), pennylane: pennylaneConfigure() });
}

// Création / modification du brouillon (formulaire) et des choix de maquette.
async function ecrire(req, res, b) {
  const corps = req.body || {};
  const data = {};
  if (corps.form !== undefined || corps.livraison !== undefined) {
    const avant = b ? lire(b.brouillon, {}) : {};
    const form = corps.form !== undefined ? corps.form : avant.form;
    if (!String(form?.client || '').trim()) return res.status(400).json({ error: 'Client obligatoire.' });
    data.brouillon = JSON.stringify({ form, livraison: corps.livraison !== undefined ? corps.livraison : avant.livraison });
  }
  if (corps.quantite !== undefined) data.quantite = Math.max(0, parseInt(corps.quantite, 10) || 0);
  if (corps.visuels !== undefined) {
    if (!Array.isArray(corps.visuels) || corps.visuels.length > 400) return res.status(400).json({ error: 'Visuels invalides.' });
    const avant = new Map((b ? visuelsDe(b) : []).map((v) => [v.id, v]));
    const vs = [];
    for (const x of corps.visuels) {
      if (x.mug !== undefined && !MUGS[x.mug]) return res.status(400).json({ error: 'Mug inconnu.' });
      if (x.position !== undefined && !['centre', 'gauche', 'droite'].includes(x.position)) return res.status(400).json({ error: 'Position inconnue.' });
      const old = avant.get(x.id) || {};
      vs.push({
        id: old.id || `v${crypto.randomBytes(4).toString('hex')}`,
        nom: String(x.nom ?? old.nom ?? '').slice(0, 80),
        quantite: Math.max(0, parseInt(x.quantite ?? old.quantite, 10) || 0),
        mug: x.mug || old.mug || 'blanc',
        couleur: /^#[0-9a-f]{6}$/i.test(x.couleur ?? old.couleur ?? '') ? (x.couleur ?? old.couleur) : null,
        couleurNom: String(x.couleurNom ?? old.couleurNom ?? '').slice(0, 40) || null,
        position: x.position || old.position || 'centre',
        prixVente: x.prixVente === '' || x.prixVente == null ? null : prix(x.prixVente),
        pieces: old.pieces || [],
      });
    }
    data.visuels = JSON.stringify(vs);
    data.quantite = totalQte(vs);
  }
  if (corps.mug !== undefined) { if (!MUGS[corps.mug]) return res.status(400).json({ error: 'Mug inconnu.' }); data.mug = corps.mug; }
  if (corps.couleur !== undefined) data.couleur = /^#[0-9a-f]{6}$/i.test(corps.couleur || '') ? corps.couleur : null;
  if (corps.couleurNom !== undefined) data.couleurNom = String(corps.couleurNom || '').slice(0, 40) || null;
  if (corps.position !== undefined) { if (!['centre', 'gauche', 'droite'].includes(corps.position)) return res.status(400).json({ error: 'Position inconnue.' }); data.position = corps.position; }
  if (corps.nominatif !== undefined) data.nominatif = !!corps.nominatif;
  for (const k of ['plClientId', 'plClientNom', 'plClientSiret']) if (corps[k] !== undefined) data[k] = corps[k] ? String(corps[k]).slice(0, 200) : null;
  const r = b ? await prisma.batCommande.update({ where: { id: b.id }, data }) : await prisma.batCommande.create({ data });
  res.json({ bat: vue(r) });
}
export async function creer(req, res) { return ecrire(req, res, null); }
export async function enregistrer(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  if ((req.body?.form !== undefined || req.body?.quantite !== undefined || req.body?.visuels !== undefined || req.body?.nominatif !== undefined) && verrou(b, res)) return;
  return ecrire(req, res, b);
}
export async function supprimer(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  if (verrou(b, res)) return;
  await prisma.batCommande.delete({ where: { id: b.id } });
  res.json({ ok: true });
}

// Envoi direct d'une pièce vers le stockage (étape 1) puis inscription (étape 2).
export async function lienPiece(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  if (STORAGE_DRIVER !== 'blob') return res.status(400).json({ error: 'Stockage Blob requis.' });
  const nom = nomPiece(req.body?.nom); const mime = MIME[ext(nom)];
  if (!TYPES.includes(req.body?.type) || !mime) return res.status(400).json({ error: 'type ou nom de fichier invalide.' });
  const { issueSignedToken, presignUrl } = await import('@vercel/blob');
  const v = visuelsDe(b).find((x) => x.id === req.body?.visuel);
  if (!v) return res.status(400).json({ error: 'Visuel inconnu.' });
  const pathname = `${BLOB_PREFIX}bat/b${b.id}/${v.id}/${nom}`;
  const jeton = await issueSignedToken({ pathname, operations: ['put'], validUntil: Date.now() + 30 * 60 * 1000, allowedContentTypes: [mime], maximumSizeInBytes: 300 * 1024 * 1024 });
  const { presignedUrl } = await presignUrl(jeton, { pathname, operation: 'put', allowOverwrite: true, addRandomSuffix: false });
  const storeId = (process.env.BLOB_STORE_ID || (process.env.BLOB_READ_WRITE_TOKEN || '').split('_')[3] || '').replace(/^store_/, '');
  res.json({ url: presignedUrl, entetes: { 'x-api-version': '12', 'x-vercel-blob-store-id': storeId, 'x-vercel-blob-access': 'private', 'x-content-type': mime } });
}

export async function confirmerPiece(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  const type = req.body?.type; const nom = nomPiece(req.body?.nom); const mime = MIME[ext(nom)];
  if (!TYPES.includes(type) || !mime) return res.status(400).json({ error: 'type ou nom de fichier invalide.' });
  const vs = visuelsDe(b);
  const v = vs.find((x) => x.id === req.body?.visuel);
  if (!v) return res.status(400).json({ error: 'Visuel inconnu.' });
  const key = `${BLOB_PREFIX}bat/b${b.id}/${v.id}/${nom}`;
  let i; try { i = await infosFichier(key); } catch { return res.status(404).json({ error: 'Fichier non reçu par le stockage.' }); }
  v.pieces = (v.pieces || []).filter((x) => x.type !== type); // une seule pièce par type et par visuel
  v.pieces.push({ type, nom, key, taille: i.taille, contentType: mime });
  v.pieces.sort((x, y) => TYPES.indexOf(x.type) - TYPES.indexOf(y.type));
  const data = { visuels: JSON.stringify(vs), quantite: totalQte(vs) };
  if (b.validation === 'MODIFS') data.validation = 'EN_ATTENTE'; // nouveau BAT après demande de modification
  res.json({ bat: vue(await prisma.batCommande.update({ where: { id: b.id }, data })) });
}

export async function voirPiece(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  const p = piecesPlates(visuelsDe(b))[Number(req.params.i)];
  if (!p) return res.status(404).json({ error: 'Fichier introuvable.' });
  return envoyer(res, p, false);
}

async function envoyer(res, p, telecharger) {
  if (p.contentType.startsWith('video/') && !telecharger) return res.redirect(302, await lienLecture(p.key));
  const flux = await readStream({ key: p.key });
  res.setHeader('Content-Type', p.contentType);
  res.setHeader('Content-Disposition', `${telecharger ? 'attachment' : 'inline'}; filename="${p.nom}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  flux.on('error', () => res.destroy());
  flux.pipe(res);
}

export async function creerLien(req, res) {
  let b = await batOu404(req, res); if (!b) return;
  if (!piecesPlates(visuelsDe(b)).length) return res.status(400).json({ error: 'Préparez d’abord la maquette.' });
  if (!b.lienJeton) b = await prisma.batCommande.update({ where: { id: b.id }, data: { lienJeton: crypto.randomBytes(24).toString('base64url'), validation: b.validation || 'EN_ATTENTE' } });
  res.json({ chemin: `/bat/${b.lienJeton}` });
}

// ── Pennylane : clients (menu déroulant) et AR ────────────────
// Recherche directe dans Pennylane (nom qui commence par…, ou SIRET / SIREN exact) :
// pas de liste complète en mémoire, qui était tronquée et déclenchait la limite de requêtes.
const fiche = (c) => ({
  id: String(c.id), nom: c.name || c.label || [c.first_name, c.last_name].filter(Boolean).join(' '),
  siret: c.reg_no || c.siret || c.siren || '', tva: c.vat_number || '',
  ville: c.billing_address?.city || c.address?.city || '', cp: c.billing_address?.postal_code || '',
});
export async function clientsPennylane(req, res) {
  if (!pennylaneConfigure()) return res.status(503).json({ error: 'Pennylane non configuré.' });
  const brut = String(req.query.q || '').trim();
  const copie = await prisma.clientPennylane.count();
  if (brut.length < 2) return res.json({ clients: [], total: 0, copie });
  const vus = new Map();
  // 1. Copie locale : le nom (ou SIRET, ville) CONTIENT le texte — ex. « projecteam » → « E-PROJECTEAM ».
  const local = await prisma.clientPennylane.findMany({ take: 50, orderBy: { nom: 'asc' }, where: { OR: [
    { nom: { contains: brut, mode: 'insensitive' } }, { siret: { contains: brut.replace(/\s/g, '') } }, { ville: { contains: brut, mode: 'insensitive' } }] } });
  for (const c of local) vus.set(c.id, { id: c.id, nom: c.nom, siret: c.siret || '', ville: c.ville || '', cp: c.cp || '' });
  // 2. En direct dans Pennylane (clients créés depuis la dernière copie) : « commence par » ou SIRET exact.
  const variantes = [...new Set([brut, brut.toUpperCase(), brut.charAt(0).toUpperCase() + brut.slice(1).toLowerCase()])];
  const filtres = variantes.map((v) => [{ field: 'name', operator: 'start_with', value: v }]);
  const chiffres = brut.replace(/\s/g, '');
  if (/^\d{9,14}$/.test(chiffres)) filtres.push([{ field: 'reg_no', operator: 'eq', value: chiffres }]);
  for (const filter of filtres) {
    try {
      const r = await pl('/customers', { query: { limit: 50, filter } });
      for (const c of r?.items || []) vus.set(String(c.id), fiche(c));
    } catch (e) { if (e.status === 429) break; }
  }
  const liste = [...vus.values()].sort((x, y) => x.nom.localeCompare(y.nom, 'fr'));
  res.json({ clients: liste.slice(0, 50), total: liste.length, copie });
}

// Copie de tous les clients Pennylane, par tranches (appeler tant que `suivant` n'est pas nul).
export async function syncClientsPennylane(req, res) {
  if (!pennylaneConfigure()) return res.status(503).json({ error: 'Pennylane non configuré.' });
  let cursor = req.body?.suivant || undefined;
  let n = 0;
  for (let page = 0; page < 12; page += 1) {
    const r = await pl('/customers', { query: { limit: 100, cursor } });
    for (const c of r?.items || []) {
      const { tva, ...f } = fiche(c); // eslint-disable-line no-unused-vars
      await prisma.clientPennylane.upsert({ where: { id: f.id }, create: { ...f, majLe: new Date() }, update: { nom: f.nom, siret: f.siret, ville: f.ville, cp: f.cp, majLe: new Date() } });
      n += 1;
    }
    cursor = r?.has_more ? r.next_cursor : null;
    if (!cursor) break;
  }
  res.json({ copies: n, suivant: cursor || null, total: await prisma.clientPennylane.count() });
}

const descMug = (v, titre) => riche(
  ...(titre ? [titre] : []),
  v.mug === 'bicolore' ? `Mug en céramique bicolore : extérieur blanc, intérieur et anse ${(v.couleurNom || 'couleur').toLowerCase()}`
    : `Mug en céramique BLANC${v.mug === 'mat' ? ' MAT' : ''}`,
  'Livraison en boite\nMarquage quadri\nSurface de marquage : 20x10 cm\nDélai de livraison : 10 jours ouvrés après validation du BAT');

function construire(bat, { port = true } = {}) {
  const f = infos(bat); const vs = visuelsDe(bat); const q = totalQte(vs);
  // Visuels regroupés par mug + prix (une ligne d'AR par groupe, pas une par prénom en nominatif).
  const groupes = new Map();
  for (const v of vs) {
    const pu = v.prixVente ?? prixNum(f.prixVente) ?? 0;
    const cle = `${v.mug}|${v.couleur || ''}|${pu}`;
    const g = groupes.get(cle) || { v, pu, q: 0, noms: [] };
    g.q += Number(v.quantite) || 0; if (v.nom) g.noms.push(v.nom);
    groupes.set(cle, g);
  }
  const lignes = [...groupes.values()].filter((g) => g.q > 0).map((g) => ({ product_id: PL_OBJETRAMA.produitMug, quantity: g.q,
    raw_currency_unit_price: String(g.pu), unit: 'piece', vat_rate: PL_OBJETRAMA.tva,
    description: descMug(g.v, vs.length > 1 ? (bat.nominatif ? `${g.noms.length} prénoms / visuels` : g.noms.length && g.noms.length <= 6 ? `Visuels : ${g.noms.join(', ')}` : `${g.noms.length} visuels`) : null) }));
  if (bat.nominatif) lignes.push({ product_id: PL_OBJETRAMA.produitPerso, quantity: q, raw_currency_unit_price: String(PRIX_NOMINATIF), unit: 'piece', vat_rate: PL_OBJETRAMA.tva });
  // Port : grille 29 € + 10 €/carton (119 € max), ou « Franco de port » à 0 € quand la case est décochée.
  const fp = port ? fraisDePortBat(q) : 0;
  lignes.unshift({ product_id: PL_OBJETRAMA.produitPort, quantity: 1, raw_currency_unit_price: String(fp), unit: 'piece', vat_rate: PL_OBJETRAMA.tva, ...(fp === 0 ? { label: 'Franco de port' } : {}) });
  const j = new Date(); const fin = new Date(j.getTime() + 30 * 86400000);
  const corps = {
    date: j.toISOString().slice(0, 10), deadline: fin.toISOString().slice(0, 10), customer_id: Number(bat.plClientId),
    quote_template_id: PL_OBJETRAMA.modeleId, language: 'fr_FR', external_reference: `BAT-${bat.id}`,
    pdf_invoice_free_text: riche(`${f.client}${f.nom ? ` · ${f.nom}` : ''}`), invoice_lines: lignes,
  };
  const montantHt = lignes.reduce((s2, l) => s2 + prix(l.raw_currency_unit_price) * l.quantity, 0);
  return { corps, montantHt: Math.round(montantHt * 100) / 100 };
}

export async function apercuAR(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  const { corps, montantHt } = construire(b, { port: req.query.port !== '0' });
  res.json({ montantHt, lignes: corps.invoice_lines.map((l) => ({ libelle: l.label || ({ [PL_OBJETRAMA.produitMug]: 'Mug', [PL_OBJETRAMA.produitPort]: 'Frais de port 1 point FRANCE', [PL_OBJETRAMA.produitPerso]: 'Personnalisation nominative' })[l.product_id], description: texte(l.description), quantite: l.quantity, pu: prix(l.raw_currency_unit_price) })) });
}

export async function creerAR(req, res) {
  const b = await batOu404(req, res); if (!b) return;
  if (!b.plClientId) return res.status(400).json({ error: 'Choisissez d’abord le client Pennylane.' });
  if (b.arId) return res.status(409).json({ error: `AR déjà créé (${b.arNumero}).` });
  const vsAR = visuelsDe(b);
  if (!totalQte(vsAR) || vsAR.some((v) => v.prixVente == null && prixNum(infos(b).prixVente) == null)) return res.status(400).json({ error: 'Quantités et prix de vente requis.' });
  const { corps, montantHt } = construire(b, { port: req.body?.port !== false });
  const q = await pl('/quotes', { method: 'POST', body: corps });
  const r = await prisma.batCommande.update({ where: { id: b.id }, data: { arId: String(q.id), arNumero: q.quote_number || q.label, arUrl: q.public_file_url || null, arMontantHt: prix(q.currency_amount_before_tax) || montantHt } });
  res.json({ bat: vue(r) });
}

// ── Page publique (lien client) ───────────────────────────────
async function parJeton(jeton) {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(jeton || '')) return null;
  return prisma.batCommande.findUnique({ where: { lienJeton: jeton } });
}

export async function publicVoir(req, res) {
  const bat = await parJeton(req.params.jeton);
  if (!bat) return res.status(404).json({ error: 'Lien invalide ou expiré.' });
  const f = infos(bat);
  let ar;
  if (bat.arId && pennylaneConfigure()) {
    try {
      const [d, l] = await Promise.all([pl(`/quotes/${bat.arId}`), pl(`/quotes/${bat.arId}/invoice_lines`)]);
      ar = { numero: d.quote_number || bat.arNumero, pdf: d.public_file_url || bat.arUrl, deadline: d.deadline,
        totalHt: prix(d.currency_amount_before_tax), totalTtc: prix(d.currency_amount), tva: prix(d.currency_tax),
        lignes: (l.items || l || []).map((x) => ({ libelle: x.label || x.product?.label || '', description: texte(x.description), quantite: Number(x.quantity) || 0, pu: prix(x.raw_currency_unit_price), total: prix(x.currency_amount_before_tax) })) };
    } catch { ar = null; }
  }
  if (!ar && prixNum(f.prixVente) != null && bat.plClientId) {
    const { corps, montantHt } = construire(bat);
    ar = { numero: null, pdf: null, deadline: corps.deadline, totalHt: montantHt, tva: Math.round(montantHt * 20) / 100, totalTtc: Math.round(montantHt * 120) / 100,
      lignes: corps.invoice_lines.map((l) => ({ libelle: l.label || ({ [PL_OBJETRAMA.produitMug]: 'Mug', [PL_OBJETRAMA.produitPort]: 'Frais de port 1 point FRANCE', [PL_OBJETRAMA.produitPerso]: 'Personnalisation nominative' })[l.product_id], description: texte(l.description), quantite: l.quantity, pu: prix(l.raw_currency_unit_price), total: prix(l.raw_currency_unit_price) * l.quantity })) };
  }
  res.json({
    numero: `BAT-${bat.id}`, refObj: null, clientFinal: f.nom ? `${f.client} · ${f.nom}` : f.client, quantite: totalQte(visuelsDe(bat)),
    visuels: vue(bat).visuels.map((v, k) => ({ nom: v.nom || `Visuel ${k + 1}`, quantite: v.quantite, mug: libelleMug(v), pieces: v.pieces.map(({ i, type, nom, contentType }) => ({ i, type, nom, contentType })) })),
    marquage: null, technique: null, ar,
    pieces: piecesPlates(visuelsDe(bat)).map(({ type, nom, contentType }, i) => ({ i, type, nom, contentType })),
    validation: { statut: bat.validation || 'EN_ATTENTE', par: bat.validationPar, le: bat.validationLe, commentaire: bat.validationCommentaire },
  });
}

export async function publicPiece(req, res) {
  const bat = await parJeton(req.params.jeton);
  const p = bat && piecesPlates(visuelsDe(bat))[Number(req.params.i)];
  if (!p) return res.status(404).json({ error: 'Fichier introuvable.' });
  res.setHeader('X-Robots-Tag', 'noindex');
  return envoyer(res, p, !!req.query.telecharger);
}

export async function publicDecider(req, res) {
  const bat = await parJeton(req.params.jeton);
  if (!bat) return res.status(404).json({ error: 'Lien invalide ou expiré.' });
  if (bat.validation === 'VALIDE') return res.status(409).json({ error: 'Ce BAT est déjà validé.' });
  const decision = req.body?.decision;
  const nom = String(req.body?.nom || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const commentaire = String(req.body?.commentaire || '').trim().slice(0, 3000);
  if (!['VALIDE', 'MODIFS'].includes(decision)) return res.status(400).json({ error: 'Décision invalide.' });
  if (nom.length < 2) return res.status(400).json({ error: 'Indiquez votre nom.' });
  if (decision === 'MODIFS' && commentaire.length < 3) return res.status(400).json({ error: 'Précisez les modifications souhaitées.' });
  if (decision === 'VALIDE' && req.body?.accord !== true) return res.status(400).json({ error: 'Cochez la case de validation.' });
  const r = await prisma.batCommande.update({ where: { id: bat.id }, data: {
    validation: decision, validationPar: nom, validationLe: new Date(), validationCommentaire: commentaire || null,
    validationIp: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim().slice(0, 60) || null,
  } });
  // Validé : la commande entre dans le suivi de production (jamais avant).
  if (decision === 'VALIDE') {
    try {
      const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { id: 'asc' } });
      await creerCommandeDepuisBat(bat.id, admin, `BAT validé par ${nom}`);
    } catch (e) { console.error('Commande non créée après validation du BAT :', e); }
  }
  res.json({ validation: { statut: r.validation, par: r.validationPar, le: r.validationLe, commentaire: r.validationCommentaire } });
}
