// ─────────────────────────────────────────────────────────────
//  OBJETRAMA (ADMIN) : commandes reçues de l'outil MY SUBLI du Mac et leur
//  AR de commande Pennylane (devis POP FRANCE, modèle MY SUBLI).
//  En production, l'AR est créé automatiquement à la réception ; ici on
//  vérifie, on prévisualise et on relance si besoin.
// ─────────────────────────────────────────────────────────────
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, ExternalLink, Eye, LoaderCircle, Send, RefreshCw, Inbox, Box, Scissors, FileCheck, Link2, Film, ClipboardList, PackagePlus, Pencil, Upload, Archive, ArchiveRestore } from 'lucide-react';
import { api } from '../api.js';
import { fmtDateTime, fmtEuro, fmtNumber } from '../format.js';
import { PageHeader, EmptyState, SearchInput, Loading, usePageTitle } from '../ui/bits.jsx';
import { useConfirm, useToast } from '../ui/feedback.jsx';
import Modal from '../ui/Modal.jsx';
import { fabriquerMaquette } from '../objetrama/maquette.js';

const PIECES = {
  video: { label: 'Vidéo', icon: Film, titre: 'Vidéo 3D du mug qui tourne' },
  bat: { label: 'BAT', icon: FileCheck, titre: 'BAT OBJETRAMA' },
  bat3d: { label: '3D', icon: Box, titre: 'BAT 3D (rendu du mug)' },
  bc: { label: 'BC', icon: ClipboardList, titre: 'Bon de commande OBJETRAMA' },
  impression: { label: 'Impression', icon: Scissors, titre: 'Fichier d’impression dans le gabarit (traits de coupe)' },
};

function Pieces({ commande }) {
  const liste = commande.pieces || [];
  if (!liste.length) return <span className="muted">—</span>;
  return (
    <div style={{ display: 'flex', flexWrap: 'nowrap', gap: 4 }}>
      {liste.map((p) => {
        const t = PIECES[p.type] || { label: p.type, icon: FileText, titre: p.nom };
        const Icone = t.icon;
        return (
          <a key={p.i} className="btn btn-secondary btn-sm" href={`/api/objetrama/${commande.id}/pieces/${p.i}`} target="_blank" rel="noreferrer" title={`${t.titre} · ${p.nom}`}>
            <Icone />{t.label}
          </a>
        );
      })}
    </div>
  );
}

// Envoi direct d'un fichier vers le stockage puis inscription sur la commande.
async function envoyerPiece(id, type, nom, blob) {
  const lien = await api.post(`/objetrama/${id}/pieces/lien`, { type, nom });
  const r = await fetch(lien.url, { method: 'PUT', headers: lien.entetes, body: blob });
  if (!r.ok) throw new Error(`Envoi de ${nom} impossible (${r.status})`);
  await api.post(`/objetrama/${id}/pieces/confirmer`, { type, nom });
}

const positionDe = (c) => (/côté gauche/.test(c.position || '') ? 'gauche' : /côté droit/.test(c.position || '') ? 'droite' : 'centre');

