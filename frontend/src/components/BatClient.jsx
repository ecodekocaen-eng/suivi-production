// ─────────────────────────────────────────────────────────────
//  Fenêtre d'un BAT client MY SUBLI (onglet « BAT clients ») :
//  commande en brouillon (mêmes champs que le formulaire de commande + livraison),
//  maquette fabriquée ici (gabarit 200 × 97 mm, BAT 3D, vidéo), lien client,
//  AR Pennylane facultatif. Rien n'entre dans le suivi de production avant la
//  validation du client (ou l'ordre « Envoyer en production »).
// ─────────────────────────────────────────────────────────────
import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Box, Film, Link2, LoaderCircle, Scissors, Search, Send, Upload, FileText, PlayCircle, Plus, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { fmtDateTime, fmtEuro } from '../format.js';
import { useConfirm, useToast } from '../ui/feedback.jsx';
import Modal from '../ui/Modal.jsx';
import ChampsCommande from './ChampsCommande.jsx';
import ChampsLivraison, { livraisonInitiale, payloadLivraison, livraisonRemplie } from './ChampsLivraison.jsx';

export const COMBOS = [['Orange', '#e2561c'], ['Vert', '#4a8a45'], ['Bleu marine', '#13245e'], ['Jaune', '#f0b800'], ['Noir', '#2a2a2d'], ['Rouge', '#c4161c']];
export const MUGS = { blanc: 'Blanc', mat: 'Blanc mat', bicolore: 'Bicolore' };
const PIECES = { video: ['Vidéo', Film], bat3d: ['BAT 3D', Box], impression: ['Impression', Scissors] };
export const VALIDATIONS = { EN_ATTENTE: ['En attente du client', 'badge-warning'], VALIDE: ['Validé', 'badge-success'], MODIFS: ['Modifs demandées', 'badge-danger'] };

const formVide = () => ({ client: '', nom: '', dateCommande: new Date().toISOString().slice(0, 10), dateSortieTexte: '', prixEsat: '0.2', prixVente: '', atelier: '', notes: '' });

function ClientPennylane({ bat, onChoisi }) {
  const [q, setQ] = useState('');
  const [liste, setListe] = useState(null);
  const [copie, setCopie] = useState(null);
  const [sync, setSync] = useState('');
  // Copie complète des clients Pennylane (recherche « contient »), par tranches.
  const copier = async () => {
    let suivant = null; let total = 0;
    try {
      do {
        setSync(`Copie des clients Pennylane… ${total}`);
        const r = await api.post('/bat/pennylane/sync', { suivant });
        suivant = r.suivant; total = r.total;
      } while (suivant);
      setCopie(total); setSync('');
      if (q.trim().length >= 2) api.get(`/bat/pennylane/clients?q=${encodeURIComponent(q.trim())}`).then((r) => setListe(r.clients));
    } catch (e) { setSync(`Copie interrompue : ${e.message}`); }
  };
  const [ouvert, setOuvert] = useState(false);
  const minuterie = useRef(null);
  useEffect(() => {
    if (!ouvert) return undefined;
    clearTimeout(minuterie.current);
    if (q.trim().length < 2) { setListe('aide'); return undefined; }
    setListe(null);
    minuterie.current = setTimeout(() => {
      api.get(`/bat/pennylane/clients?q=${encodeURIComponent(q.trim())}`).then((r) => { setListe(r.clients); setCopie(r.copie); }).catch(() => setListe([]));
    }, 350);
    return () => clearTimeout(minuterie.current);
  }, [q, ouvert]);
  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Search size={14} />
        <input type="text" value={ouvert ? q : (bat?.plClientNom || '')} placeholder="Client Pennylane : début du nom ou SIRET…"
               onFocus={() => { setOuvert(true); setQ(''); }} onBlur={() => setTimeout(() => setOuvert(false), 250)} onChange={(e) => setQ(e.target.value)} style={{ width: '100%' }} />
      </div>
      {bat?.plClientSiret && !ouvert && <div className="muted" style={{ fontSize: '.78rem' }}>SIRET {bat.plClientSiret}</div>}
      {ouvert && (
        <div className="card" style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, maxHeight: 260, overflow: 'auto', marginTop: 4, padding: 4 }}>
          {liste === 'aide' ? <div className="muted" style={{ padding: 8 }}>Tapez le début du nom (au moins 2 lettres) ou le SIRET.</div>
            : liste === null ? <div className="muted" style={{ padding: 8 }}>Recherche dans Pennylane…</div>
            : liste.length === 0 ? <div className="muted" style={{ padding: 8 }}>Aucun client trouvé pour « {q.trim()} ».</div>
              : liste.map((c) => (
                <button key={c.id} type="button" className="btn btn-ghost btn-sm" style={{ display: 'block', width: '100%', textAlign: 'left', height: 'auto', padding: '6px 8px' }}
                        onMouseDown={() => onChoisi(c)}>
                  <div className="strong">{c.nom}</div>
                  <div className="muted" style={{ fontSize: '.75rem' }}>{[c.siret && `SIRET ${c.siret}`, c.cp, c.ville].filter(Boolean).join(' · ')}</div>
                </button>
              ))}
          <div style={{ borderTop: '1px solid #eee', marginTop: 4, padding: '6px 8px', fontSize: '.75rem' }} className="muted">
            {sync || (copie ? <>Recherche dans {copie} clients copiés · <a href="#" onMouseDown={(e) => { e.preventDefault(); copier(); }}>actualiser la copie</a></>
              : <>Pour trouver un nom qui <em>contient</em> le texte (ex. « E-PROJECTEAM ») : <a href="#" onMouseDown={(e) => { e.preventDefault(); copier(); }}>copier la liste des clients Pennylane</a> (une fois, ~1 min)</>)}
          </div>
        </div>
      )}
    </div>
  );
}

