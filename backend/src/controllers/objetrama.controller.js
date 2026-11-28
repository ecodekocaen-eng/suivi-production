// ─────────────────────────────────────────────────────────────
//  Commandes OBJETRAMA reçues de l'outil MY SUBLI (Mac) et AR Pennylane.
//  - POST /api/agent-objetrama/commandes (jeton OBJETRAMA_AGENT_TOKEN) : réception.
//    En production, l'AR est créé aussitôt (sauf s'il existe déjà dans Pennylane).
//    Depuis une version de test, jamais de création automatique (même base, même Pennylane).
//  - /api/objetrama (ADMIN) : liste, aperçu de l'AR, création à la main.
// ─────────────────────────────────────────────────────────────
import { prisma } from '../prisma.js';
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

const vue = (r) => {
  let d = {};
  try { d = JSON.parse(r.donnees || '{}'); } catch { /* données illisibles */ }
  return { ...r, donnees: undefined, lignes: d.lignes || [], livraison: d.livraison, bat: d.bat, alertes: d.alertes || [], position: d.position, dossier: d.dossier };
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