function Modifier({ commande, onClose, onSaved }) {
  const toast = useToast();
  const [sortie, setSortie] = useState(commande.sortieSouhaitee || '');
  const [fichier, setFichier] = useState(null);
  const [position, setPosition] = useState(positionDe(commande));
  const [busy, setBusy] = useState(false);
  const [etape, setEtape] = useState('');
  const valide = commande.validation === 'VALIDE';
  const enregistrer = async () => {
    setBusy(true);
    try {
      if ((sortie || null) !== (commande.sortieSouhaitee || null)) await api.patch(`/objetrama/${commande.id}`, { sortieSouhaitee: sortie || null });
      if (fichier) {
        // 1. Maquette fabriquée ici, tout de suite (gabarit, BAT 3D, vidéo).
        const ligne = (commande.lignes || []).find((l) => /^\d{6}$/.test(String(l.article || ''))) || {};
        const art = ligne.article || '671375';
        const mt = /(\d+(?:[.,]\d+)?)\s*[xX]\s*\d/.exec(commande.bat?.taille || '');
        const m = await fabriquerMaquette({ fichier, mat: art === '100246', position, marquageW: mt ? Number(mt[1].replace(',', '.')) : null, onEtape: setEtape });
        const base = `${commande.numero}_${art}${ligne.qte ? `_x${ligne.qte}` : ''}`;
        setEtape('Envoi des fichiers…');
        await envoyerPiece(commande.id, 'impression', `OBJETRAMA_${base}.pdf`, m.impression);
        await envoyerPiece(commande.id, 'bat3d', `BAT3D_${base}.pdf`, m.bat3d);
        if (m.video) await envoyerPiece(commande.id, 'video', `VIDEO3D_${base}.mp4`, m.video);
        // 2. Le fichier source part aussi au Mac, pour mettre à jour le dossier d'impression.
        const lien = await api.post(`/objetrama/${commande.id}/remplacement/lien`, { nom: fichier.name });
        const r = await fetch(lien.url, { method: 'PUT', headers: lien.entetes, body: fichier });
        if (!r.ok) throw new Error(`Envoi du fichier source impossible (${r.status})`);
        await api.post(`/objetrama/${commande.id}/remplacement`, { pathname: lien.pathname, nom: fichier.name, position });
        toast.success(`Maquette refaite : vous pouvez envoyer le lien au client.${m.alertes.length ? ` (${m.alertes.join(' · ')})` : ''}`);
      } else if (position !== positionDe(commande)) {
        // Même fichier, autre position : le Mac (qui a le fichier de marquage) refait gabarit, BAT 3D et vidéo.
        await api.post(`/objetrama/${commande.id}/remplacement`, { position });
        toast.success('Position enregistrée : la maquette est refaite par le Mac à sa prochaine relève (10 min max).');
      } else toast.success('Enregistré.');
      onSaved();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); setEtape(''); }
  };
  return (
    <Modal title={`Modifier la commande ${commande.numero}`} description={commande.clientFinal} icon={<Pencil />} onClose={onClose} busy={busy}
           footer={<><button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Annuler</button>
             <button type="button" className="btn btn-primary" onClick={enregistrer} disabled={busy}>{busy ? <LoaderCircle className="spin" /> : null}{busy ? (etape || 'Enregistrement…') : 'Enregistrer'}</button></>}>
      <div className="field">
        <label htmlFor="obj-sortie">Date de sortie (délai express)</label>
        <input id="obj-sortie" type="date" value={sortie} onChange={(e) => setSortie(e.target.value)} />
        <p className="muted" style={{ fontSize: '.82rem' }}>Vide : 10 jours ouvrés après la validation du BAT.{commande.commandeId ? ' La commande de production est mise à jour aussi.' : ''}</p>
      </div>
      <div className="field" style={{ marginTop: 16 }}>
        <label htmlFor="obj-fichier">Remplacer le fichier de marquage</label>
        <input id="obj-fichier" type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={valide || busy} onChange={(e) => setFichier(e.target.files?.[0] || null)} />
        {!valide && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8, fontSize: '.85rem' }}>
            Logo :
            {[['centre', 'centré'], ['gauche', 'côté gauche'], ['droite', 'côté droit']].map(([v, l]) => (
              <button key={v} type="button" className={`btn btn-sm ${position === v ? 'btn-primary' : 'btn-secondary'}`} disabled={busy} onClick={() => setPosition(v)}>{l}</button>
            ))}
          </div>
        )}
        <p className="muted" style={{ fontSize: '.82rem' }}>{valide
          ? 'BAT déjà validé : modifiez directement la commande de production.'
          : 'Le fichier de marquage seul (comme le PROD d’OBJETRAMA), pas le gabarit. La maquette est refaite ici même, en 30 s environ (fichier d’impression 200 × 97 mm max, BAT 3D, vidéo) : gardez la page ouverte. Le lien client montre aussitôt la nouvelle version. Si le client avait demandé une modification, son BAT redevient « à valider ».'}</p>
        {commande.aRefaire && <p style={{ fontSize: '.82rem' }}>⟳ Dossier d’impression du Mac mis à jour à sa prochaine relève ({[commande.aRefaire.nom && `« ${commande.aRefaire.nom} »`, commande.aRefaire.position && `logo ${{ centre: 'centré', gauche: 'côté gauche', droite: 'côté droit' }[commande.aRefaire.position]}`].filter(Boolean).join(', ')}).</p>}
      </div>
    </Modal>
  );
}

