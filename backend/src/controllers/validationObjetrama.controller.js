// ─────────────────────────────────────────────────────────────
//  Page de validation client OBJETRAMA (lien secret, sans compte) :
//  le client voit le BAT 3D, le fichier d'impression et l'AR de commande,
//  puis valide ou demande une modification. Une fois validé, c'est figé.
// ─────────────────────────────────────────────────────────────
import crypto from 'node:crypto';
import { prisma } from '../prisma.js';
import { readStream } from '../storage.js';
import { pl, pennylaneConfigure } from '../services/pennylane/client.js';
import { construireAR } from '../services/pennylane/arObjetrama.js';
import { lienLecture } from './objetrama.controller.js';
import { creerCommandeObjetrama } from '../services/objetramaCommande.js';

const VISIBLES = ['video', 'bat3d', 'impression']; // le BAT OBJETRAMA est leur propre document : pas remontré
const lirePieces = (r) => { try { return JSON.parse(r.pieces || '[]'); } catch { return []; } };
const prix = (s) => Number(String(s ?? '0').replace(/\s/g, '').replace(',', '.')) || 0;
const texteRiche = (d) => {
  if (!d) return '';
  try { return JSON.parse(d).map((p) => (p.children || []).map((c) => c.text).join('')).join('\n'); } catch { return String(d); }
};
const NOMS_PRODUITS = { 10581309: 'Mug', 11583763: 'Personnalisation nominative', 10582075: 'Frais de port 1 point FRANCE' };

async function parJeton(jeton) {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(jeton || '')) return null;
  return prisma.arObjetrama.findUnique({ where: { lienJeton: jeton } });
}

// ADMIN : crée (ou redonne) le lien de validation d'une commande.
export async function creerLien(req, res) {
  const rec = await prisma.arObjetrama.findUnique({ where: { id: Number(req.params.id) } });
  if (!rec) return res.status(404).json({ error: 'Commande introuvable.' });
  let r = rec;
  if (!rec.lienJeton) {
    r = await prisma.arObjetrama.update({ where: { id: rec.id }, data: { lienJeton: crypto.randomBytes(24).toString('base64url'), validation: 'EN_ATTENTE' } });
  }
  res.json({ jeton: r.lienJeton, chemin: `/validation/${r.lienJeton}` });
}

// Lignes de l'AR : celles du devis Pennylane s'il existe (ce que le client recevra), sinon le calcul.
async function lignesAR(rec) {
  if (rec.arId && pennylaneConfigure()) {
    try {
      const [devis, lignes] = await Promise.all([pl(`/quotes/${rec.arId}`), pl(`/quotes/${rec.arId}/invoice_lines`)]);
      const items = lignes.items || lignes || [];
      return {
        numero: devis.quote_number || rec.arNumero, pdf: devis.public_file_url || rec.arUrl || null, deadline: devis.deadline,
        totalHt: prix(devis.currency_amount_before_tax), totalTtc: prix(devis.currency_amount), tva: prix(devis.currency_tax),
        lignes: items.map((l) => ({ libelle: l.label || l.product?.label || NOMS_PRODUITS[l.product?.id] || '', description: texteRiche(l.description),
          quantite: Number(l.quantity) || 0, pu: prix(l.raw_currency_unit_price), total: prix(l.currency_amount_before_tax) || prix(l.raw_currency_unit_price) * (Number(l.quantity) || 0) })),
      };
    } catch { /* Pennylane indisponible : on retombe sur le calcul */ }
  }
  const ar = construireAR(rec);
  return {
    numero: rec.arNumero || null, pdf: rec.arUrl || null, deadline: ar.corps.deadline, totalHt: ar.montantHt, totalTtc: Math.round(ar.montantHt * 120) / 100, tva: Math.round(ar.montantHt * 20) / 100,
    lignes: ar.corps.invoice_lines.map((l) => ({ libelle: l.label || NOMS_PRODUITS[l.product_id] || '', description: texteRiche(l.description),
      quantite: l.quantity, pu: prix(l.raw_currency_unit_price), total: prix(l.raw_currency_unit_price) * l.quantity })),
  };
}

export async function voir(req, res) {
  const rec = await parJeton(req.params.jeton);
  if (!rec) return res.status(404).json({ error: 'Lien invalide ou expiré.' });
  let d = {};
  try { d = JSON.parse(rec.donnees || '{}'); } catch { /* rien */ }
  const pieces = lirePieces(rec).map((p, i) => ({ ...p, i })).filter((p) => VISIBLES.includes(p.type))
    .map(({ i, type, nom, contentType }) => ({ i, type, nom, contentType }));
  res.json({
    numero: rec.numero, refObj: rec.refObj, clientFinal: rec.clientFinal, quantite: rec.quantite,
    marquage: d.bat?.taille || null, technique: d.bat?.technique || null,
    pieces, ar: await lignesAR(rec),
    validation: { statut: rec.validation || 'EN_ATTENTE', par: rec.validationPar, le: rec.validationLe, commentaire: rec.validationCommentaire },
  });
}

export async function piece(req, res) {
  const rec = await parJeton(req.params.jeton);
  const p = rec && lirePieces(rec)[Number(req.params.i)];
  if (!p || !VISIBLES.includes(p.type)) return res.status(404).json({ error: 'Fichier introuvable.' });
  if (p.contentType.startsWith('video/') && !req.query.telecharger) return res.redirect(302, await lienLecture(p.key));
  const flux = await readStream({ key: p.key });
  res.setHeader('Content-Type', p.contentType);
  res.setHeader('Content-Disposition', `${req.query.telecharger ? 'attachment' : 'inline'}; filename="${p.nom}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Robots-Tag', 'noindex');
  flux.on('error', () => res.destroy());
  flux.pipe(res);
}

export async function decider(req, res) {
  const rec = await parJeton(req.params.jeton);
  if (!rec) return res.status(404).json({ error: 'Lien invalide ou expiré.' });
  if (rec.validation === 'VALIDE') return res.status(409).json({ error: 'Ce BAT est déjà validé.' });
  const decision = req.body?.decision;
  const nom = String(req.body?.nom || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const commentaire = String(req.body?.commentaire || '').trim().slice(0, 3000);
  if (!['VALIDE', 'MODIFS'].includes(decision)) return res.status(400).json({ error: 'Décision invalide.' });
  if (nom.length < 2) return res.status(400).json({ error: 'Indiquez votre nom.' });
  if (decision === 'MODIFS' && commentaire.length < 3) return res.status(400).json({ error: 'Précisez les modifications souhaitées.' });
  if (decision === 'VALIDE' && req.body?.accord !== true) return res.status(400).json({ error: 'Cochez la case de validation.' });
  const r = await prisma.arObjetrama.update({ where: { id: rec.id }, data: {
    validation: decision, validationPar: nom, validationLe: new Date(), validationCommentaire: commentaire || null,
    validationIp: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim().slice(0, 60) || null,
  } });
  // BAT validé : la commande de production est créée aussitôt (ou rattachée à celle déjà saisie).
  if (decision === 'VALIDE') {
    try {
      const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { id: 'asc' } });
      await creerCommandeObjetrama(r, admin?.id ?? null);
    } catch (e) {
      console.error('Commande OBJETRAMA non créée :', e);
      await prisma.arObjetrama.update({ where: { id: r.id }, data: { message: `Commande de production non créée : ${String(e.message).slice(0, 300)}` } });
    }
  }
  res.json({ validation: { statut: r.validation, par: r.validationPar, le: r.validationLe, commentaire: r.validationCommentaire } });
}
