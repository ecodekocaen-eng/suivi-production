// ─────────────────────────────────────────────────────────────
//  Page publique de validation (lien envoyé au client OBJETRAMA, sans compte) :
//  BAT 3D + fichier d'impression, AR de commande, puis validation ou demande
//  de modification. Aux couleurs MY SUBLI, indépendante de l'application.
// ─────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import logoMySubli from '../assets/mysubli-logo.png';
import faviconMySubli from '../assets/mysubli-favicon.png';

const FAVICON_VIDE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const eur = (n) => (Number(n) || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const date = (s) => (s ? new Date(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const heure = (s) => (s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : '');
const ONGLETS = { video: 'Vidéo 3D', bat3d: 'Rendu 3D (6 vues)', impression: 'Fichier d’impression' };

async function appel(base, chemin, corps) {
  const r = await fetch(`${base}/${chemin}`, corps ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) } : {});
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
  return d;
}

const CSS = `
.vb{--encre:#1d1d1f;--doux:#6e6e73;--ligne:#e5e5ea;--fond:#f5f5f7;--accent:#0b6e4f;--alerte:#b25000;
  min-height:100vh;background:var(--fond);color:var(--encre);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:0 16px 64px}
.vb *{box-sizing:border-box}
.vb-wrap{max-width:1040px;margin:0 auto}
.vb-top{display:flex;justify-content:space-between;align-items:center;padding:22px 0}
.vb-marque{display:flex;align-items:center;gap:12px}
.vb-marque img{height:34px;width:auto;display:block}
.vb-marque span{color:var(--doux);font-size:13px}
.vb-ref{color:var(--doux);font-size:13px;text-align:right}
.vb h1{font-size:30px;line-height:1.15;margin:18px 0 6px;letter-spacing:-.01em}
.vb-sous{color:var(--doux);margin:0 0 24px}
.vb-carte{background:#fff;border-radius:18px;padding:24px;margin-bottom:18px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.vb-etape{display:flex;align-items:center;gap:10px;margin:0 0 16px;font-size:18px}
.vb-etape b{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--encre);color:#fff;font-size:13px}
.vb-onglets{display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap}
.vb-onglet{border:1px solid var(--ligne);background:#fff;border-radius:999px;padding:7px 14px;font:inherit;font-size:14px;cursor:pointer}
.vb-onglet[aria-selected=true]{background:var(--encre);border-color:var(--encre);color:#fff}
.vb-vue{width:100%;height:min(72vh,680px);border:1px solid var(--ligne);border-radius:12px;background:#fafafa}
.vb-liens{display:flex;gap:14px;margin-top:10px;font-size:14px}
.vb a{color:var(--encre)}
.vb-infos{display:flex;gap:26px;flex-wrap:wrap;margin-top:14px;font-size:14px;color:var(--doux)}
.vb-infos strong{color:var(--encre);display:block;font-size:15px}
.vb table{width:100%;border-collapse:collapse;font-size:14px}
.vb th{text-align:left;color:var(--doux);font-weight:500;border-bottom:1px solid var(--ligne);padding:8px 6px}
.vb td{border-bottom:1px solid var(--ligne);padding:10px 6px;vertical-align:top}
.vb .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.vb-desc{color:var(--doux);font-size:13px;white-space:pre-line;margin-top:2px}
.vb-totaux{margin-left:auto;max-width:300px;margin-top:12px;font-size:14px}
.vb-totaux div{display:flex;justify-content:space-between;padding:3px 0}
.vb-totaux .ttc{font-weight:700;font-size:16px;border-top:1px solid var(--ligne);margin-top:4px;padding-top:8px}
.vb label{display:block;font-size:14px;margin:0 0 6px;color:var(--doux)}
.vb input[type=text],.vb textarea{width:100%;border:1px solid var(--ligne);border-radius:10px;padding:11px 12px;font:inherit;background:#fff}
.vb textarea{min-height:110px;resize:vertical}
.vb-case{display:flex;gap:10px;align-items:flex-start;margin:16px 0;color:var(--encre)!important;font-size:14px!important;cursor:pointer}
.vb-case input{margin-top:3px;width:17px;height:17px;flex:none}
.vb-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}
.vb-btn{border:0;border-radius:999px;padding:12px 22px;font:inherit;font-weight:600;cursor:pointer}
.vb-btn.ok{background:var(--accent);color:#fff}
.vb-btn.sec{background:#fff;border:1px solid var(--ligne);color:var(--encre)}
.vb-btn:disabled{opacity:.5;cursor:default}
.vb-erreur{color:#c0392b;font-size:14px;margin-top:10px}
.vb-bandeau{border-radius:14px;padding:16px 18px;margin-bottom:18px;font-size:15px}
.vb-bandeau.ok{background:#e7f5ee;color:#0b5a40}
.vb-bandeau.modif{background:#fff3e6;color:#8a4000}
.vb-telecharger{display:flex;gap:6px 14px;flex-wrap:wrap;margin-top:12px;font-size:14px;align-items:center}
.vb-telecharger span{color:var(--doux)}
.vb-partage{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:14px;padding:12px 14px;border:1px dashed var(--ligne);border-radius:12px;font-size:14px}
.vb-partage span{color:var(--doux);font-size:13px}
.vb-lien-neutre{font-size:12px;color:var(--doux);word-break:break-all;margin:6px 0 0}
.vb-pied{text-align:center;color:var(--doux);font-size:12px;margin-top:28px}
@media(max-width:640px){.vb h1{font-size:24px}.vb-carte{padding:18px}.vb-vue{height:60vh}}
`;

// apiBase : /api/public/validation (OBJETRAMA) ou /api/public/bat (autres clients, commandes saisies à la main).
export default function ValidationObjetrama({ apiBase = '/api/public/validation' }) {
  const { jeton } = useParams();
  const [d, setD] = useState(null);
  const [erreur, setErreur] = useState('');
  const [onglet, setOnglet] = useState(null);
  const [visuel, setVisuel] = useState(0);
  const [lienNeutre, setLienNeutre] = useState('');
  const partager = async () => {
    try {
      const r = await fetch(`${apiBase}/${jeton}/neutre`, { method: 'POST' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Lien indisponible');
      const url = `${window.location.origin}${j.chemin}`;
      setLienNeutre(url);
      try { await navigator.clipboard.writeText(url); } catch { /* lien affiché sous le bouton */ }
    } catch (e) { alert(e.message); }
  };
  const [nom, setNom] = useState('');
  const [accord, setAccord] = useState(false);
  const [modif, setModif] = useState(false);
  const [commentaire, setCommentaire] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreurForm, setErreurForm] = useState('');

  useEffect(() => {
    document.title = apiBase.includes('apercu') ? 'Aperçu de BAT' : 'Validation de BAT · MY SUBLI';
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex'; document.head.appendChild(m);
    // Onglet : icône MY SUBLI (jamais celle d'ECO'DEKO) ; aucune icône sur l'aperçu neutre.
    const icones = [...document.querySelectorAll("link[rel~='icon'], link[rel='apple-touch-icon']")].map((l) => [l, l.getAttribute('href')]);
    const icone = apiBase.includes('apercu') ? FAVICON_VIDE : faviconMySubli;
    icones.forEach(([l]) => l.setAttribute('href', icone));
    appel(apiBase, jeton).then((x) => { setD(x); setOnglet((['video', 'bat3d', 'impression'].find((t) => x.pieces.some((p) => p.type === t)))); }).catch((e) => setErreur(e.message));
    return () => { m.remove(); icones.forEach(([l, h]) => l.setAttribute('href', h)); };
  }, [jeton, apiBase]);

  const decider = async (decision) => {
    setErreurForm(''); setEnvoi(true);
    try {
      const r = await appel(apiBase, `${jeton}/decision`, { decision, nom, commentaire, accord });
      setD((x) => ({ ...x, validation: r.validation }));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { setErreurForm(e.message); } finally { setEnvoi(false); }
  };

  const entete = apiBase.includes('apercu') ? <div style={{ height: 32 }} /> : <div className="vb-top"><div className="vb-marque"><img src={logoMySubli} alt="MY SUBLI" /></div></div>;
  if (erreur) return <div className="vb"><style>{CSS}</style><div className="vb-wrap">{entete}<div className="vb-carte">{erreur}</div></div></div>;
  if (!d) return <div className="vb"><style>{CSS}</style><div className="vb-wrap">{entete}<p className="vb-sous">Chargement…</p></div></div>;

  const neutre = !!d.neutre; // aperçu transmis au client final : ni marque, ni prix, ni validation
  const v = d.validation || { statut: 'EN_ATTENTE' };
  const valide = v.statut === 'VALIDE';
  const multi = (d.visuels || []).length > 1;
  const piecesVues = d.visuels?.length ? (d.visuels[visuel]?.pieces || []) : d.pieces;
  const pieceVue = piecesVues.find((p) => p.type === onglet) || piecesVues[0];
  const urlPiece = (p, dl) => `${apiBase}/${jeton}/pieces/${p.i}${dl ? '?telecharger=1' : ''}`;

  return (
    <div className="vb">
      <style>{CSS}</style>
      <div className="vb-wrap">
        {!neutre && (
          <div className="vb-top">
            <div className="vb-marque"><img src={logoMySubli} alt="MY SUBLI" /><span>Impression par sublimation</span></div>
            <div className="vb-ref">Commande {d.numero}{d.refObj ? <><br />Réf. {d.refObj}</> : null}</div>
          </div>
        )}

        {neutre ? (
          <>
            <h1 style={{ marginTop: 32 }}>Aperçu de votre BAT</h1>
            <p className="vb-sous">{d.quantite ? `${d.quantite} mug${d.quantite > 1 ? 's' : ''} personnalisé${d.quantite > 1 ? 's' : ''}. ` : ''}Vérifiez le visuel : vidéo 3D, 6 vues du mug et fichier d’impression.</p>
          </>
        ) : (
          <>
            <h1>{d.ar ? 'Validation de votre BAT et de l’AR de commande' : 'Validation de votre BAT'}</h1>
            <p className="vb-sous">{d.clientFinal}{d.quantite ? ` · ${d.quantite} mug${d.quantite > 1 ? 's' : ''}` : ''}. Vérifiez le visuel et la commande, puis validez pour lancer la production.</p>
          </>
        )}

        {!neutre && valide && <div className="vb-bandeau ok">✓ {d.ar ? 'BAT et AR validés' : 'BAT validé'} par <strong>{v.par}</strong> le {heure(v.le)}. Merci, la production est lancée.</div>}
        {!neutre && v.statut === 'MODIFS' && <div className="vb-bandeau modif">Demande de modification envoyée par <strong>{v.par}</strong> le {heure(v.le)} : « {v.commentaire} ». Nous revenons vers vous avec un BAT corrigé.</div>}

        <section className="vb-carte">
          <h2 className="vb-etape"><b>1</b>Le BAT</h2>
          {multi && (
            <div className="vb-onglets" role="tablist" aria-label="Visuels" style={{ marginBottom: 10 }}>
              {d.visuels.map((v, k) => (
                <button key={k} type="button" role="tab" className="vb-onglet" aria-selected={k === visuel} onClick={() => setVisuel(k)}
                        style={k === visuel ? {} : { background: '#f5f5f7' }}>{v.nom} · {v.quantite} mug{v.quantite > 1 ? 's' : ''}{v.mug && v.mug !== 'Blanc' ? ` · ${v.mug}` : ''}</button>
              ))}
            </div>
          )}
          {piecesVues.length === 0 ? <p className="vb-sous">Le visuel est en cours de préparation.</p> : (
            <>
              <div className="vb-onglets" role="tablist">
                {piecesVues.map((p) => (
                  <button key={p.i} type="button" role="tab" className="vb-onglet" aria-selected={p.i === pieceVue?.i} onClick={() => setOnglet(p.type)}>{ONGLETS[p.type] || p.nom}</button>
                ))}
              </div>
              {pieceVue && (
                <>
                  {pieceVue.contentType.startsWith('video/')
                    ? <video key={pieceVue.i} className="vb-vue" style={{ objectFit: 'contain', background: '#fff' }} src={urlPiece(pieceVue)} autoPlay muted loop playsInline controls />
                    : pieceVue.contentType === 'application/pdf'
                    ? <iframe className="vb-vue" title={ONGLETS[pieceVue.type]} src={`${urlPiece(pieceVue)}#view=FitH&toolbar=0`} />
                    : <img className="vb-vue" style={{ objectFit: 'contain' }} alt={ONGLETS[pieceVue.type]} src={urlPiece(pieceVue)} />}
                  <div className="vb-liens">
                    <a href={urlPiece(pieceVue)} target="_blank" rel="noreferrer">Ouvrir en grand</a>
                    <a href={urlPiece(pieceVue, true)}>Télécharger</a>
                  </div>
                </>
              )}
              <div className="vb-telecharger">
                <span>Télécharger :</span>
                {piecesVues.map((p) => (
                  <a key={p.i} href={urlPiece(p, true)}>{{ video: 'Vidéo 3D (MP4)', bat3d: 'BAT 3D – 6 vues (PDF)', impression: 'Fichier d’impression (PDF)' }[p.type] || p.nom}</a>
                ))}
              </div>
              {!neutre && (
                <div className="vb-partage">
                  <div><strong>Transmettre à votre client</strong><br /><span>Un lien d’aperçu neutre : mêmes visuels, sans notre nom ni logo, sans prix ni validation.</span></div>
                  <button type="button" className="vb-btn sec" onClick={partager}>{lienNeutre ? 'Lien copié ✓' : 'Copier le lien neutre'}</button>
                </div>
              )}
              {!neutre && lienNeutre && <p className="vb-lien-neutre">{lienNeutre}</p>}
              <div className="vb-infos">
                <div>Quantité<strong>{d.quantite}</strong></div>
                {d.marquage && <div>Taille de marquage<strong>{d.marquage}</strong></div>}
                <div>Impression<strong>{d.technique || 'Sublimation quadri'}</strong></div>
              </div>
            </>
          )}
        </section>

        {!neutre && d.ar && (
        <section className="vb-carte">
          <h2 className="vb-etape"><b>2</b>L’AR de commande{d.ar.numero ? <span style={{ color: 'var(--doux)', fontSize: 14, fontWeight: 400 }}>· {d.ar.numero}</span> : null}</h2>
          <table>
            <thead><tr><th>Désignation</th><th className="n">Qté</th><th className="n">PU HT</th><th className="n">Total HT</th></tr></thead>
            <tbody>
              {d.ar.lignes.map((l, i) => (
                <tr key={i}>
                  <td>{l.libelle}{l.description && <div className="vb-desc">{l.description}</div>}</td>
                  <td className="n">{l.quantite}</td><td className="n">{eur(l.pu)}</td><td className="n">{eur(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="vb-totaux">
            <div><span>Total HT</span><span>{eur(d.ar.totalHt)}</span></div>
            <div><span>TVA 20 %</span><span>{eur(d.ar.tva)}</span></div>
            <div className="ttc"><span>Total TTC</span><span>{eur(d.ar.totalTtc)}</span></div>
          </div>
          <div className="vb-liens" style={{ justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--doux)' }}>{d.ar.deadline ? `Valable jusqu’au ${date(d.ar.deadline)}` : ''}</span>
            {d.ar.pdf && <a href={d.ar.pdf} target="_blank" rel="noreferrer">Télécharger l’AR (PDF)</a>}
          </div>
        </section>
        )}

        {!neutre && !valide && (
          <section className="vb-carte">
            <h2 className="vb-etape"><b>{d.ar ? 3 : 2}</b>Votre validation</h2>
            <label htmlFor="vb-nom">Votre nom</label>
            <input id="vb-nom" type="text" value={nom} onChange={(e) => setNom(e.target.value)} autoComplete="name" placeholder="Prénom Nom" />
            {!modif ? (
              <>
                <label className="vb-case"><input type="checkbox" checked={accord} onChange={(e) => setAccord(e.target.checked)} />
                  J’ai vérifié le BAT (textes, orthographe, couleurs, position du marquage){d.ar ? ' et j’accepte l’AR de commande ci-dessus' : ''}. Je donne mon accord pour lancer la production.</label>
                <div className="vb-actions">
                  <button type="button" className="vb-btn ok" disabled={envoi || !accord || nom.trim().length < 2} onClick={() => decider('VALIDE')}>{envoi ? 'Envoi…' : d.ar ? 'Valider le BAT et l’AR' : 'Valider le BAT'}</button>
                  <button type="button" className="vb-btn sec" disabled={envoi} onClick={() => setModif(true)}>Demander une modification</button>
                </div>
              </>
            ) : (
              <>
                <label htmlFor="vb-com" style={{ marginTop: 16 }}>Modifications souhaitées</label>
                <textarea id="vb-com" value={commentaire} onChange={(e) => setCommentaire(e.target.value)} placeholder="Ex. : logo plus grand, couleur du texte, position…" />
                <div className="vb-actions" style={{ marginTop: 14 }}>
                  <button type="button" className="vb-btn ok" style={{ background: 'var(--alerte)' }} disabled={envoi || nom.trim().length < 2 || commentaire.trim().length < 3} onClick={() => decider('MODIFS')}>{envoi ? 'Envoi…' : 'Envoyer la demande'}</button>
                  <button type="button" className="vb-btn sec" disabled={envoi} onClick={() => setModif(false)}>Annuler</button>
                </div>
              </>
            )}
            {erreurForm && <div className="vb-erreur">{erreurForm}</div>}
          </section>
        )}

        <p className="vb-pied">{neutre ? '' : 'MY SUBLI · '}Les couleurs à l’écran peuvent légèrement différer du rendu imprimé.</p>
      </div>
    </div>
  );
}
