// ─────────────────────────────────────────────────────────────
//  Onglet « BAT clients » (ADMIN), MY SUBLI : commandes de tous les clients
//  (hors OBJETRAMA, qui a sa page) préparées en brouillon avec maquette 3D,
//  lien de validation et AR Pennylane. Elles n'entrent dans le suivi de
//  production qu'à la validation du BAT par le client.
// ─────────────────────────────────────────────────────────────
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeCheck, Plus, RefreshCw, Inbox, ClipboardList, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { fmtDateTime, fmtNumber, fmtEuro } from '../format.js';
import { PageHeader, EmptyState, SearchInput, Loading, usePageTitle } from '../ui/bits.jsx';
import { useConfirm, useToast } from '../ui/feedback.jsx';
import BatClient, { FormulaireBat, MUGS, VALIDATIONS } from '../components/BatClient.jsx';

export default function BatClients() {
  usePageTitle('BAT clients');
  const toast = useToast();
  const confirmer = useConfirm();
  const [data, setData] = useState(null);
  const [filtre, setFiltre] = useState('');
  const [nouveau, setNouveau] = useState(false);
  const [ouvert, setOuvert] = useState(null);
  const [tous, setTous] = useState(false);

  const load = async () => setData(await api.get('/bat'));
  useEffect(() => { load().catch((e) => toast.error(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const visibles = useMemo(() => (data?.bats || [])
    .filter((b) => tous || !b.commandeId)
    .filter((b) => {
      const f = b.brouillon?.form || {};
      return `BAT-${b.id} ${f.client} ${f.nom} ${b.plClientNom} ${b.arNumero}`.toLowerCase().includes(filtre.toLowerCase());
    }), [data, filtre, tous]);

  const supprimer = async (b) => {
    const ok = await confirmer({ title: `Supprimer BAT-${b.id} ?`, message: 'Le brouillon et sa maquette disparaissent de la liste (le lien client ne marchera plus).', confirmLabel: 'Supprimer', tone: 'danger' });
    if (!ok) return;
    try { await api.del(`/bat/${b.id}`); await load(); } catch (e) { toast.error(e.message); }
  };

  if (!data) return <><PageHeader title="BAT clients" /><Loading /></>;
  const enCours = (data.bats || []).filter((b) => !b.commandeId).length;

  return (
    <>
      <PageHeader
        title="BAT clients"
        subtitle="MY SUBLI · Les commandes sont préparées ici avec leur maquette 3D et leur lien de validation. Elles n’entrent dans le suivi de production qu’une fois le BAT validé par le client."
        actions={<>
          <button className="btn btn-secondary" onClick={() => load().catch((e) => toast.error(e.message))}><RefreshCw />Actualiser</button>
          <button className="btn btn-primary" onClick={() => setNouveau(true)}><Plus />Nouveau BAT</button>
        </>}
      />
      <div className="card">
        <div className="toolbar">
          <SearchInput value={filtre} onChange={setFiltre} placeholder="Client, nom, BAT-…, AR…" />
          <button type="button" className={`btn btn-sm btn-secondary${tous ? ' is-on' : ''}`} aria-pressed={tous} onClick={() => setTous((t) => !t)}
                  title="Afficher aussi les BAT déjà passés en production">Passés en production</button>
          <span className="spacer" />
          <span className="toolbar-info"><span><strong>{enCours}</strong> en attente</span></span>
        </div>
        {visibles.length === 0 ? (
          <EmptyState icon={<Inbox />} title="Aucun BAT en cours" text="Créez un BAT : la commande reste ici, hors du suivi de l’atelier, jusqu’à la validation du client." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>BAT</th><th>Client</th><th>Visuels</th><th className="num">Qté</th><th className="num">Prix</th><th>Maquette</th><th>AR</th><th>Validation</th><th>Créé</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {visibles.map((b) => {
                  const f = b.brouillon?.form || {};
                  const v = VALIDATIONS[b.validation];
                  return (
                    <tr key={b.id} className="row-link" onClick={() => setOuvert(b.id)} style={{ cursor: 'pointer' }}>
                      <td className="mono strong">BAT-{b.id}</td>
                      <td><div className="strong">{f.client}</div>{f.nom && <div className="muted">{f.nom}</div>}</td>
                      <td>{(b.visuels || []).length > 1 ? `${b.visuels.length} visuels` : (() => { const v = b.visuels?.[0] || {}; return `${MUGS[v.mug] || 'Blanc'}${v.mug === 'bicolore' && v.couleurNom ? ` ${v.couleurNom.toLowerCase()}` : ''}`; })()}</td>
                      <td className="num tnum">{fmtNumber(b.quantite)}</td>
                      <td className="num tnum">{f.prixVente ? fmtEuro(Number(String(f.prixVente).replace(',', '.'))) : '—'}</td>
                      <td>{(() => { const vs = b.visuels || []; const ok = vs.filter((v) => v.pieces?.length).length;
                        return ok && ok === vs.length ? <span className="badge badge-success">Prête</span> : <span className="badge badge-warning">{ok ? `${ok}/${vs.length}` : 'À faire'}</span>; })()}</td>
                      <td>{b.arNumero ? <span className="mono">{b.arNumero}</span> : <span className="muted">—</span>}</td>
                      <td>
                        {b.commandeId
                          ? <Link to={`/commandes/${b.commandeId}`} onClick={(e) => e.stopPropagation()} className="badge badge-info"><ClipboardList size={12} /> {b.commande?.reference || 'En production'}</Link>
                          : v ? <span className={`badge ${v[1]}`}>{v[0]}</span> : <span className="muted">Lien non envoyé</span>}
                        {b.validation === 'MODIFS' && b.validationCommentaire && <div className="muted" style={{ fontSize: '.78rem', maxWidth: 240 }}>« {b.validationCommentaire} »</div>}
                      </td>
                      <td className="muted">{fmtDateTime(b.createdAt)}</td>
                      <td className="num" onClick={(e) => e.stopPropagation()}>
                        {!b.commandeId && <button type="button" className="btn btn-ghost btn-sm btn-icon" title="Supprimer" onClick={() => supprimer(b)}><Trash2 /></button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {nouveau && <FormulaireBat onClose={() => setNouveau(false)} onSaved={(b) => { setNouveau(false); load(); setOuvert(b.id); }} />}
      {ouvert && <BatClient batId={ouvert} onClose={() => setOuvert(null)} onChange={() => load().catch(() => {})} />}
    </>
  );
}
