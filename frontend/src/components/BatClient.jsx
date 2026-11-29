// ─────────────────────────────────────────────────────────────
//  Fenêtre d'un BAT client MY SUBLI (onglet « BAT clients ») :
//  commande en brouillon (mêmes champs que le formulaire de commande + livraison),
//  maquette fabriquée ici (gabarit 200 × 97 mm, BAT 3D, vidéo), lien client,
//  AR Pennylane facultatif. Rien n'entre dans le suivi de production avant la
//  validation du client (ou l'ordre « Envoyer en production »).
// ─────────────────────────────────────────────────────────────
import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Box, Film, Link2, LoaderCircle, Scissors, Search, Send, Upload, FileText, PlayCircle, Hash } from 'lucide-react';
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
  const [ouvert, setOuvert] = useState(false);
  const minuterie = useRef(null);
  useEffect(() => {
    if (!ouvert) return undefined;
    clearTimeout(minuterie.current);
    minuterie.current = setTimeout(() => {
      api.get(`/bat/pennylane/clients?q=${encodeURIComponent(q)}`).then((r) => setListe(r.clients)).catch(() => setListe([]));
    }, 250);
    return () => clearTimeout(minuterie.current);
  }, [q, ouvert]);
  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Search size={14} />
        <input type="text" value={ouvert ? q : (bat?.plClientNom || '')} placeholder="Client Pennylane (nom, SIRET, ville)…"
               onFocus={() => { setOuvert(true); setQ(''); }} onBlur={() => setTimeout(() => setOuvert(false), 200)} onChange={(e) => setQ(e.target.value)} style={{ width: '100%' }} />
      </div>
      {bat?.plClientSiret && !ouvert && <div className="muted" style={{ fontSize: '.78rem' }}>SIRET {bat.plClientSiret}</div>}
      {ouvert && (
        <div className="card" style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, maxHeight: 260, overflow: 'auto', marginTop: 4, padding: 4 }}>
          {liste === null ? <div className="muted" style={{ padding: 8 }}>Chargement…</div>
            : liste.length === 0 ? <div className="muted" style={{ padding: 8 }}>Aucun client trouvé</div>
              : liste.map((c) => (
                <button key={c.id} type="button" className="btn btn-ghost btn-sm" style={{ display: 'block', width: '100%', textAlign: 'left', height: 'auto', padding: '6px 8px' }}
                        onMouseDown={() => onChoisi(c)}>
                  <div className="strong">{c.nom}</div>
                  <div className="muted" style={{ fontSize: '.75rem' }}>{[c.siret && `SIRET ${c.siret}`, c.cp, c.ville].filter(Boolean).join(' · ')}</div>
                </button>
              ))}
        </div>
      )}
    </div>
  );
}

