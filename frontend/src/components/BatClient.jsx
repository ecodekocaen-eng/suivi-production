// ─────────────────────────────────────────────────────────────
//  BAT client MY SUBLI dans une commande (ADMIN) :
//  1. mug (blanc, mat, bicolore) + position du logo + fichier de marquage
//     → maquette fabriquée ici même (gabarit 200 × 97 mm, BAT 3D, vidéo) ;
//  2. lien de validation à envoyer au client ;
//  3. AR Pennylane facultatif, sur le client choisi dans un menu (SIRET).
// ─────────────────────────────────────────────────────────────
import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Box, Film, Link2, LoaderCircle, Scissors, Search, Send, Upload, FileText, PauseCircle, PlayCircle } from 'lucide-react';
import { api } from '../api.js';
import { fmtDateTime, fmtEuro } from '../format.js';
import { useConfirm, useToast } from '../ui/feedback.jsx';

export const COMBOS = [['Orange', '#e2561c'], ['Vert', '#4a8a45'], ['Bleu marine', '#13245e'], ['Jaune', '#f0b800'], ['Noir', '#2a2a2d'], ['Rouge', '#c4161c']];
const PIECES = { video: ['Vidéo', Film], bat3d: ['BAT 3D', Box], impression: ['Impression', Scissors] };
const VALIDATIONS = { EN_ATTENTE: ['En attente du client', 'badge-warning'], VALIDE: ['Validé', 'badge-success'], MODIFS: ['Modifs demandées', 'badge-danger'] };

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
      <div className="input-icon" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Search size={14} />
        <input type="text" value={ouvert ? q : (bat?.plClientNom || '')} placeholder="Rechercher le client Pennylane (nom, SIRET, ville)…"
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

