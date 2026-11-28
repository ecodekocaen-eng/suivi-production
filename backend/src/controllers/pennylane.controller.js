// ─────────────────────────────────────────────────────────────
//  Pennylane — contrôleur (lecture seule pour l'instant).
// ─────────────────────────────────────────────────────────────
import { pl, plTous, essai, pennylaneConfigure } from '../services/pennylane/client.js';

export async function etat(req, res) {
  res.json({ configure: pennylaneConfigure() });
}

// GET /api/pennylane/exploration?client=pop&n=5
// Renvoie : clients correspondants, modèles de documents, derniers devis du client
// (avec leurs lignes) et les numérotations — pour reproduire les AR existants.
export async function exploration(req, res) {
  const motif = String(req.query.client || 'pop').toLowerCase();
  const n = Math.min(Number(req.query.n) || 5, 20);

  const clients = await essai(plTous('/customers', {}, 500));
  const trouves = Array.isArray(clients)
    ? clients.filter((c) => JSON.stringify([c.name, c.label, c.reference, c.external_reference]).toLowerCase().includes(motif))
    : clients;

  const devis = await essai(plTous('/quotes', { sort: '-id' }, 300));
  const ids = Array.isArray(trouves) ? new Set(trouves.map((c) => c.id)) : new Set();
  const devisClient = Array.isArray(devis)
    ? devis.filter((q) => ids.has(q.customer?.id) || JSON.stringify(q.customer || {}).toLowerCase().includes(motif)).slice(0, n)
    : devis;

  const details = [];
  if (Array.isArray(devisClient)) {
    for (const q of devisClient) {
      details.push({
        devis: await essai(pl(`/quotes/${q.id}`)),
        lignes: await essai(plTous(`/quotes/${q.id}/invoice_lines`, {}, 100)),
        sections: await essai(plTous(`/quotes/${q.id}/invoice_line_sections`, {}, 50)),
      });
    }
  }

  res.json({
    motif,
    clients: trouves,
    nbDevisLus: Array.isArray(devis) ? devis.length : devis,
    devis: details,
    modeles: await essai(plTous('/customer_invoice_templates', {}, 50)),
    numerotations: await essai(pl('/numberings')),
    produits: await essai(plTous('/products', {}, 200)),
  });
}
