// ─────────────────────────────────────────────────────────────
//  AR de commande (devis Pennylane) pour POP FRANCE / OBJETRAMA, modèle MY SUBLI.
//  Reproduit les AR saisis à la main (novembre 2026) :
//   - client POP FRANCE, modèle de devis MY SUBLI, validité 30 jours ;
//   - texte libre = objet du mail de commande (« Cde_OBJ…_….xls CLIENT FINAL ») ;
//   - ligne « Mug » (prix du bon de commande) + description type ;
//   - ligne « Personnalisation nominative » si le bon en contient ;
//   - ligne « Frais de port 1 point FRANCE » selon la grille par cartons de 36.
//  Jamais de doublon : on cherche d'abord un devis POP FRANCE portant la même réf. OBJ….
// ─────────────────────────────────────────────────────────────
import { pl, plTous } from './client.js';

export const PL_OBJETRAMA = {
  clientId: 1446378131456, // POP FRANCE
  modeleId: 397988, // modèle de devis MY SUBLI
  produitMug: 10581309, // « Mug »
  produitPerso: 11583763, // « Personnalisation nominative »
  produitPort: 10582075, // « Frais de port 1 point FRANCE »
  tva: 'FR_200',
  validiteJours: 30,
};

// Grille de port (cartons de 36) : 19 € puis +10 € par carton, plafond 119 € (dès 361), franco dès 1008.
// BAT clients (MY SUBLI) : 29 € le premier carton de 36, 10 € par carton en plus, 119 € maximum.
export function fraisDePortBat(mugs) {
  if (!mugs) return 0;
  return Math.min(29 + 10 * (Math.ceil(mugs / 36) - 1), 119);
}

export function fraisDePort(mugs) {
  if (!mugs) return 0;
  if (mugs >= 1008) return 0;
  const cartons = Math.ceil(mugs / 36);
  return Math.min(19 + 10 * (cartons - 1), 119);
}

const riche = (...paragraphes) => JSON.stringify(paragraphes.map((t) => ({ type: 'paragraph', children: [{ text: t }] })));
const descMug = (mat) => riche(`Mug en céramique BLANC${mat ? ' MAT' : ''}`,
  'Livraison en boite\nMarquage quadri\nSurface de marquage : 20x10 cm\nDélai de livraison : 10 jours ouvrés après validation du BAT');
const prix = (s) => Number(String(s ?? '0').replace(/\s/g, '').replace(',', '.')) || 0;
const jour = (d) => d.toISOString().slice(0, 10);

// Construit le devis à partir des données envoyées par le Mac. Renvoie { corps, mugs, montantHt, remarques }.
export function construireAR(rec) {
  const d = JSON.parse(rec.donnees || '{}');
  const lignes = [];
  const remarques = [];
  let mugs = 0;
  for (const l of d.lignes || []) {
    const art = String(l.article || '');
    const q = Number(l.qte) || 0;
    const pu = prix(l.pu);
    if (/^\d{6}$/.test(art)) {
      const mat = /\bMAT\b/i.test(l.designation || '') || art === '100246';
      if (!['671375', '100246'].includes(art)) remarques.push(`article ${art} (${l.designation}) inconnu : mis en « Mug », à vérifier`);
      mugs += q;
      lignes.push({ product_id: PL_OBJETRAMA.produitMug, quantity: q, raw_currency_unit_price: String(pu), unit: 'piece', vat_rate: PL_OBJETRAMA.tva, description: descMug(mat) });
    } else if (/NOMINATIVE/i.test(art)) {
      lignes.push({ product_id: PL_OBJETRAMA.produitPerso, quantity: q, raw_currency_unit_price: String(pu), unit: 'piece', vat_rate: PL_OBJETRAMA.tva });
      remarques.push('personnalisation nominative : quantité du bon de commande, à ajuster au nombre de noms si besoin');
    } else if (pu > 0) {
      lignes.push({ label: art, quantity: q, raw_currency_unit_price: String(pu), unit: 'piece', vat_rate: PL_OBJETRAMA.tva });
      remarques.push(`ligne « ${art} » reprise telle quelle, à vérifier`);
    } // lignes « incluses » ou frais fixes à 0 € : ignorées, comme dans les AR saisis à la main
  }
  const port = fraisDePort(mugs);
  if (mugs) {
    lignes.unshift(mugs >= 1008
      ? { product_id: PL_OBJETRAMA.produitPort, quantity: 1, raw_currency_unit_price: '0', label: 'Franco de port', unit: 'piece', vat_rate: PL_OBJETRAMA.tva }
      : { product_id: PL_OBJETRAMA.produitPort, quantity: 1, raw_currency_unit_price: String(port), unit: 'piece', vat_rate: PL_OBJETRAMA.tva });
  }
  if (!mugs) remarques.push('aucune ligne de mug lue sur le bon de commande');
  const aujourdhui = new Date();
  const echeance = new Date(aujourdhui.getTime() + PL_OBJETRAMA.validiteJours * 86400000);
  const sujet = rec.sujet || `Cde_${rec.refObj}_${rec.numero}.xls ${(rec.clientFinal || '').slice(0, 30)}`.trim();
  const corps = {
    date: jour(aujourdhui),
    deadline: jour(echeance),
    customer_id: PL_OBJETRAMA.clientId,
    quote_template_id: PL_OBJETRAMA.modeleId,
    language: 'fr_FR',
    external_reference: `OBJETRAMA-${rec.refObj || rec.numero}`,
    pdf_invoice_free_text: riche(sujet),
    invoice_lines: lignes,
  };
  const montantHt = lignes.reduce((s, l) => s + prix(l.raw_currency_unit_price) * (Number(l.quantity) || 0), 0);
  return { corps, mugs, port, montantHt: Math.round(montantHt * 100) / 100, remarques };
}

// Devis POP FRANCE déjà existant pour cette commande (saisi à la main ou créé avant).
export async function chercherARExistant(rec) {
  let devis;
  try {
    devis = await plTous('/quotes', { filter: [{ field: 'customer_id', operator: 'eq', value: String(PL_OBJETRAMA.clientId) }], sort: '-id' }, 400);
  } catch {
    devis = (await plTous('/quotes', { sort: '-id' }, 400)).filter((q) => q.customer?.id === PL_OBJETRAMA.clientId);
  }
  const ref = rec.refObj || '';
  return devis.find((q) => q.external_reference === `OBJETRAMA-${ref || rec.numero}`
    || (ref && String(q.pdf_invoice_free_text || '').includes(ref))) || null;
}

// Crée l'AR (sauf s'il existe déjà). Renvoie les champs à enregistrer sur ArObjetrama.
export async function creerAR(rec) {
  const existant = await chercherARExistant(rec);
  if (existant) {
    return { statut: 'AR_EXISTANT', arId: String(existant.id), arNumero: existant.quote_number || existant.label, arUrl: existant.public_file_url || null,
      arMontantHt: prix(existant.currency_amount_before_tax), message: 'AR déjà présent dans Pennylane : rien créé.' };
  }
  const { corps, montantHt, remarques } = construireAR(rec);
  if (!corps.invoice_lines.length) throw new Error('aucune ligne à facturer');
  const q = await pl('/quotes', { method: 'POST', body: corps });
  return { statut: 'AR_CREE', arId: String(q.id), arNumero: q.quote_number || q.label, arUrl: q.public_file_url || null,
    arMontantHt: prix(q.currency_amount_before_tax) || montantHt, message: remarques.join(' · ') || null };
}
