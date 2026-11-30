// ─────────────────────────────────────────────────────────────
//  Commandes OBJETRAMA reçues de l'outil MY SUBLI (Mac) et AR Pennylane.
//  - POST /api/agent-objetrama/commandes (jeton OBJETRAMA_AGENT_TOKEN) : réception.
//    En production, l'AR est créé aussitôt (sauf s'il existe déjà dans Pennylane).
//    Depuis une version de test, jamais de création automatique (même base, même Pennylane).
//  - /api/objetrama (ADMIN) : liste, aperçu de l'AR, création à la main.
// ─────────────────────────────────────────────────────────────
import { prisma } from '../prisma.js';
import { readStream, infosFichier, STORAGE_DRIVER, BLOB_PREFIX } from '../storage.js';
import { pennylaneConfigure } from '../services/pennylane/client.js';
import { construireAR, creerAR } from '../services/pennylane/arObjetrama.js';
import { creerCommandeObjetrama } from '../services/objetramaCommande.js';

const enProduction = () => process.env.VERCEL_ENV ? process.env.VERCEL_ENV === 'production' : process.env.NODE_ENV === 'production';
const arAuto = () => enProduction() && process.env.OBJETRAMA_AR_AUTO !== 'false' && pennylaneConfigure();
const net = (s, n = 500) => (s == null ? null : String(s).replace(/\s+/g, ' ').trim().slice(0, n) || null);

async function tenterAR(rec) {
  try {
    const r = await creerAR(rec);
    return prisma.arObjetrama.update({ where: { id: rec.id }, data: r });
  } catch (e) {
    return prisma.arObjetrama.update({ where: { id: rec.id }, data: { statut: 'ERREUR', message: net(e.message) } });
  }
}

// Réception d'une commande (idempotente par n° de commande).
export async function recevoir(req, res) {
  const b = req.body || {};
  const numero = net(b.numero, 20);
  if (!numero || !/^\d{4,}$/.test(numero)) return res.status(400).json({ error: 'numero de commande manquant ou invalide.' });
  const lignes = Array.isArray(b.lignes) ? b.lignes.slice(0, 30) : [];
  const quantite = lignes.filter((l) => /^\d{6}$/.test(String(l.article || ''))).reduce((s, l) => s + (Number(l.qte) || 0), 0);
  const data = {
    refObj: net(b.refObj, 30),
    sujet: net(b.sujet, 200),
    clientFinal: net(b.clientFinal, 200),
    quantite,
    donnees: JSON.stringify({ lignes, livraison: b.livraison || null, bat: b.bat || null, alertes: b.alertes || [], position: b.position || null, fichiers: b.fichiers || [], dossier: b.dossier || null }).slice(0, 100000),
  };
  // Commande retraitée sur le Mac : on retire les anciennes pièces qui ne font plus partie de ses fichiers.
  const existant = await prisma.arObjetrama.findUnique({ where: { numero } });
  if (existant?.pieces && Array.isArray(b.fichiers) && b.fichiers.length) {
    const garder = lirePieces(existant).filter((p) => p.type === 'bat' || p.type === 'bc' || b.fichiers.includes(p.nom));
    data.pieces = JSON.stringify(garder);
  }
  let rec = await prisma.arObjetrama.upsert({ where: { numero }, create: { numero, ...data }, update: data });
  // sansAR : commande préparée avant la liaison (AR sans doute déjà fait à la main) → jamais d'AR automatique.
  if (arAuto() && !b.sansAR && (rec.statut === 'RECU' || rec.statut === 'ERREUR')) rec = await tenterAR(rec);
  res.json({ commande: { numero: rec.numero, statut: rec.statut, arNumero: rec.arNumero, arUrl: rec.arUrl, message: rec.message }, arAuto: arAuto() });
}

const lirePieces = (r) => { try { return JSON.parse(r.pieces || '[]'); } catch { return []; } };

const vue = (r) => {
  let d = {};
  try { d = JSON.parse(r.donnees || '{}'); } catch { /* données illisibles */ }
  let aRefaire = null; try { aRefaire = r.aRefaire ? JSON.parse(r.aRefaire) : null; } catch { /* rien */ }
  return { ...r, aRefaire: aRefaire && { nom: aRefaire.nom, position: aRefaire.position, le: aRefaire.le }, donnees: undefined, pieces: lirePieces(r).map(({ type, nom, taille, contentType }, i) => ({ i, type, nom, taille, contentType })), lignes: d.lignes || [], livraison: d.livraison, bat: d.bat, alertes: d.alertes || [], position: d.position, dossier: d.dossier };
};

