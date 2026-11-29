// ─────────────────────────────────────────────────────────────
//  BAT client MY SUBLI pour une commande saisie à la main (tous clients).
//  La maquette (fichier d'impression dans le gabarit, BAT 3D, vidéo) est
//  fabriquée dans le navigateur de l'admin puis envoyée ici ; le fichier
//  d'impression et le BAT 3D sont aussi rangés dans la commande.
//  Le client valide par un lien secret ; l'AR Pennylane est facultatif.
// ─────────────────────────────────────────────────────────────
import crypto from 'node:crypto';
import { prisma } from '../prisma.js';
import { readStream, infosFichier, copyKey, makeFilename, STORAGE_DRIVER, BLOB_PREFIX } from '../storage.js';
import { dossierFichiers, recordFichierDirect, deleteFichier } from '../services/fichiers.service.js';
import { addLog } from '../services/log.service.js';
import { LOG_ACTIONS } from '../constants.js';
import { pl, plTous, pennylaneConfigure } from '../services/pennylane/client.js';
import { PL_OBJETRAMA, fraisDePort } from '../services/pennylane/arObjetrama.js';
import { lienLecture } from './objetrama.controller.js';

const TYPES = ['video', 'bat3d', 'impression'];
const MIME = { pdf: 'application/pdf', mp4: 'video/mp4' };
const MUGS = { blanc: 'MUG BLANC AVEC BOITE', mat: 'MUG BLANC MAT', bicolore: 'MUG BICOLORE' };
const lire = (s, d) => { try { return JSON.parse(s || ''); } catch { return d; } };
const nomPiece = (n) => String(n || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120);
const ext = (n) => (n.split('.').pop() || '').toLowerCase();
const prix = (s) => Number(String(s ?? '0').replace(/\s/g, '').replace(',', '.')) || 0;
const riche = (...p) => JSON.stringify(p.map((t) => ({ type: 'paragraph', children: [{ text: t }] })));
const texte = (d) => { try { return JSON.parse(d).map((p) => (p.children || []).map((c) => c.text).join('')).join('\n'); } catch { return d || ''; } };

const vue = (b) => b && ({ ...b, lienJeton: b.lienJeton, pieces: lire(b.pieces, []).map(({ type, nom, taille, contentType }, i) => ({ i, type, nom, taille, contentType })) });

async function commandeOu404(req, res) {
  const c = await prisma.commande.findUnique({ where: { id: Number(req.params.commandeId) }, include: { lignes: { orderBy: { ordre: 'asc' } } } });
  if (!c || c.supprime) { res.status(404).json({ error: 'Commande introuvable.' }); return null; }
  return c;
}
const batDe = (commandeId) => prisma.batCommande.findUnique({ where: { commandeId } });

// BAT validé (ou forçage admin) : la commande entre en production. Sans date de sortie,
// ou avec une date déjà passée, la sortie est fixée à 10 jours ouvrés (délai annoncé).
function plusJoursOuvres(date, n) {
  const d = new Date(date);
  while (n > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) n -= 1; }
  return d;
}
export async function envoyerEnProduction(commandeId, userId, raison) {
  const c = await prisma.commande.findUnique({ where: { id: commandeId } });
  if (!c || !c.batEnAttente) return c;
  const data = { batEnAttente: false };
  const aujourdhui = new Date(new Date().toISOString().slice(0, 10));
  if (!c.dateLivraison || c.dateLivraison < aujourdhui) {
    const s = plusJoursOuvres(new Date(), 10);
    data.dateLivraison = s;
    data.dateSortieTexte = s.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
  }
  const r = await prisma.commande.update({ where: { id: commandeId }, data });
  await addLog({ action: LOG_ACTIONS.COMMANDE_MODIFIEE, userId, commandeId, detail: `Envoyée en production (${raison})${data.dateSortieTexte ? `, sortie le ${data.dateSortieTexte}` : ''}` });
  return r;
}

export async function production(req, res) {
  const c = await commandeOu404(req, res); if (!c) return;
  if (req.body?.horsProduction) {
    await prisma.commande.update({ where: { id: c.id }, data: { batEnAttente: true } });
    await addLog({ action: LOG_ACTIONS.COMMANDE_MODIFIEE, userId: req.user.id, commandeId: c.id, detail: 'Mise hors production en attendant la validation du BAT' });
  } else {
    await envoyerEnProduction(c.id, req.user.id, 'forcé par un admin');
  }
  res.json({ ok: true });
}