// Formulaire de la commande en brouillon (création ou modification).
export function FormulaireBat({ bat = null, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(() => ({ ...formVide(), ...(bat?.brouillon?.form || {}) }));
  const [quantite, setQuantite] = useState(bat?.quantite || '');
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
      const corps = { form, quantite: Number(quantite) || 0, livraison: livraisonRemplie(livraison) ? payloadLivraison(livraison) : null };
      const r = bat ? await api.put(`/bat/${bat.id}`, corps) : await api.post('/bat', corps);
      toast.success(bat ? 'BAT enregistré.' : 'BAT créé : fabriquez maintenant la maquette.');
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
      <section className="form-section">
        <h3 className="form-section-title"><Hash />Quantité</h3>
        <label className="field" style={{ maxWidth: 220 }}>
          <span className="field-label">Nombre de mugs <span className="req">*</span></span>
          <input type="number" min="1" value={quantite} onChange={(e) => setQuantite(e.target.value)} required />
        </label>
      </section>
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
  const [fichier, setFichier] = useState(null);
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
  const mug = bat.mug || 'blanc', position = bat.position || 'centre';
  const enregistrer = async (data) => { try { maj((await api.put(`/bat/${bat.id}`, data)).bat); } catch (e) { toast.error(e.message); } };

  const envoyer = async (type, nom, blob) => {
    const lien = await api.post(`/bat/${bat.id}/pieces/lien`, { type, nom });
    const r = await fetch(lien.url, { method: 'PUT', headers: lien.entetes, body: blob });
    if (!r.ok) throw new Error(`Envoi de ${nom} impossible (${r.status})`);
    maj((await api.post(`/bat/${bat.id}/pieces/confirmer`, { type, nom })).bat);
  };

  const fabriquer = async () => {
    if (!fichier) return;
    setBusy(true);
    try {
      const { fabriquerMaquette } = await import('../objetrama/maquette.js');
      const couleurs = mug === 'bicolore' && bat.couleur ? { interieur: bat.couleur, anse: bat.couleur } : {};
      const m = await fabriquerMaquette({ fichier, mat: mug === 'mat', couleurs, position, onEtape: setEtape });
      const base = `BAT${bat.id}_${String(f.client || '').replace(/[^A-Za-z0-9]+/g, '-').slice(0, 30)}_${mug}${bat.quantite ? `_x${bat.quantite}` : ''}`;
      setEtape('Envoi des fichiers…');
      await envoyer('impression', `IMPRESSION_${base}.pdf`, m.impression);
      await envoyer('bat3d', `BAT3D_${base}.pdf`, m.bat3d);
      if (m.video) await envoyer('video', `VIDEO3D_${base}.mp4`, m.video);
      setFichier(null);
      toast.success(`Maquette prête : vous pouvez envoyer le lien au client.${m.alertes.length ? ` (${m.alertes.join(' · ')})` : ''}`);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); setEtape(''); }
  };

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

        {/* 1. Maquette */}
        <section className="form-section">
          <h3 className="form-section-title"><Scissors />1. Maquette</h3>
          <div className="stack" style={{ gap: '.5rem' }}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
              Mug :
              {Object.entries(MUGS).map(([k, l]) => (
                <button key={k} type="button" disabled={busy || enProd} className={`btn btn-sm ${mug === k ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => enregistrer(k === 'bicolore' && !bat.couleur ? { mug: k, couleur: COMBOS[0][1], couleurNom: COMBOS[0][0] } : { mug: k })}>{l}</button>
              ))}
            </div>
            {mug === 'bicolore' && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {COMBOS.map(([n, c]) => (
                  <button key={c} type="button" title={n} disabled={busy || enProd} onClick={() => enregistrer({ couleur: c, couleurNom: n })}
                          style={{ width: 24, height: 24, borderRadius: '50%', background: c, border: bat.couleur === c ? '3px solid #222' : '1px solid #ccc', cursor: 'pointer' }} />
                ))}
                <span className="muted" style={{ fontSize: '.82rem' }}>intérieur + anse {bat.couleurNom?.toLowerCase()}</span>
              </div>
            )}
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
              Logo :
              {[['centre', 'centré'], ['gauche', 'côté gauche'], ['droite', 'côté droit']].map(([k, l]) => (
                <button key={k} type="button" disabled={busy || enProd} className={`btn btn-sm ${position === k ? 'btn-primary' : 'btn-secondary'}`} onClick={() => enregistrer({ position: k })}>{l}</button>
              ))}
            </div>
            {!enProd && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={busy} onChange={(e) => setFichier(e.target.files?.[0] || null)} />
                <button type="button" className="btn btn-primary btn-sm" disabled={!fichier || busy} onClick={fabriquer}>
                  {busy && etape ? <><LoaderCircle className="spin" />{etape}</> : <><Upload />{bat.pieces?.length ? 'Refaire la maquette' : 'Fabriquer la maquette'}</>}
                </button>
              </div>
            )}
            <p className="muted" style={{ fontSize: '.78rem', margin: 0 }}>Fichier de marquage seul (pas le gabarit) : réduit si besoin pour tenir dans 200 × 97 mm. Gardez la fenêtre ouverte ~30 s.</p>
            {bat.pieces?.length > 0 && (
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {bat.pieces.map((p) => { const [l, I] = PIECES[p.type] || [p.type, FileText]; return (
                  <a key={p.i} className="btn btn-secondary btn-sm" href={`/api/bat/${bat.id}/pieces/${p.i}`} target="_blank" rel="noreferrer" title={p.nom}><I />{l}</a>
                ); })}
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
                  <input type="checkbox" checked={port} onChange={(e) => setPort(e.target.checked)} /> Ajouter le port (grille 36 mugs, franco dès 1008)
                </label>
                <div><button type="button" className="btn btn-secondary btn-sm" disabled={busy || !bat.plClientId} onClick={creerAR}><Send />Créer l’AR</button></div>
                {(!f.prixVente || !bat.quantite) && <p className="muted" style={{ fontSize: '.78rem', margin: 0 }}>Renseignez la quantité et le prix de vente (« Modifier la commande »).</p>}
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