// Liste : commandes en cours ; ?archives=1 pour les archivées. Une commande dont la commande de
// production est expédiée est archivée d'elle-même.
export async function lister(req, res) {
  const ids = (await prisma.arObjetrama.findMany({ where: { archive: false, commandeId: { not: null } }, select: { id: true, commandeId: true } }));
  if (ids.length) {
    const expediees = new Set((await prisma.commande.findMany({ where: { id: { in: ids.map((x) => x.commandeId) }, statut: 'Expédié' }, select: { id: true } })).map((c) => c.id));
    const aArchiver = ids.filter((x) => expediees.has(x.commandeId)).map((x) => x.id);
    if (aArchiver.length) await prisma.arObjetrama.updateMany({ where: { id: { in: aArchiver } }, data: { archive: true } });
  }
  const archives = req.query.archives === '1';
  const liste = await prisma.arObjetrama.findMany({ where: { archive: archives }, orderBy: { numero: 'desc' }, take: 300 });
  const nbArchives = await prisma.arObjetrama.count({ where: { archive: true } });
  const cmd = new Map((await prisma.commande.findMany({ where: { id: { in: liste.map((r) => r.commandeId).filter(Boolean) } }, select: { id: true, reference: true, statut: true } })).map((c) => [c.id, c]));
  res.json({ commandes: liste.map((r) => ({ ...vue(r), commande: r.commandeId ? cmd.get(r.commandeId) || null : null })), nbArchives, pennylane: pennylaneConfigure(), arAuto: arAuto() });
}

// Archiver / désarchiver : { ids: [..], archive: true|false }.
export async function archiver(req, res) {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Boolean);
  if (!ids.length) return res.status(400).json({ error: 'Aucune commande sélectionnée.' });
  const r = await prisma.arObjetrama.updateMany({ where: { id: { in: ids } }, data: { archive: req.body?.archive !== false } });
  res.json({ modifiees: r.count });
}

export async function apercu(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  if (!rec) return res.status(404).json({ error: 'Commande introuvable.' });
  const ar = construireAR(rec);
  res.json({ ...ar, corps: { ...ar.corps, invoice_lines: ar.corps.invoice_lines.map((l) => ({ ...l, description: l.description ? JSON.parse(l.description).map((p) => p.children[0].text).join('\n') : undefined })) } });
}

export async function creer(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  if (!rec) return res.status(404).json({ error: 'Commande introuvable.' });
  if (rec.statut === 'AR_CREE' || rec.statut === 'AR_EXISTANT') return res.status(409).json({ error: `AR déjà présent (${rec.arNumero}).` });
  if (!pennylaneConfigure()) return res.status(503).json({ error: 'Pennylane non configuré.' });
  res.json({ commande: vue(await tenterAR(rec)) });
}

// ── Pièces de la commande (BAT OBJETRAMA, BAT 3D, fichier d'impression) ─────
const TYPES_PIECE = ['video', 'bat3d', 'bat', 'impression', 'bc'];
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4' };

const nomPiece = (n) => String(n || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120);
const extPiece = (n) => (n.split('.').pop() || '').toLowerCase();
const cheminPiece = (numero, nom) => `${BLOB_PREFIX}objetrama/${numero}/${nom}`;

// Étape 1 — le Mac demande un lien d'envoi direct vers le stockage (comme les gros
// fichiers de l'application) : le fichier ne passe pas par le serveur, aucune limite de taille.
export async function lienPiece(req, res) {
  if (STORAGE_DRIVER !== 'blob') return res.status(400).json({ error: 'Stockage Blob requis.' });
  const rec = await prisma.arObjetrama.findUnique({ where: { numero: String(req.params.numero) } });
  if (!rec) return res.status(404).json({ error: 'Commande inconnue : envoyez la commande avant ses pièces.' });
  const nom = nomPiece(req.body?.nom);
  const mime = MIME[extPiece(nom)];
  if (!TYPES_PIECE.includes(req.body?.type) || !mime) return res.status(400).json({ error: 'type ou nom de fichier invalide.' });
  const { issueSignedToken, presignUrl } = await import('@vercel/blob');
  const pathname = cheminPiece(rec.numero, nom);
  const jeton = await issueSignedToken({ pathname, operations: ['put'], validUntil: Date.now() + 30 * 60 * 1000,
    allowedContentTypes: [mime], maximumSizeInBytes: 300 * 1024 * 1024 });
  const { presignedUrl } = await presignUrl(jeton, { pathname, operation: 'put', allowOverwrite: true, addRandomSuffix: false });
  const storeId = (process.env.BLOB_STORE_ID || (process.env.BLOB_READ_WRITE_TOKEN || '').split('_')[3] || '').replace(/^store_/, '');
  res.json({ url: presignedUrl, entetes: { 'x-api-version': '12', 'x-vercel-blob-store-id': storeId, 'x-vercel-blob-access': 'private', 'x-content-type': mime } });
}