// ── ADMIN ─────────────────────────────────────────────────────
export async function lire_(req, res) {
  const c = await commandeOu404(req, res); if (!c) return;
  res.json({ bat: vue(await batDe(c.id)), pennylane: pennylaneConfigure() });
}

export async function enregistrer(req, res) {
  const c = await commandeOu404(req, res); if (!c) return;
  const b = req.body || {};
  const data = {};
  if (b.mug !== undefined) { if (!MUGS[b.mug]) return res.status(400).json({ error: 'Mug inconnu.' }); data.mug = b.mug; }
  if (b.couleur !== undefined) data.couleur = /^#[0-9a-f]{6}$/i.test(b.couleur || '') ? b.couleur : null;
  if (b.couleurNom !== undefined) data.couleurNom = String(b.couleurNom || '').slice(0, 40) || null;
  if (b.position !== undefined) { if (!['centre', 'gauche', 'droite'].includes(b.position)) return res.status(400).json({ error: 'Position inconnue.' }); data.position = b.position; }
  for (const k of ['plClientId', 'plClientNom', 'plClientSiret']) if (b[k] !== undefined) data[k] = b[k] ? String(b[k]).slice(0, 200) : null;
  const bat = await prisma.batCommande.upsert({ where: { commandeId: c.id }, create: { commandeId: c.id, ...data }, update: data });
  res.json({ bat: vue(bat) });
}

// Envoi direct d'une pièce vers le stockage (étape 1) puis inscription (étape 2).
export async function lienPiece(req, res) {
  const c = await commandeOu404(req, res); if (!c) return;
  if (STORAGE_DRIVER !== 'blob') return res.status(400).json({ error: 'Stockage Blob requis.' });
  const nom = nomPiece(req.body?.nom); const mime = MIME[ext(nom)];
  if (!TYPES.includes(req.body?.type) || !mime) return res.status(400).json({ error: 'type ou nom de fichier invalide.' });
  const { issueSignedToken, presignUrl } = await import('@vercel/blob');
  const pathname = `${BLOB_PREFIX}bat/${c.id}/${nom}`;
  const jeton = await issueSignedToken({ pathname, operations: ['put'], validUntil: Date.now() + 30 * 60 * 1000, allowedContentTypes: [mime], maximumSizeInBytes: 300 * 1024 * 1024 });
  const { presignedUrl } = await presignUrl(jeton, { pathname, operation: 'put', allowOverwrite: true, addRandomSuffix: false });
  const storeId = (process.env.BLOB_STORE_ID || (process.env.BLOB_READ_WRITE_TOKEN || '').split('_')[3] || '').replace(/^store_/, '');
  res.json({ url: presignedUrl, entetes: { 'x-api-version': '12', 'x-vercel-blob-store-id': storeId, 'x-vercel-blob-access': 'private', 'x-content-type': mime } });
}

export async function confirmerPiece(req, res) {
  const c = await commandeOu404(req, res); if (!c) return;
  const type = req.body?.type; const nom = nomPiece(req.body?.nom); const mime = MIME[ext(nom)];
  if (!TYPES.includes(type) || !mime) return res.status(400).json({ error: 'type ou nom de fichier invalide.' });
  const key = `${BLOB_PREFIX}bat/${c.id}/${nom}`;
  let infos; try { infos = await infosFichier(key); } catch { return res.status(404).json({ error: 'Fichier non reçu par le stockage.' }); }
  let bat = await batDe(c.id) || await prisma.batCommande.create({ data: { commandeId: c.id } });
  const pieces = lire(bat.pieces, []);
  // Une seule pièce par type : l'ancienne (et sa copie dans la commande) est remplacée.
  for (const p of pieces.filter((x) => x.type === type)) {
    if (p.fichierId) { const f = await prisma.fichier.findUnique({ where: { id: p.fichierId } }); if (f) await deleteFichier(f, req.user.id).catch(() => {}); }
  }
  const piece = { type, nom, key, taille: infos.taille, contentType: mime, fichierId: null };
  // Fichier d'impression → visuel de la 1re ligne ; BAT 3D → documents. Copies indépendantes (purge à l'expédition).
  if (type !== 'video') {
    const ligneId = type === 'impression' ? (c.lignes[0]?.id ?? null) : null;
    const categorie = type === 'impression' ? 'VISUEL' : 'DOCUMENT';
    const dest = `${BLOB_PREFIX}${dossierFichiers(c.id, ligneId, categorie)}/${makeFilename(nom)}`;
    const { key: k2, url } = await copyKey(key, dest, mime);
    const f = await recordFichierDirect(c.id, { pathname: k2, url, nom, taille: infos.taille, type: mime }, req.user.id, ligneId, categorie);
    piece.fichierId = f.id;
  }
  const nouvelles = [...pieces.filter((x) => x.type !== type), piece].sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
  const data = { pieces: JSON.stringify(nouvelles) };
  if (bat.validation === 'MODIFS') data.validation = 'EN_ATTENTE'; // nouveau BAT après demande de modification
  bat = await prisma.batCommande.update({ where: { id: bat.id }, data });
  res.json({ bat: vue(bat) });
}