export default function BatClient({ commande, onChange }) {
  const toast = useToast();
  const confirmer = useConfirm();
  const [bat, setBat] = useState(null);
  const [pennylane, setPennylane] = useState(false);
  const [fichier, setFichier] = useState(null);
  const [busy, setBusy] = useState(false);
  const [etape, setEtape] = useState('');
  const [port, setPort] = useState(true);
  const charger = () => api.get(`/bat/${commande.id}`).then((r) => { setBat(r.bat); setPennylane(r.pennylane); });
  useEffect(() => { charger().catch(() => {}); }, [commande.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const mug = bat?.mug || 'blanc', position = bat?.position || 'centre';
  const enregistrer = async (data) => { const r = await api.put(`/bat/${commande.id}`, data); setBat(r.bat); };

  const envoyer = async (type, nom, blob) => {
    const lien = await api.post(`/bat/${commande.id}/pieces/lien`, { type, nom });
    const r = await fetch(lien.url, { method: 'PUT', headers: lien.entetes, body: blob });
    if (!r.ok) throw new Error(`Envoi de ${nom} impossible (${r.status})`);
    const c = await api.post(`/bat/${commande.id}/pieces/confirmer`, { type, nom });
    setBat(c.bat);
  };

  const fabriquer = async () => {
    if (!fichier) return;
    setBusy(true);
    try {
      const { fabriquerMaquette } = await import('../objetrama/maquette.js');
      const couleurs = mug === 'bicolore' && bat?.couleur ? { interieur: bat.couleur, anse: bat.couleur } : {};
      const m = await fabriquerMaquette({ fichier, mat: mug === 'mat', couleurs, position, onEtape: setEtape });
      const base = `${(commande.reference || commande.id).toString().replace(/[^A-Za-z0-9-]/g, '')}_${mug}${commande.quantite ? `_x${commande.quantite}` : ''}`;
      setEtape('Envoi des fichiers…');
      await envoyer('impression', `IMPRESSION_${base}.pdf`, m.impression);
      await envoyer('bat3d', `BAT3D_${base}.pdf`, m.bat3d);
      if (m.video) await envoyer('video', `VIDEO3D_${base}.mp4`, m.video);
      setFichier(null);
      // Tant que le client n'a pas validé, la commande reste hors production.
      if (!commande.batEnAttente && bat?.validation !== 'VALIDE') await api.post(`/bat/${commande.id}/production`, { horsProduction: true });
      toast.success(`Maquette prête : fichier d’impression rangé dans la commande.${m.alertes.length ? ` (${m.alertes.join(' · ')})` : ''}`);
      onChange?.();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); setEtape(''); }
  };

  const lienClient = async () => {
    try {
      const { chemin } = await api.post(`/bat/${commande.id}/lien`);
      const url = `${window.location.origin}${chemin}`;
      try { await navigator.clipboard.writeText(url); toast.success('Lien client copié : collez-le dans votre mail.'); }
      catch { window.prompt('Lien de validation à envoyer au client :', url); }
      await charger();
    } catch (e) { toast.error(e.message); }
  };

  const creerAR = async () => {
    try {
      const ap = await api.get(`/bat/${commande.id}/ar/apercu?port=${port ? 1 : 0}`);
      const ok = await confirmer({
        title: 'Créer l’AR dans Pennylane ?',
        message: <>Devis brouillon pour <strong>{bat.plClientNom}</strong>{bat.plClientSiret ? ` (SIRET ${bat.plClientSiret})` : ''}, modèle MY SUBLI :
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>{ap.lignes.map((l, i) => <li key={i}>{l.libelle} : {l.quantite} × {fmtEuro(l.pu)}</li>)}</ul>
          <strong>Total HT {fmtEuro(ap.montantHt)}</strong></>,
        confirmLabel: 'Créer l’AR',
      });
      if (!ok) return;
      setBusy(true);
      const r = await api.post(`/bat/${commande.id}/ar`, { port });
      setBat(r.bat); toast.success(`AR ${r.bat.arNumero} créé dans Pennylane.`);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  const production = async (horsProduction) => {
    if (!horsProduction) {
      const ok = await confirmer({ title: 'Envoyer en production sans validation ?', message: 'La commande devient visible de l’atelier et peut être imprimée, même si le client n’a pas encore validé le BAT.', confirmLabel: 'Envoyer en production' });
      if (!ok) return;
    }
    try { await api.post(`/bat/${commande.id}/production`, { horsProduction }); onChange?.(); toast.success(horsProduction ? 'Commande mise hors production.' : 'Commande envoyée en production.'); }
    catch (e) { toast.error(e.message); }
  };

  const v = bat?.validation && VALIDATIONS[bat.validation];
  return (
    <div className="card">
      <div className="card-header is-fin">
        <h2 className="card-title"><BadgeCheck />BAT client <span className="admin-tag">MY SUBLI</span></h2>
      </div>
      <div className="card-body is-fin stack" style={{ gap: '.7rem' }}>
        {/* Production : bloquée tant que le BAT n'est pas validé */}
        {commande.batEnAttente ? (
          <div className="alert alert-warning" style={{ margin: 0, fontSize: '.82rem', display: 'block' }}>
            <strong>Hors production</strong> : invisible de l’atelier jusqu’à la validation du BAT par le client (elle passe alors en production toute seule).
            <div style={{ marginTop: 6 }}><button type="button" className="btn btn-secondary btn-sm" onClick={() => production(false)}><PlayCircle />Envoyer en production maintenant</button></div>
          </div>
        ) : bat?.validation !== 'VALIDE' && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => production(true)} title="La commande disparaît du tableau de l’atelier et de l’impression jusqu’à la validation du BAT"><PauseCircle />Mettre hors production en attendant le BAT</button>
        )}

        {/* 1. Le mug et le fichier */}
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {[['blanc', 'Blanc'], ['mat', 'Blanc mat'], ['bicolore', 'Bicolore']].map(([k, l]) => (
            <button key={k} type="button" disabled={busy} className={`btn btn-sm ${mug === k ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => enregistrer(k === 'bicolore' && !bat?.couleur ? { mug: k, couleur: COMBOS[0][1], couleurNom: COMBOS[0][0] } : { mug: k })}>{l}</button>
          ))}
        </div>
        {mug === 'bicolore' && (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {COMBOS.map(([n, c]) => (
              <button key={c} type="button" title={n} disabled={busy} onClick={() => enregistrer({ couleur: c, couleurNom: n })}
                      style={{ width: 24, height: 24, borderRadius: '50%', background: c, border: bat?.couleur === c ? '3px solid var(--text, #222)' : '1px solid #ccc', cursor: 'pointer' }} />
            ))}
            <span className="muted" style={{ fontSize: '.8rem', alignSelf: 'center' }}>intérieur + anse {bat?.couleurNom?.toLowerCase()}</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: '.85rem', flexWrap: 'wrap' }}>
          Logo :
          {[['centre', 'centré'], ['gauche', 'côté gauche'], ['droite', 'côté droit']].map(([k, l]) => (
            <button key={k} type="button" disabled={busy} className={`btn btn-sm ${position === k ? 'btn-primary' : 'btn-secondary'}`} onClick={() => enregistrer({ position: k })}>{l}</button>
          ))}
        </div>
        <input type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={busy} onChange={(e) => setFichier(e.target.files?.[0] || null)} />
        <button type="button" className="btn btn-primary btn-sm" disabled={!fichier || busy} onClick={fabriquer}>
          {busy && etape ? <><LoaderCircle className="spin" />{etape}</> : <><Upload />{bat?.pieces?.length ? 'Refaire la maquette' : 'Fabriquer la maquette'}</>}
        </button>
        <p className="muted" style={{ fontSize: '.76rem', margin: 0 }}>Fichier de marquage seul (pas le gabarit) : réduit si besoin pour tenir dans 200 × 97 mm. Gardez la page ouverte ~30 s.</p>

        {/* Pièces */}
        {bat?.pieces?.length > 0 && (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {bat.pieces.map((p) => { const [l, I] = PIECES[p.type] || [p.type, FileText]; return (
              <a key={p.i} className="btn btn-secondary btn-sm" href={`/api/bat/${commande.id}/pieces/${p.i}`} target="_blank" rel="noreferrer" title={p.nom}><I />{l}</a>
            ); })}
          </div>
        )}

        {/* 2. Lien client et validation */}
        {bat?.pieces?.length > 0 && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={lienClient}><Link2 />Lien client</button>
            {bat.lienJeton && <a className="btn btn-ghost btn-sm" href={`/bat/${bat.lienJeton}`} target="_blank" rel="noreferrer">Voir comme le client</a>}
          </div>
        )}
        {v && (
          <div style={{ fontSize: '.82rem' }}>
            <span className={`badge ${v[1]}`}>{v[0]}</span>
            {bat.validationPar && <span className="muted"> · {bat.validationPar}, {fmtDateTime(bat.validationLe)}</span>}
            {bat.validation === 'MODIFS' && bat.validationCommentaire && <div>« {bat.validationCommentaire} »</div>}
          </div>
        )}

        {/* 3. AR Pennylane (facultatif) */}
        {pennylane && (
          <div className="stack" style={{ gap: '.4rem', borderTop: '1px solid var(--border, #eee)', paddingTop: '.6rem' }}>
            <div className="strong" style={{ fontSize: '.85rem' }}>AR Pennylane (facultatif)</div>
            {bat?.arId ? (
              <div style={{ fontSize: '.85rem' }}>
                <span className="badge badge-success">AR {bat.arNumero}</span> {bat.plClientNom} · {fmtEuro(bat.arMontantHt)} HT
                {bat.arUrl && <> · <a href={bat.arUrl} target="_blank" rel="noreferrer">PDF</a></>}
              </div>
            ) : (
              <>
                <ClientPennylane bat={bat} onChoisi={(c) => enregistrer({ plClientId: c.id, plClientNom: c.nom, plClientSiret: c.siret })} />
                <label style={{ fontSize: '.82rem', display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={port} onChange={(e) => setPort(e.target.checked)} /> Ajouter le port (grille 36 mugs, franco dès 1008)
                </label>
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !bat?.plClientId} onClick={creerAR}><Send />Créer l’AR</button>
                {(commande.prixVente == null || !commande.quantite) && <p className="muted" style={{ fontSize: '.76rem', margin: 0 }}>Renseignez la quantité et le prix de vente de la commande.</p>}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
