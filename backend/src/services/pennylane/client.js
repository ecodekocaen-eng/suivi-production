// ─────────────────────────────────────────────────────────────
//  Client de l'API Pennylane v2 (https://app.pennylane.com/api/external/v2).
//  Jeton : variable d'environnement PENNYLANE_API_TOKEN (jamais exposée au navigateur).
//  Pagination par curseur : { items, has_more, next_cursor }.
// ─────────────────────────────────────────────────────────────
const BASE = 'https://app.pennylane.com/api/external/v2';

export const pennylaneConfigure = () => (process.env.PENNYLANE_API_TOKEN || '').length >= 10;

export class PennylaneError extends Error {
  constructor(status, message, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export async function pl(chemin, { method = 'GET', query, body, essais = 3 } = {}) {
  if (!pennylaneConfigure()) throw new PennylaneError(503, 'Pennylane non configuré (PENNYLANE_API_TOKEN manquant).');
  const url = new URL(BASE + chemin);
  for (const [k, v] of Object.entries(query || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.PENNYLANE_API_TOKEN}`,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const texte = await res.text();
  let data = null;
  try { data = texte ? JSON.parse(texte) : null; } catch { data = texte; }
  // Trop de requêtes : on patiente (Retry-After ou 1 s, 2 s) puis on réessaie.
  if (res.status === 429 && essais > 1) {
    const attente = Math.min(Number(res.headers.get('retry-after')) * 1000 || (4 - essais) * 1000, 5000);
    await new Promise((r) => setTimeout(r, attente));
    return pl(chemin, { method, query, body, essais: essais - 1 });
  }
  if (!res.ok) {
    const msg = (data && (data.message || data.error)) || `Pennylane : erreur ${res.status}`;
    throw new PennylaneError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg), data);
  }
  return data;
}

// Parcourt les pages jusqu'à `max` éléments.
export async function plTous(chemin, query = {}, max = 200) {
  const items = [];
  let cursor;
  do {
    const page = await pl(chemin, { query: { ...query, limit: Math.min(100, max - items.length), cursor } });
    items.push(...(page?.items || []));
    cursor = page?.has_more ? page.next_cursor : null;
  } while (cursor && items.length < max);
  return items;
}

// Variante tolérante : renvoie { erreur } au lieu de lever (pour la page d'exploration).
export async function essai(promesse) {
  try { return await promesse; } catch (e) { return { erreur: e.message, statut: e.status, detail: e.detail }; }
}
