// ─────────────────────────────────────────────────────────────
//  Aperçu neutre d'un BAT : lien que le client (revendeur) peut transmettre à
//  son propre client. Mêmes visuels (vidéo, 6 vues, fichier d'impression),
//  mais sans marque, sans nom de client, sans prix ni validation.
// ─────────────────────────────────────────────────────────────
import crypto from 'node:crypto';
import { prisma } from '../prisma.js';
import * as bat from './bat.controller.js';
import * as obj from './validationObjetrama.controller.js';

const jetonValide = (j) => /^[A-Za-z0-9_-]{20,60}$/.test(j || '');

async function resoudre(neutre) {
  if (!jetonValide(neutre)) return null;
  const b = await prisma.batCommande.findUnique({ where: { lienNeutre: neutre } });
  if (b?.lienJeton) return { voir: bat.publicVoir, piece: bat.publicPiece, jeton: b.lienJeton };
  const o = await prisma.arObjetrama.findUnique({ where: { lienNeutre: neutre } });
  if (o?.lienJeton) return { voir: obj.voir, piece: obj.piece, jeton: o.lienJeton };
  return null;
}

// Création (ou reprise) du lien neutre depuis la page de validation (jeton principal).
async function creer(table, req, res) {
  const jeton = req.params.jeton;
  if (!jetonValide(jeton)) return res.status(404).json({ error: 'Lien invalide.' });
  const rec = await prisma[table].findUnique({ where: { lienJeton: jeton } });
  if (!rec) return res.status(404).json({ error: 'Lien invalide.' });
  const r = rec.lienNeutre ? rec : await prisma[table].update({ where: { id: rec.id }, data: { lienNeutre: crypto.randomBytes(24).toString('base64url') } });
  res.json({ chemin: `/apercu/${r.lienNeutre}` });
}
export const creerBat = (req, res) => creer('batCommande', req, res);
export const creerObjetrama = (req, res) => creer('arObjetrama', req, res);

export async function voir(req, res) {
  const r = await resoudre(req.params.jeton);
  if (!r) return res.status(404).json({ error: 'Lien invalide ou expiré.' });
  let code = 200; let corps = null;
  const capte = { status(c) { code = c; return capte; }, json(d) { corps = d; return capte; }, setHeader() {} };
  await r.voir({ ...req, params: { jeton: r.jeton } }, capte);
  if (code !== 200 || !corps) return res.status(code).json(corps || { error: 'Introuvable.' });
  res.setHeader('X-Robots-Tag', 'noindex');
  res.json({
    neutre: true, numero: null, refObj: null, clientFinal: null, quantite: corps.quantite,
    marquage: corps.marquage, technique: corps.technique, ar: null, validation: null,
    pieces: corps.pieces, visuels: corps.visuels?.map(({ nom, quantite, mug, pieces }) => ({ nom, quantite, mug, pieces })),
  });
}

export async function piece(req, res) {
  const r = await resoudre(req.params.jeton);
  if (!r) return res.status(404).json({ error: 'Fichier introuvable.' });
  req.params.jeton = r.jeton;
  // Nom de fichier neutre au téléchargement (les noms d'origine contiennent le nom du revendeur).
  const setHeader = res.setHeader.bind(res);
  res.setHeader = (k, v) => setHeader(k, String(k).toLowerCase() === 'content-disposition'
    ? String(v).replace(/filename="([^"]*)"/, (m, nom) => `filename="${/^VIDEO3D_/i.test(nom) ? 'video-3d' : /^BAT3D_/i.test(nom) ? 'bat-3d' : 'fichier-impression'}.${(nom.split('.').pop() || 'pdf').toLowerCase()}"`)
    : v);
  return r.piece(req, res);
}