// Étape 2 — une fois le fichier envoyé, le Mac le fait inscrire sur la commande.
// Une pièce de même nom (ou son ancien aperçu JPEG) est remplacée.
export async function confirmerPiece(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { numero: String(req.params.numero) } });
  if (!rec) return res.status(404).json({ error: 'Commande inconnue.' });
  const nom = nomPiece(req.body?.nom);
  const type = req.body?.type;
  if (!TYPES_PIECE.includes(type) || !MIME[extPiece(nom)]) return res.status(400).json({ error: 'type ou nom de fichier invalide.' });
  const key = cheminPiece(rec.numero, nom);
  let infos;
  try { infos = await infosFichier(key); } catch { return res.status(404).json({ error: 'Fichier non reçu par le stockage.' }); }
  const radical = nom.replace(/\.[^.]+$/, '');
  const pieces = lirePieces(rec).filter((p) => p.nom.replace(/\.[^.]+$/, '') !== radical);
  pieces.push({ type, nom, key, taille: infos.taille, contentType: MIME[extPiece(nom)] });
  pieces.sort((x, y) => TYPES_PIECE.indexOf(x.type) - TYPES_PIECE.indexOf(y.type) || x.nom.localeCompare(y.nom));
  await prisma.arObjetrama.update({ where: { id: rec.id }, data: { pieces: JSON.stringify(pieces) } });
  res.json({ ok: true, taille: infos.taille });
}