export async function voirPiece(req, res) {
  const bat = await batDe(Number(req.params.commandeId));
  const p = bat && lire(bat.pieces, [])[Number(req.params.i)];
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
  const c = await commandeOu404(req, res); if (!c) return;
  let bat = await batDe(c.id);
  if (!bat || !lire(bat.pieces, []).length) return res.status(400).json({ error: 'Préparez d’abord la maquette.' });
  if (!bat.lienJeton) bat = await prisma.batCommande.update({ where: { id: bat.id }, data: { lienJeton: crypto.randomBytes(24).toString('base64url'), validation: bat.validation || 'EN_ATTENTE' } });
  res.json({ chemin: `/bat/${bat.lienJeton}` });
}

// ── Pennylane : clients (menu déroulant) et AR ────────────────
let cacheClients = { t: 0, liste: [] };
export async function clientsPennylane(req, res) {
  if (!pennylaneConfigure()) return res.status(503).json({ error: 'Pennylane non configuré.' });
  if (Date.now() - cacheClients.t > 10 * 60 * 1000 || req.query.rafraichir) {
    const brut = await plTous('/customers', {}, 3000);
    cacheClients = { t: Date.now(), liste: brut.map((c) => ({
      id: String(c.id), nom: c.name || c.label || [c.first_name, c.last_name].filter(Boolean).join(' '),
      siret: c.reg_no || c.siret || c.siren || '', tva: c.vat_number || '',
      ville: c.billing_address?.city || c.address?.city || '', cp: c.billing_address?.postal_code || '',
    })).filter((c) => c.nom).sort((a, b) => a.nom.localeCompare(b.nom, 'fr')) };
  }
  const q = String(req.query.q || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
  const norme = (s) => String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const liste = q ? cacheClients.liste.filter((c) => norme(`${c.nom} ${c.siret} ${c.ville} ${c.cp}`).includes(q)) : cacheClients.liste;
  res.json({ clients: liste.slice(0, 50), total: liste.length });
}

const descMug = (bat) => riche(
  bat.mug === 'bicolore' ? `Mug en céramique bicolore : extérieur blanc, intérieur et anse ${(bat.couleurNom || 'couleur').toLowerCase()}`
    : `Mug en céramique BLANC${bat.mug === 'mat' ? ' MAT' : ''}`,
  'Livraison en boite\nMarquage quadri\nSurface de marquage : 20x10 cm\nDélai de livraison : 10 jours ouvrés après validation du BAT');

function construire(c, bat, { port = true } = {}) {
  const q = c.quantite || 0;
  const lignes = [{ product_id: PL_OBJETRAMA.produitMug, quantity: q, raw_currency_unit_price: String(c.prixVente || 0), unit: 'piece', vat_rate: PL_OBJETRAMA.tva, description: descMug(bat) }];
  if (port) {
    const fp = fraisDePort(q);
    lignes.unshift({ product_id: PL_OBJETRAMA.produitPort, quantity: 1, raw_currency_unit_price: String(fp), unit: 'piece', vat_rate: PL_OBJETRAMA.tva, ...(fp === 0 ? { label: 'Franco de port' } : {}) });
  }
  const j = new Date(); const fin = new Date(j.getTime() + 30 * 86400000);
  const corps = {
    date: j.toISOString().slice(0, 10), deadline: fin.toISOString().slice(0, 10), customer_id: Number(bat.plClientId),
    quote_template_id: PL_OBJETRAMA.modeleId, language: 'fr_FR', external_reference: `SUIVI-${c.reference || c.id}`,
    pdf_invoice_free_text: riche(`Commande ${c.reference || ''} · ${c.nom || c.designation || ''}`.trim()), invoice_lines: lignes,
  };
  const montantHt = lignes.reduce((s, l) => s + prix(l.raw_currency_unit_price) * l.quantity, 0);
  return { corps, montantHt: Math.round(montantHt * 100) / 100 };
}

export async function apercuAR(req, res) {
  const c = await commandeOu404(req, res); if (!c) return;
  const bat = await batDe(c.id) || { mug: 'blanc' };
  const { corps, montantHt } = construire(c, bat, { port: req.query.port !== '0' });
  res.json({ montantHt, lignes: corps.invoice_lines.map((l) => ({ libelle: l.label || ({ [PL_OBJETRAMA.produitMug]: 'Mug', [PL_OBJETRAMA.produitPort]: 'Frais de port 1 point FRANCE' })[l.product_id], description: texte(l.description), quantite: l.quantity, pu: prix(l.raw_currency_unit_price) })) });
}

export async function creerAR(req, res) {
  const c = await commandeOu404(req, res); if (!c) return;
  const bat = await batDe(c.id);
  if (!bat?.plClientId) return res.status(400).json({ error: 'Choisissez d’abord le client Pennylane.' });
  if (bat.arId) return res.status(409).json({ error: `AR déjà créé (${bat.arNumero}).` });
  if (!c.quantite || c.prixVente == null) return res.status(400).json({ error: 'Quantité et prix de vente de la commande requis.' });
  const { corps, montantHt } = construire(c, bat, { port: req.body?.port !== false });
  const q = await pl('/quotes', { method: 'POST', body: corps });
  const r = await prisma.batCommande.update({ where: { id: bat.id }, data: { arId: String(q.id), arNumero: q.quote_number || q.label, arUrl: q.public_file_url || null, arMontantHt: prix(q.currency_amount_before_tax) || montantHt } });
  await addLog({ action: LOG_ACTIONS.COMMANDE_MODIFIEE, detail: `AR Pennylane ${r.arNumero} créé (${bat.plClientNom})`, userId: req.user.id, commandeId: c.id });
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
  const c = await prisma.commande.findUnique({ where: { id: bat.commandeId } });
  if (!c || c.supprime) return res.status(404).json({ error: 'Lien invalide ou expiré.' });
  let ar;
  if (bat.arId && pennylaneConfigure()) {
    try {
      const [d, l] = await Promise.all([pl(`/quotes/${bat.arId}`), pl(`/quotes/${bat.arId}/invoice_lines`)]);
      ar = { numero: d.quote_number || bat.arNumero, pdf: d.public_file_url || bat.arUrl, deadline: d.deadline,
        totalHt: prix(d.currency_amount_before_tax), totalTtc: prix(d.currency_amount), tva: prix(d.currency_tax),
        lignes: (l.items || l || []).map((x) => ({ libelle: x.label || x.product?.label || '', description: texte(x.description), quantite: Number(x.quantity) || 0, pu: prix(x.raw_currency_unit_price), total: prix(x.currency_amount_before_tax) })) };
    } catch { ar = null; }
  }
  if (!ar && c.prixVente != null) {
    const { corps, montantHt } = construire(c, bat);
    ar = { numero: null, pdf: null, deadline: corps.deadline, totalHt: montantHt, tva: Math.round(montantHt * 20) / 100, totalTtc: Math.round(montantHt * 120) / 100,
      lignes: corps.invoice_lines.map((l) => ({ libelle: l.label || (l.product_id === PL_OBJETRAMA.produitMug ? 'Mug' : 'Frais de port 1 point FRANCE'), description: texte(l.description), quantite: l.quantity, pu: prix(l.raw_currency_unit_price), total: prix(l.raw_currency_unit_price) * l.quantity })) };
  }
  res.json({
    numero: c.reference, refObj: null, clientFinal: c.nom || c.client, quantite: c.quantite,
    marquage: null, technique: null, ar,
    pieces: lire(bat.pieces, []).map(({ type, nom, contentType }, i) => ({ i, type, nom, contentType })),
    validation: { statut: bat.validation || 'EN_ATTENTE', par: bat.validationPar, le: bat.validationLe, commentaire: bat.validationCommentaire },
  });
}

export async function publicPiece(req, res) {
  const bat = await parJeton(req.params.jeton);
  const p = bat && lire(bat.pieces, [])[Number(req.params.i)];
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
  await addLog({ action: LOG_ACTIONS.COMMANDE_MODIFIEE, commandeId: bat.commandeId,
    detail: decision === 'VALIDE' ? `BAT validé par le client (${nom})` : `Modification du BAT demandée par ${nom} : « ${commentaire.slice(0, 300)} »` });
  if (decision === 'VALIDE') await envoyerEnProduction(bat.commandeId, null, `BAT validé par ${nom}`);
  res.json({ validation: { statut: r.validation, par: r.validationPar, le: r.validationLe, commentaire: r.validationCommentaire } });
}
