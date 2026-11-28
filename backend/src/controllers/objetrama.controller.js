// ─────────────────────────────────────────────────────────────
//  Commandes OBJETRAMA reçues de l'outil MY SUBLI (Mac) et AR Pennylane.
//  - POST /api/agent-objetrama/commandes (jeton OBJETRAMA_AGENT_TOKEN) : réception.
//    En production, l'AR est créé aussitôt (sauf s'il existe déjà dans Pennylane).
//    Depuis une version de test, jamais de création automatique (même base, même Pennylane).
//  - /api/objetrama (ADMIN) : liste, aperçu de l'AR, création à la main.
// ─────────────────────────────────────────────────────────────
import { prisma } from '../prisma.js';
import { saveBuffer, readStream } from '../storage.js';
import { pennylaneConfigure } from '../services/pennylane/client.js';
import { construireAR, creerAR } from '../services/pennylane/arObjetrama.js';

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
  let rec = await prisma.arObjetrama.upsert({ where: { numero }, create: { numero, ...data }, update: data });
  // sansAR : commande préparée avant la liaison (AR sans doute déjà fait à la main) → jamais d'AR automatique.
  if (arAuto() && !b.sansAR && (rec.statut === 'RECU' || rec.statut === 'ERREUR')) rec = await tenterAR(rec);
  res.json({ commande: { numero: rec.numero, statut: rec.statut, arNumero: rec.arNumero, arUrl: rec.arUrl, message: rec.message }, arAuto: arAuto() });
}

const lirePieces = (r) => { try { return JSON.parse(r.pieces || '[]'); } catch { return []; } };

const vue = (r) => {
  let d = {};
  try { d = JSON.parse(r.donnees || '{}'); } catch { /* données illisibles */ }
  return { ...r, donnees: undefined, pieces: lirePieces(r).map(({ type, nom, taille, contentType }, i) => ({ i, type, nom, taille, contentType })), lignes: d.lignes || [], livraison: d.livraison, bat: d.bat, alertes: d.alertes || [], position: d.position, dossier: d.dossier };
};

export async function lister(req, res) {
  const liste = await prisma.arObjetrama.findMany({ orderBy: { numero: 'desc' }, take: 300 });
  res.json({ commandes: liste.map(vue), pennylane: pennylaneConfigure(), arAuto: arAuto() });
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
const TYPES_PIECE = ['bat', 'bat3d', 'impression'];
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

// Envoi d'une pièce par le Mac : corps brut (≤ 4 Mo), ?type=bat|bat3d|impression&nom=…
// Une pièce de même nom remplace la précédente.
export async function recevoirPiece(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { numero: String(req.params.numero) } });
  if (!rec) return res.status(404).json({ error: 'Commande inconnue : envoyez la commande avant ses pièces.' });
  const type = String(req.query.type || '');
  const nom = String(req.query.nom || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120);
  const ext = (nom.split('.').pop() || '').toLowerCase();
  if (!TYPES_PIECE.includes(type) || !MIME[ext]) return res.status(400).json({ error: 'type ou nom de fichier invalide.' });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'fichier vide.' });
  const { key } = await saveBuffer(req.body, { subdir: `objetrama/${rec.numero}`, filename: nom, contentType: MIME[ext] });
  const pieces = lirePieces(rec).filter((p) => p.nom !== nom);
  pieces.push({ type, nom, key, taille: req.body.length, contentType: MIME[ext] });
  await prisma.arObjetrama.update({ where: { id: rec.id }, data: { pieces: JSON.stringify(pieces) } });
  res.json({ ok: true, pieces: pieces.length });
}

// Affichage d'une pièce dans le navigateur (ADMIN).
export async function voirPiece(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  const p = rec && lirePieces(rec)[Number(req.params.i)];
  if (!p) return res.status(404).json({ error: 'Fichier introuvable.' });
  const flux = await readStream({ key: p.key });
  res.setHeader('Content-Type', p.contentType);
  res.setHeader('Content-Disposition', `inline; filename="${p.nom}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  flux.on('error', () => res.destroy());
  flux.pipe(res);
}