// Affichage d'une pièce dans le navigateur (ADMIN).
export async function voirPiece(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  const p = rec && lirePieces(rec)[Number(req.params.i)];
  if (!p) return res.status(404).json({ error: 'Fichier introuvable.' });
  if (p.contentType.startsWith('video/')) return res.redirect(302, await lienLecture(p.key));
  const flux = await readStream({ key: p.key });
  res.setHeader('Content-Type', p.contentType);
  res.setHeader('Content-Disposition', `inline; filename="${p.nom}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  flux.on('error', () => res.destroy());
  flux.pipe(res);
}

// Lien de lecture signé et temporaire (vidéos : le stockage gère la lecture par morceaux qu'exige Safari).
export async function lienLecture(key) {
  const { issueSignedToken, presignUrl } = await import('@vercel/blob');
  const jeton = await issueSignedToken({ pathname: key, operations: ['get'], validUntil: Date.now() + 2 * 60 * 60 * 1000 });
  return (await presignUrl(jeton, { pathname: key, operation: 'get', access: 'private' })).presignedUrl;
}

// Crée (ou retrouve) la commande de production d'une commande OBJETRAMA.
export async function creerCommande(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  if (!rec) return res.status(404).json({ error: 'Commande introuvable.' });
  const { commande, existante } = await creerCommandeObjetrama(rec, req.user.id);
  res.json({ commande: { id: commande.id, reference: commande.reference }, existante });
}

// ── Modifications à la main (ADMIN) ───────────────────────────
const dateFr = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s.split('-').reverse().join('/') : null;

// Date de sortie souhaitée (délai express) : { sortieSouhaitee: 'AAAA-MM-JJ' | null }.
// Reprise à la création de la commande ; si la commande existe déjà, sa date de sortie est mise à jour aussi.
export async function modifier(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  if (!rec) return res.status(404).json({ error: 'Commande introuvable.' });
  const v = req.body?.sortieSouhaitee || null;
  if (v && !dateFr(v)) return res.status(400).json({ error: 'Date invalide.' });
  const r = await prisma.arObjetrama.update({ where: { id: rec.id }, data: { sortieSouhaitee: v } });
  if (v && rec.commandeId) {
    await prisma.commande.update({ where: { id: rec.commandeId }, data: { dateSortieTexte: dateFr(v), dateLivraison: new Date(`${v}T12:00:00Z`) } }).catch(() => {});
  }
  res.json({ commande: vue(r) });
}

// Remplacement du fichier de marquage, étape 1 : lien d'envoi direct (le fichier ne passe pas par le serveur).
export async function lienRemplacement(req, res) {
  if (STORAGE_DRIVER !== 'blob') return res.status(400).json({ error: 'Stockage Blob requis.' });
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  if (!rec) return res.status(404).json({ error: 'Commande introuvable.' });
  if (rec.validation === 'VALIDE') return res.status(409).json({ error: 'BAT déjà validé : modifiez directement la commande de production.' });
  const nom = nomPiece(req.body?.nom);
  const mime = MIME[extPiece(nom)];
  if (!mime || mime.startsWith('video/')) return res.status(400).json({ error: 'Fichier PDF, PNG ou JPG attendu.' });
  const { issueSignedToken, presignUrl } = await import('@vercel/blob');
  const pathname = `${BLOB_PREFIX}objetrama/${rec.numero}/remplacement/${Date.now()}-${nom}`;
  const jeton = await issueSignedToken({ pathname, operations: ['put'], validUntil: Date.now() + 30 * 60 * 1000, allowedContentTypes: [mime], maximumSizeInBytes: 300 * 1024 * 1024 });
  const { presignedUrl } = await presignUrl(jeton, { pathname, operation: 'put', allowOverwrite: true, addRandomSuffix: false });
  const storeId = (process.env.BLOB_STORE_ID || (process.env.BLOB_READ_WRITE_TOKEN || '').split('_')[3] || '').replace(/^store_/, '');
  res.json({ pathname, url: presignedUrl, entetes: { 'x-api-version': '12', 'x-vercel-blob-store-id': storeId, 'x-vercel-blob-access': 'private', 'x-content-type': mime } });
}

// Étape 2 : le fichier (et/ou la position du logo choisie à la main) est inscrit « à refaire » ;
// le Mac pose le fichier dans le gabarit à cette position et refait BAT 3D + vidéo.
const POSITIONS = ['centre', 'gauche', 'droite'];
const TEXTE_POSITION = { centre: '', gauche: 'logo calé côté gauche de la zone de marquage (choisi à la main)', droite: 'logo calé côté droit de la zone de marquage (choisi à la main)' };
export async function remplacer(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  if (!rec) return res.status(404).json({ error: 'Commande introuvable.' });
  if (rec.validation === 'VALIDE') return res.status(409).json({ error: 'BAT déjà validé : modifiez directement la commande de production.' });
  const position = POSITIONS.includes(req.body?.position) ? req.body.position : null;
  const key = req.body?.pathname ? String(req.body.pathname) : null;
  if (!key && !position) return res.status(400).json({ error: 'Fichier ou position attendu.' });
  let precedent = {}; try { precedent = JSON.parse(rec.aRefaire || '{}'); } catch { /* rien */ }
  let fichier = {};
  if (key) {
    if (!key.startsWith(`${BLOB_PREFIX}objetrama/${rec.numero}/remplacement/`)) return res.status(400).json({ error: 'Fichier invalide.' });
    let infos;
    try { infos = await infosFichier(key); } catch { return res.status(404).json({ error: 'Fichier non reçu par le stockage.' }); }
    fichier = { key, nom: nomPiece(req.body?.nom), taille: infos.taille };
  } else if (precedent.key) fichier = { key: precedent.key, nom: precedent.nom, taille: precedent.taille }; // fichier pas encore relevé par le Mac
  let d = {}; try { d = JSON.parse(rec.donnees || '{}'); } catch { /* rien */ }
  if (position) d.position = TEXTE_POSITION[position];
  const r = await prisma.arObjetrama.update({ where: { id: rec.id }, data: {
    aRefaire: JSON.stringify({ ...fichier, ...(position ? { position } : {}), le: new Date().toISOString() }),
    donnees: JSON.stringify(d),
    // le client avait demandé une modification : le nouveau BAT est de nouveau à valider
    ...(rec.validation === 'MODIFS' ? { validation: 'EN_ATTENTE' } : {}),
  } });
  res.json({ commande: vue(r) });
}

// ── Côté Mac : fichiers remplacés à retraiter ─────────────────
export async function aRefaire(req, res) {
  const liste = await prisma.arObjetrama.findMany({ where: { aRefaire: { not: null } } });
  const out = [];
  for (const r of liste) {
    let a; try { a = JSON.parse(r.aRefaire); } catch { continue; }
    out.push({ numero: r.numero, nom: a.nom || null, le: a.le, position: a.position || null, url: a.key ? await lienLecture(a.key) : null });
  }
  res.json({ commandes: out });
}

export async function refait(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { numero: String(req.params.numero) } });
  if (!rec) return res.status(404).json({ error: 'Commande inconnue.' });
  const le = req.body?.le;
  let a = {}; try { a = JSON.parse(rec.aRefaire || '{}'); } catch { /* rien */ }
  if (!le || a.le === le) await prisma.arObjetrama.update({ where: { id: rec.id }, data: { aRefaire: null } });
  res.json({ ok: true });
}

// Pièces fabriquées dans le navigateur (maquette immédiate après remplacement du fichier) : mêmes étapes que le Mac.
async function parId(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  if (!rec) { res.status(404).json({ error: 'Commande introuvable.' }); return null; }
  req.params.numero = rec.numero;
  return rec;
}
export async function lienPieceAdmin(req, res) { if (await parId(req, res)) return lienPiece(req, res); }
export async function confirmerPieceAdmin(req, res) { if (await parId(req, res)) return confirmerPiece(req, res); }
