// ─────────────────────────────────────────────────────────────
//  Maintenance ponctuelle : le gabarit OBJETRAMA contenait deux micro-traits
//  parasites (côté droit, ~195 mm). On les retire des PDF déjà stockés :
//  fichiers des commandes, pièces OBJETRAMA, pièces des BAT clients.
//  Appel par lots (POST /api/objetrama/maintenance/gabarit?depuis=N) jusqu'à « fini ».
// ─────────────────────────────────────────────────────────────
import { nettoyerPdf } from '../utils/gabaritPdf.js';
import { prisma } from '../prisma.js';
import { STORAGE_DRIVER, readBuffer } from '../storage.js';

async function reecrire(key, buf, contentType = 'application/pdf') {
  const { put } = await import('@vercel/blob');
  await put(key, buf, { access: 'private', contentType, addRandomSuffix: false, allowOverwrite: true });
}

const estPdf = (nom, type) => /\.pdf$/i.test(nom || '') || type === 'application/pdf';

// Liste de tout ce qu'il faut examiner, dans un ordre stable.
async function cibles() {
  const out = [];
  for (const f of await prisma.fichier.findMany({ orderBy: { id: 'asc' } })) {
    if (estPdf(f.nom, f.type)) out.push({ src: 'fichier', id: f.id, key: f.chemin, url: f.url, nom: f.nom });
  }
  for (const r of await prisma.arObjetrama.findMany({ orderBy: { id: 'asc' } })) {
    let ps = []; try { ps = JSON.parse(r.pieces || '[]'); } catch { /* rien */ }
    ps.forEach((p, i) => { if (p.type === 'impression' && estPdf(p.nom)) out.push({ src: 'objetrama', id: r.id, i, key: p.key, nom: p.nom }); });
  }
  for (const b of await prisma.batCommande.findMany({ orderBy: { id: 'asc' } })) {
    let vs = []; try { vs = JSON.parse(b.visuels || '[]'); } catch { /* rien */ }
    vs.forEach((v, k) => (v.pieces || []).forEach((p, i) => { if (p.type === 'impression' && estPdf(p.nom)) out.push({ src: 'bat', id: b.id, k, i, key: p.key, nom: p.nom }); }));
  }
  return out;
}

async function majTaille(c, taille) {
  if (c.src === 'fichier') return prisma.fichier.update({ where: { id: c.id }, data: { taille } });
  if (c.src === 'objetrama') {
    const r = await prisma.arObjetrama.findUnique({ where: { id: c.id } });
    const ps = JSON.parse(r.pieces || '[]'); if (ps[c.i]?.key === c.key) ps[c.i].taille = taille;
    return prisma.arObjetrama.update({ where: { id: c.id }, data: { pieces: JSON.stringify(ps) } });
  }
  const b = await prisma.batCommande.findUnique({ where: { id: c.id } });
  const vs = JSON.parse(b.visuels || '[]'); const p = vs[c.k]?.pieces?.[c.i]; if (p?.key === c.key) p.taille = taille;
  return prisma.batCommande.update({ where: { id: c.id }, data: { visuels: JSON.stringify(vs) } });
}

export async function nettoyerGabarit(req, res) {
  if (STORAGE_DRIVER !== 'blob') return res.status(400).json({ error: 'Stockage Blob requis.' });
  const depuis = Math.max(0, Number(req.query.depuis) || 0);
  const lot = Math.min(40, Math.max(1, Number(req.query.lot) || 15));
  const tout = await cibles();
  const debut = Date.now(); const corriges = []; const erreurs = [];
  let i = depuis;
  for (; i < tout.length && i < depuis + lot && Date.now() - debut < 45000; i++) {
    const c = tout[i];
    try {
      const propre = await nettoyerPdf(await readBuffer({ key: c.key, url: c.url }));
      if (!propre) continue;
      await reecrire(c.key, propre);
      await majTaille(c, propre.length);
      corriges.push(c.nom);
    } catch (e) { erreurs.push(`${c.nom} : ${e.message}`); }
  }
  res.json({ total: tout.length, suivant: i, fini: i >= tout.length, corriges, erreurs });
}