const VALIDATIONS = {
  EN_ATTENTE: { label: 'Envoyé, en attente', cls: 'badge-warning' },
  VALIDE: { label: 'Validé', cls: 'badge-success' },
  MODIFS: { label: 'Modifs demandées', cls: 'badge-danger' },
};

const STATUTS = {
  RECU: { label: 'AR à créer', cls: 'badge-warning' },
  AR_CREE: { label: 'AR créé', cls: 'badge-success' },
  AR_EXISTANT: { label: 'AR déjà fait', cls: 'badge-info' },
  ERREUR: { label: 'Erreur', cls: 'badge-danger' },
};

function Apercu({ commande, onClose }) {
  const [ar, setAr] = useState(null);
  const [erreur, setErreur] = useState('');
  useEffect(() => {
    api.get(`/objetrama/${commande.id}/apercu`).then(setAr).catch((e) => setErreur(e.message));
  }, [commande.id]);
  return (
    <Modal title={`AR de la commande ${commande.numero}`} description={commande.clientFinal} icon={<FileText />} size="lg" onClose={onClose}
           footer={<button type="button" className="btn btn-secondary" onClick={onClose}>Fermer</button>}>
      {erreur && <p className="muted">{erreur}</p>}
      {!ar && !erreur && <Loading />}
      {ar && (
        <>
          <p className="muted">Texte libre : <strong>{commande.sujet || `Cde_${commande.refObj}_${commande.numero}.xls ${commande.clientFinal || ''}`}</strong> · validité jusqu’au {ar.corps.deadline}</p>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Ligne</th><th className="num">Qté</th><th className="num">PU HT</th><th className="num">Total HT</th></tr></thead>
              <tbody>
                {ar.corps.invoice_lines.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <div className="strong">{l.label || ({ 10581309: 'Mug', 11583763: 'Personnalisation nominative', 10582075: 'Frais de port 1 point FRANCE' }[l.product_id]) || l.product_id}</div>
                      {l.description && <div className="muted" style={{ whiteSpace: 'pre-line', fontSize: '.82rem' }}>{l.description}</div>}
                    </td>
                    <td className="num tnum">{fmtNumber(l.quantity)}</td>
                    <td className="num tnum">{fmtEuro(Number(l.raw_currency_unit_price))}</td>
                    <td className="num tnum">{fmtEuro(Number(l.raw_currency_unit_price) * l.quantity)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={3} className="num strong">Total HT</td><td className="num tnum strong">{fmtEuro(ar.montantHt)}</td></tr></tfoot>
            </table>
          </div>
          {ar.remarques?.length > 0 && <ul className="muted">{ar.remarques.map((r) => <li key={r}>{r}</li>)}</ul>}
        </>
      )}
    </Modal>
  );
}

export default function Objetrama() {
  usePageTitle('OBJETRAMA');
  const toast = useToast();
  const confirmer = useConfirm();
  const [data, setData] = useState(null);
  const [filtre, setFiltre] = useState('');
  const [apercu, setApercu] = useState(null);
  const [busy, setBusy] = useState(null);
  const [modif, setModif] = useState(null);

  const [archives, setArchives] = useState(false);
  const [choix, setChoix] = useState(new Set());
  const load = async (arch = archives) => { setData(await api.get(`/objetrama${arch ? '?archives=1' : ''}`)); setChoix(new Set()); };
  const basculerArchives = () => { const a = !archives; setArchives(a); load(a).catch((e) => toast.error(e.message)); };
  const cocher = (id) => setChoix((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const archiver = async (ids, archive = !archives) => {
    try {
      const r = await api.post('/objetrama/archiver', { ids, archive });
      toast.success(`${r.modifiees} commande${r.modifiees > 1 ? 's' : ''} ${archive ? 'archivée' : 'remise'}${r.modifiees > 1 ? 's' : ''}${archive ? '' : ' dans la liste'}.`);
      await load();
    } catch (e) { toast.error(e.message); }
  };
  useEffect(() => { load().catch((e) => toast.error(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const visibles = useMemo(() => (data?.commandes || []).filter((c) =>
    `${c.numero} ${c.refObj} ${c.clientFinal} ${c.arNumero}`.toLowerCase().includes(filtre.toLowerCase())), [data, filtre]);

  const creer = async (c) => {
    const ok = await confirmer({
      title: 'Créer l’AR dans Pennylane ?',
      message: <>Un devis POP FRANCE (modèle MY SUBLI) sera créé pour la commande <strong>{c.numero}</strong> · {c.clientFinal}. S’il existe déjà dans Pennylane, rien n’est créé.</>,
      confirmLabel: 'Créer l’AR',
    });
    if (!ok) return;
    setBusy(c.id);
    try {
      const { commande } = await api.post(`/objetrama/${c.id}/ar`);
      if (commande.statut === 'ERREUR') toast.error(commande.message || 'Erreur Pennylane');
      else toast.success(commande.statut === 'AR_EXISTANT' ? `AR déjà présent : ${commande.arNumero}` : `AR ${commande.arNumero} créé`);
      await load();
    } catch (e) { toast.error(e.message); }
    finally { setBusy(null); }
  };

  const lienClient = async (c) => {
    try {
      const { chemin } = await api.post(`/objetrama/${c.id}/lien`);
      const url = `${window.location.origin}${chemin}`;
      try { await navigator.clipboard.writeText(url); toast.success('Lien client copié : collez-le dans votre mail à OBJETRAMA.'); }
      catch { window.prompt('Lien de validation à envoyer au client :', url); }
      if (!c.lienJeton) await load();
    } catch (e) { toast.error(e.message); }
  };

  const creerCommande = async (c) => {
    const ok = await confirmer({
      title: 'Créer la commande de production ?',
      message: <>Commande <strong>{c.numero}</strong> · {c.clientFinal} : client OBJETRAMA, {c.quantite} mugs, prix ESAT 0,20 €, prix client repris de l’AR, fichier d’impression et livraison remplis.
        {c.validation !== 'VALIDE' && <><br /><br />⚠ Le BAT n’est pas encore validé par le client.</>}
        <br />Si une commande existe déjà pour ce n° OBJ, elle est simplement rattachée.</>,
      confirmLabel: 'Créer la commande',
    });
    if (!ok) return;
    setBusy(c.id);
    try {
      const r = await api.post(`/objetrama/${c.id}/commande`);
      toast.success(r.existante ? `Commande ${r.commande.reference} déjà saisie : rattachée.` : `Commande ${r.commande.reference} créée.`);
      await load();
    } catch (e) { toast.error(e.message); } finally { setBusy(null); }
  };

  if (!data) return <><PageHeader title="OBJETRAMA" /><Loading /></>;

  return (
    <>
      <PageHeader
        title="OBJETRAMA"
        subtitle={data.arAuto
          ? 'Commandes POP FRANCE reçues du Mac. L’AR Pennylane (modèle MY SUBLI) est créé automatiquement à la réception.'
          : 'Commandes POP FRANCE reçues du Mac. Création automatique des AR désactivée ici (version de test ou Pennylane non configuré) : créez-les à la main.'}
        actions={<button className="btn btn-secondary" onClick={() => load().catch((e) => toast.error(e.message))}><RefreshCw />Actualiser</button>}
      />
      <div className="card">
        <div className="toolbar">
          <SearchInput value={filtre} onChange={setFiltre} placeholder="N°, réf. OBJ, client, AR…" />
          <button type="button" className={`btn btn-sm btn-secondary${archives ? ' is-on' : ''}`} aria-pressed={archives} onClick={basculerArchives}
                  title="Commandes retirées de la liste (expédiées ou archivées à la main)"><Archive />Archivées{data.nbArchives ? ` · ${data.nbArchives}` : ''}</button>
          {choix.size > 0 && (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => archiver([...choix])}>
              {archives ? <><ArchiveRestore />Remettre dans la liste ({choix.size})</> : <><Archive />Archiver la sélection ({choix.size})</>}
            </button>
          )}
          <span className="spacer" />
          <span className="toolbar-info"><span><strong>{visibles.length}</strong> commande{visibles.length > 1 ? 's' : ''}{archives ? ' archivée' + (visibles.length > 1 ? 's' : '') : ''}</span></span>
        </div>
        {visibles.length === 0 ? (
          <EmptyState icon={<Inbox />} title="Aucune commande reçue" text="Les commandes OBJETRAMA apparaissent ici dès que l’outil du Mac les a préparées." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th style={{ width: 28 }}><input type="checkbox" aria-label="Tout sélectionner" checked={visibles.length > 0 && visibles.every((c) => choix.has(c.id))}
                                                      onChange={(e) => setChoix(e.target.checked ? new Set(visibles.map((c) => c.id)) : new Set())} /></th><th>Commande</th><th>Client final</th><th>Fichiers</th><th className="num">Mugs</th><th>AR Pennylane</th><th className="num">Montant HT</th><th>Validation client</th><th>Reçue</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {visibles.map((c) => {
                  const s = STATUTS[c.statut] || { label: c.statut, cls: '' };
                  return (
                    <tr key={c.id}>
                      <td><input type="checkbox" aria-label={`Sélectionner ${c.numero}`} checked={choix.has(c.id)} onChange={() => cocher(c.id)} /></td>
                      <td><div className="strong mono">{c.numero}</div><div className="muted mono">{c.refObj}</div>{c.commande && <div className="muted" style={{ fontSize: '.75rem' }}>{c.commande.reference} · {c.commande.statut}</div>}</td>
                      <td>
                        <div className="strong">{c.clientFinal}</div>
                        {(c.alertes?.length > 0 || c.message) && <div className="muted" style={{ fontSize: '.8rem' }}>{[...(c.alertes || []), c.message].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td><Pieces commande={c} />{c.aRefaire && <div className="muted" style={{ fontSize: '.78rem', marginTop: 4 }}>⟳ dossier du Mac à mettre à jour</div>}{c.sortieSouhaitee && <div style={{ fontSize: '.78rem', marginTop: 4 }}>⚡ sortie le {c.sortieSouhaitee.split('-').reverse().join('/')}</div>}</td>
                      <td className="num tnum">{fmtNumber(c.quantite)}</td>
                      <td>
                        <span className={`badge ${s.cls}`}>{s.label}</span>{' '}
                        {c.arNumero && (c.arUrl
                          ? <a href={c.arUrl} target="_blank" rel="noreferrer" className="mono">{c.arNumero} <ExternalLink size={12} /></a>
                          : <span className="mono">{c.arNumero}</span>)}
                      </td>
                      <td className="num tnum">{c.arMontantHt != null ? fmtEuro(c.arMontantHt) : '—'}</td>
                      <td>
                        {c.validation ? <span className={`badge ${VALIDATIONS[c.validation]?.cls || ''}`}>{VALIDATIONS[c.validation]?.label || c.validation}</span> : <span className="muted">—</span>}
                        {c.validationPar && <div className="muted" style={{ fontSize: '.8rem' }}>{c.validationPar} · {fmtDateTime(c.validationLe)}</div>}
                        {c.validation === 'MODIFS' && c.validationCommentaire && <div style={{ fontSize: '.8rem', maxWidth: 260 }}>« {c.validationCommentaire} »</div>}
                      </td>
                      <td className="muted">{fmtDateTime(c.createdAt)}</td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn btn-ghost btn-sm" onClick={() => setApercu(c)} title="Aperçu de l’AR"><Eye />Aperçu</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setModif(c)} title="Date express, remplacement du fichier"><Pencil />Modifier</button>
                        {c.commandeId
                          ? <Link className="btn btn-ghost btn-sm" to={`/commandes/${c.commandeId}`} title="Ouvrir la commande de production"><ClipboardList />Commande</Link>
                          : <button className="btn btn-ghost btn-sm" disabled={busy === c.id} onClick={() => creerCommande(c)} title="Créer la commande dans le suivi de production"><PackagePlus />Créer la commande</button>}
                        <button className="btn btn-ghost btn-sm" onClick={() => lienClient(c)} title="Copier le lien de validation BAT + AR à envoyer au client"><Link2 />Lien client</button>
                        {c.lienJeton && <a className="btn btn-ghost btn-sm" href={`/validation/${c.lienJeton}`} target="_blank" rel="noreferrer" title="Voir la page comme le client"><ExternalLink /></a>}
                        {(c.statut === 'RECU' || c.statut === 'ERREUR') && (
                          <button className="btn btn-primary btn-sm" disabled={busy === c.id || !data.pennylane} onClick={() => creer(c)}>
                            {busy === c.id ? <LoaderCircle className="spin" /> : <Send />}Créer l’AR
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {apercu && <Apercu commande={apercu} onClose={() => setApercu(null)} />}
      {modif && <Modifier commande={modif} onClose={() => setModif(null)} onSaved={() => { setModif(null); load().catch(() => {}); }} />}
    </>
  );
}