// Formulaire de la commande en brouillon (création ou modification).
export function FormulaireBat({ bat = null, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(() => ({ ...formVide(), ...(bat?.brouillon?.form || {}) }));
  // La livraison est gardée au format d'envoi (payloadLivraison) : on la remet au format du formulaire.
  const [livraison, setLivraison] = useState(() => {
    const l = bat?.brouillon?.livraison; if (!l) return livraisonInitiale(null);
    const e = l.expediteur;
    return livraisonInitiale({ ...l, expediteur: typeof e === 'string' ? { id: e } : e?.adresse ? { id: 'commande', adresse: e.adresse } : null });
  });
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState('');
  const submit = async (e) => {
    e?.preventDefault?.();
    setBusy(true); setErreur('');
    try {
      const corps = { form, livraison: livraisonRemplie(livraison) ? payloadLivraison(livraison) : null };
      const r = bat ? await api.put(`/bat/${bat.id}`, corps) : await api.post('/bat', corps);
      toast.success(bat ? 'BAT enregistré.' : 'BAT créé : ajoutez maintenant les visuels.');
      onSaved(r.bat);
    } catch (err) { setErreur(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={bat ? `BAT-${bat.id} · commande` : 'Nouveau BAT client'} description="Hors suivi de production jusqu’à la validation du client" icon={<BadgeCheck />} size="lg"
           onClose={onClose} onSubmit={submit} busy={busy}
           footer={<><button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Annuler</button>
             <button className="btn btn-primary" disabled={busy}>{busy && <LoaderCircle className="spin" />}{bat ? 'Enregistrer' : 'Créer le BAT'}</button></>}>
      {erreur && <div className="alert alert-error" role="alert">{erreur}</div>}
      <ChampsCommande form={form} setForm={setForm} edition />
      <ChampsLivraison livraison={livraison} setLivraison={setLivraison} form={form} setForm={setForm} />
    </Modal>
  );
}

// Fenêtre de travail d'un BAT : maquette, lien client, AR, envoi en production.
export default function BatClient({ batId, onClose, onChange }) {
  const toast = useToast();
  const confirmer = useConfirm();
  const [bat, setBat] = useState(null);
  const [pennylane, setPennylane] = useState(false);
  const [fichiers, setFichiers] = useState({});
  const [busy, setBusy] = useState(false);
  const [etape, setEtape] = useState('');
  const [port, setPort] = useState(true);
  const [editer, setEditer] = useState(false);
  const charger = () => api.get(`/bat/${batId}`).then((r) => { setBat(r.bat); setPennylane(r.pennylane); });
  useEffect(() => { charger().catch((e) => toast.error(e.message)); }, [batId]); // eslint-disable-line react-hooks/exhaustive-deps
  const maj = (b) => { setBat(b); onChange?.(); };

  if (!bat) return <Modal title="BAT client" onClose={onClose}><LoaderCircle className="spin" /></Modal>;
  if (editer) return <FormulaireBat bat={bat} onClose={() => setEditer(false)} onSaved={(b) => { setEditer(false); maj(b); }} />;

  const f = bat.brouillon?.form || {};
  const enProd = !!bat.commandeId;
  const visuels = bat.visuels || [];
  const enregistrer = async (data) => { try { maj((await api.put(`/bat/${bat.id}`, data)).bat); } catch (e) { toast.error(e.message); } };
  // Visuels : on renvoie la liste complète (sans les pièces, gardées côté serveur).
  const ecrireVisuels = (liste) => enregistrer({ visuels: liste.map(({ pieces, ...v }) => v) });
  const majVisuel = (id, champs) => ecrireVisuels(visuels.map((v) => (v.id === id ? { ...v, ...champs } : v)));
  const ajouterVisuel = () => ecrireVisuels([...visuels, { nom: '', quantite: 0, mug: 'blanc', position: 'centre' }]);
  const retirerVisuel = async (v) => {
    const ok = await confirmer({ title: 'Retirer ce visuel ?', message: `${v.nom || 'Visuel'} · ${v.quantite} mugs, avec sa maquette.`, confirmLabel: 'Retirer', tone: 'danger' });
    if (ok) ecrireVisuels(visuels.filter((x) => x.id !== v.id));
  };

  const envoyer = async (visuel, type, nom, blob) => {
    const lien = await api.post(`/bat/${bat.id}/pieces/lien`, { visuel, type, nom });
    const r = await fetch(lien.url, { method: 'PUT', headers: lien.entetes, body: blob });
    if (!r.ok) throw new Error(`Envoi de ${nom} impossible (${r.status})`);
    maj((await api.post(`/bat/${bat.id}/pieces/confirmer`, { visuel, type, nom })).bat);
  };

  // Fabrique la maquette d'un visuel (fichier d'impression ; 3D + vidéo si avec3d).
  const fabriquerUn = async (v, k, fichier, avec3d = true, etiquette = '') => {
    const { fabriquerMaquette } = await import('../objetrama/maquette.js');
    const couleurs = v.mug === 'bicolore' && v.couleur ? { interieur: v.couleur, anse: v.couleur } : {};
    const m = await fabriquerMaquette({ fichier, mat: v.mug === 'mat', couleurs, position: v.position || 'centre', avec3d, onEtape: (t) => setEtape(`${etiquette}${t}`) });
    const base = `BAT${bat.id}-${k + 1}_${String(v.nom || 'visuel').replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}_${v.mug}${v.quantite ? `_x${v.quantite}` : ''}`;
    setEtape(`${etiquette}envoi…`);
    await envoyer(v.id, 'impression', `IMPRESSION_${base}.pdf`, m.impression);
    if (m.bat3d) await envoyer(v.id, 'bat3d', `BAT3D_${base}.pdf`, m.bat3d);
    if (m.video) await envoyer(v.id, 'video', `VIDEO3D_${base}.mp4`, m.video);
    return m.alertes;
  };

  // Plusieurs fichiers d'un coup : un visuel par fichier (nom = nom du fichier), maquettes enchaînées.
  // Au-delà de 10 fichiers (nominatif…), 3D et vidéo seulement sur les 3 premiers, en exemples.
  const importer = async (liste) => {
    const fichiersImportes = [...liste];
    if (!fichiersImportes.length) return;
    setBusy('import');
    try {
      const reg = visuels[0] || { mug: 'blanc', position: 'centre' };
      const vide = visuels.length === 1 && !visuels[0].pieces?.length && !visuels[0].nom;
      const gardes = vide ? [] : visuels;
      const nouveaux = fichiersImportes.map((fi) => ({ nom: fi.name.replace(/\.[^.]+$/, ''), quantite: bat.nominatif ? 1 : (vide ? visuels[0].quantite : 0),
        mug: reg.mug || 'blanc', couleur: reg.couleur, couleurNom: reg.couleurNom, position: reg.position || 'centre' }));
      const r = await api.put(`/bat/${bat.id}`, { visuels: [...gardes.map(({ pieces, ...v }) => v), ...nouveaux] });
      maj(r.bat);
      const crees = r.bat.visuels.slice(-nouveaux.length);
      const alertes = [];
      const avec3dPour = (i) => fichiersImportes.length <= 10 || i < 3;
      for (const [i, v] of crees.entries()) {
        const k = gardes.length + i;
        setFichiers((x) => ({ ...x, [v.id]: fichiersImportes[i] }));
        alertes.push(...(await fabriquerUn(v, k, fichiersImportes[i], avec3dPour(i), `${i + 1}/${crees.length} · `)));
      }
      toast.success(`${crees.length} visuel${crees.length > 1 ? 's' : ''} importé${crees.length > 1 ? 's' : ''} : remplissez les quantités et les prix.${fichiersImportes.length > 10 ? ' 3D et vidéo faites sur les 3 premiers (exemples).' : ''}${alertes.length ? ` (${[...new Set(alertes)].join(' · ')})` : ''}`);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); setEtape(''); }
  };

  // Remplacer le fichier d'un visuel, ou tout refaire après un changement de mug / position.
  const refaire = async (cibles) => {
    setBusy('import');
    try {
      for (const [i, { v, k, fichier }] of cibles.entries()) await fabriquerUn(v, k, fichier, cibles.length <= 10 || i < 3, `${i + 1}/${cibles.length} · `);
      toast.success('Maquettes refaites.');
    } catch (e) { toast.error(e.message); } finally { setBusy(false); setEtape(''); }
  };

  // Réglages communs (mug, couleur, logo) appliqués à tous les visuels.
  const reglages = visuels[0] || { mug: 'blanc', position: 'centre' };
  const appliquerATous = (champs) => ecrireVisuels(visuels.map((v) => ({ ...v, ...champs })));
  const aRefaire = visuels.filter((v) => fichiers[v.id]).map((v) => ({ v, k: visuels.indexOf(v), fichier: fichiers[v.id] }));

  const lienClient = async () => {
    try {
      const { chemin } = await api.post(`/bat/${bat.id}/lien`);
      const url = `${window.location.origin}${chemin}`;
      try { await navigator.clipboard.writeText(url); toast.success('Lien client copié : collez-le dans votre mail.'); }
      catch { window.prompt('Lien de validation à envoyer au client :', url); }
      await charger(); onChange?.();
    } catch (e) { toast.error(e.message); }
  };

  const creerAR = async () => {
    try {
      const ap = await api.get(`/bat/${bat.id}/ar/apercu?port=${port ? 1 : 0}`);
      const ok = await confirmer({
        title: 'Créer l’AR dans Pennylane ?',
        message: <>Devis brouillon pour <strong>{bat.plClientNom}</strong>{bat.plClientSiret ? ` (SIRET ${bat.plClientSiret})` : ''}, modèle MY SUBLI :
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>{ap.lignes.map((l, i) => <li key={i}>{l.libelle} : {l.quantite} × {fmtEuro(l.pu)}</li>)}</ul>
          <strong>Total HT {fmtEuro(ap.montantHt)}</strong></>,
        confirmLabel: 'Créer l’AR',
      });
      if (!ok) return;
      setBusy(true);
      maj((await api.post(`/bat/${bat.id}/ar`, { port })).bat);
      toast.success('AR créé dans Pennylane.');
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  const enProduction = async () => {
    const ok = await confirmer({ title: 'Envoyer en production maintenant ?', message: bat.validation === 'VALIDE' ? 'La commande est créée dans le suivi de production.' : 'Le client n’a pas encore validé le BAT : la commande est quand même créée dans le suivi de production, visible de l’atelier.', confirmLabel: 'Envoyer en production' });
    if (!ok) return;
    try { const r = await api.post(`/bat/${bat.id}/production`); toast.success(`Commande ${r.commande.reference} créée dans le suivi.`); await charger(); onChange?.(); }
    catch (e) { toast.error(e.message); }
  };

  const v = bat.validation && VALIDATIONS[bat.validation];
  return (
    <Modal title={`BAT-${bat.id} · ${f.client || ''}${f.nom ? ` · ${f.nom}` : ''}`} description={`${bat.quantite || 0} mugs${f.prixVente ? ` · ${f.prixVente} € / mug` : ''}${f.dateSortieTexte ? ` · sortie ${f.dateSortieTexte}` : ''}`}
           icon={<BadgeCheck />} size="lg" onClose={onClose}
           footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Fermer</button></>}>
      <div className="stack" style={{ gap: '.8rem' }}>
        {enProd
          ? <div className="alert alert-success" style={{ margin: 0 }}>En production : commande <a href={`/commandes/${bat.commandeId}`}>ouvrir dans le suivi</a>.</div>
          : <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditer(true)}><FileText />Modifier la commande (client, prix, dates, livraison…)</button>
            </div>}

        {/* 1. Visuels : import de tous les fichiers d'un coup, puis quantité et prix */}
        <section className="form-section">
          <h3 className="form-section-title"><Scissors />1. Visuels · {visuels.filter((v) => v.nom || v.pieces?.length).length} · {bat.quantite || 0} mugs</h3>
          <div className="stack" style={{ gap: '.6rem' }}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
              Mug :
              {Object.entries(MUGS).map(([m, l]) => (
                <button key={m} type="button" disabled={!!busy || enProd} className={`btn btn-sm ${reglages.mug === m ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => appliquerATous(m === 'bicolore' && !reglages.couleur ? { mug: m, couleur: COMBOS[0][1], couleurNom: COMBOS[0][0] } : { mug: m })}>{l}</button>
              ))}
              {reglages.mug === 'bicolore' && COMBOS.map(([n, c]) => (
                <button key={c} type="button" title={n} disabled={!!busy || enProd} onClick={() => appliquerATous({ couleur: c, couleurNom: n })}
                        style={{ width: 22, height: 22, borderRadius: '50%', background: c, border: reglages.couleur === c ? '3px solid #222' : '1px solid #ccc', cursor: 'pointer' }} />
              ))}
              <span style={{ width: 10 }} />Logo :
              {[['centre', 'centré'], ['gauche', 'gauche'], ['droite', 'droite']].map(([p, l]) => (
                <button key={p} type="button" disabled={!!busy || enProd} className={`btn btn-sm ${(reglages.position || 'centre') === p ? 'btn-primary' : 'btn-secondary'}`} onClick={() => appliquerATous({ position: p })}>{l}</button>
              ))}
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '.9rem' }}>
              <input type="checkbox" checked={!!bat.nominatif} disabled={!!busy || enProd} onChange={(e) => enregistrer({ nominatif: e.target.checked })} />
              <strong>Nominatif</strong> <span className="muted">: +0,65 € par mug (ligne « Personnalisation nominative » sur l’AR, ajouté au prix de la commande)</span>
            </label>
            {!enProd && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <label className={`btn btn-primary btn-sm${busy ? ' disabled' : ''}`} style={{ cursor: busy ? 'default' : 'pointer' }}>
                  {busy === 'import' ? <><LoaderCircle className="spin" />{etape || 'Préparation…'}</> : <><Upload />Importer les fichiers (plusieurs à la fois)</>}
                  <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg" hidden disabled={!!busy} onChange={(e) => { importer(e.target.files || []); e.target.value = ''; }} />
                </label>
                {aRefaire.length > 0 && <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => refaire(aRefaire)}>Refaire les maquettes ({aRefaire.length})</button>}
              </div>
            )}
            <p className="muted" style={{ fontSize: '.78rem', margin: 0 }}>Un visuel par fichier, nommé comme le fichier. Fichier de marquage seul (pas le gabarit), réduit si besoin à 200 × 97 mm. Plus de 10 fichiers : 3D et vidéo sur les 3 premiers. Gardez la fenêtre ouverte pendant la préparation.</p>
            {visuels.some((v) => v.nom || v.pieces?.length) && (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>#</th><th>Visuel</th><th className="num">Quantité</th><th className="num">Prix € / mug</th><th>Maquette</th><th aria-label="Actions" /></tr></thead>
                  <tbody>
                    {visuels.map((v, k) => (
                      <tr key={v.id}>
                        <td className="muted tnum">{k + 1}</td>
                        <td><input type="text" defaultValue={v.nom} disabled={enProd} style={{ width: '100%', minWidth: 140 }}
                                   onBlur={(e) => e.target.value !== (v.nom || '') && majVisuel(v.id, { nom: e.target.value })} /></td>
                        <td className="num"><input type="number" min="0" defaultValue={v.quantite || ''} disabled={enProd} style={{ width: 80 }} autoFocus={k === 0 && !v.quantite}
                                   onBlur={(e) => Number(e.target.value) !== Number(v.quantite) && majVisuel(v.id, { quantite: Number(e.target.value) || 0 })} /></td>
                        <td className="num"><input type="text" inputMode="decimal" defaultValue={v.prixVente ?? ''} placeholder={f.prixVente || '—'} disabled={enProd} style={{ width: 80 }}
                                   onBlur={(e) => String(e.target.value) !== String(v.prixVente ?? '') && majVisuel(v.id, { prixVente: e.target.value })} /></td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {(v.pieces || []).map((p) => { const [l, I] = PIECES[p.type] || [p.type, FileText]; return (
                            <a key={p.i} className="btn btn-ghost btn-sm" href={`/api/bat/${bat.id}/pieces/${p.i}`} target="_blank" rel="noreferrer" title={`${l} · ${p.nom}`}><I /></a>
                          ); })}
                          {!v.pieces?.length && <span className="muted">—</span>}
                        </td>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>
                          {!enProd && (
                            <>
                              <label className="btn btn-ghost btn-sm btn-icon" title="Remplacer le fichier" style={{ cursor: 'pointer' }}>
                                <Upload /><input type="file" accept=".pdf,.png,.jpg,.jpeg" hidden disabled={!!busy}
                                                 onChange={(e) => { const fi = e.target.files?.[0]; e.target.value = ''; if (fi) { setFichiers((x) => ({ ...x, [v.id]: fi })); refaire([{ v, k, fichier: fi }]); } }} />
                              </label>
                              <button type="button" className="btn btn-ghost btn-sm btn-icon" title="Retirer" disabled={!!busy} onClick={() => retirerVisuel(v)}><Trash2 /></button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* 2. AR Pennylane (facultatif) */}
        {pennylane && (
          <section className="form-section">
            <h3 className="form-section-title"><Send />2. AR Pennylane (facultatif)</h3>
            {bat.arId ? (
              <div><span className="badge badge-success">AR {bat.arNumero}</span> {bat.plClientNom} · {fmtEuro(bat.arMontantHt)} HT
                {bat.arUrl && <> · <a href={bat.arUrl} target="_blank" rel="noreferrer">PDF</a></>}</div>
            ) : (
              <div className="stack" style={{ gap: '.45rem' }}>
                <ClientPennylane bat={bat} onChoisi={(c) => enregistrer({ plClientId: c.id, plClientNom: c.nom, plClientSiret: c.siret })} />
                <label style={{ fontSize: '.85rem', display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={port} onChange={(e) => setPort(e.target.checked)} /> Frais de port (29 € le 1er carton de 36, +10 € par carton, 119 € max) — décoché : franco de port
                </label>
                <div><button type="button" className="btn btn-secondary btn-sm" disabled={busy || !bat.plClientId} onClick={creerAR}><Send />Créer l’AR</button></div>
                {(!bat.quantite || (!f.prixVente && visuels.some((v) => v.prixVente == null))) && <p className="muted" style={{ fontSize: '.78rem', margin: 0 }}>Renseignez les quantités et le prix de vente (commande ou visuel).</p>}
              </div>
            )}
          </section>
        )}

        {/* 3. Lien client et validation */}
        <section className="form-section">
          <h3 className="form-section-title"><Link2 />{pennylane ? '3' : '2'}. Validation du client</h3>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={!bat.pieces?.length} onClick={lienClient}><Link2 />Copier le lien client</button>
            {bat.lienJeton && <a className="btn btn-ghost btn-sm" href={`/bat/${bat.lienJeton}`} target="_blank" rel="noreferrer">Voir comme le client</a>}
            {v && <span className={`badge ${v[1]}`}>{v[0]}</span>}
            {bat.validationPar && <span className="muted" style={{ fontSize: '.82rem' }}>{bat.validationPar}, {fmtDateTime(bat.validationLe)}</span>}
          </div>
          {bat.validation === 'MODIFS' && bat.validationCommentaire && <div style={{ marginTop: 6 }}>« {bat.validationCommentaire} »</div>}
          <p className="muted" style={{ fontSize: '.78rem', margin: '6px 0 0' }}>À la validation, la commande est créée toute seule dans le suivi de production (fichier d’impression, BAT 3D, livraison, prix ESAT 0,20 €).</p>
          {!enProd && (
            <div style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={enProduction}><PlayCircle />Envoyer en production maintenant</button>
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
