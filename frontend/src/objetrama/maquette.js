// ─────────────────────────────────────────────────────────────
//  Maquette OBJETRAMA fabriquée dans le navigateur, à partir d'un fichier de
//  marquage remplacé à la main : mêmes règles et même rendu que l'outil du Mac
//  (objetrama.py + bat3d.html), pour pouvoir envoyer le lien au client aussitôt.
//   1. fichier d'impression : réduit (homothétie) pour tenir dans 200 × 97 mm,
//      posé dans le gabarit MY SUBLI (250 × 100 mm, traits de coupe) ;
//   2. BAT 3D : 6 vues du mug sur une page A4 paysage ;
//   3. vidéo : un tour complet du mug, 6 s, MP4 H.264 800 px.
//  Bibliothèques chargées seulement à l'usage (three r128, pdf-lib, mp4-muxer).
// ─────────────────────────────────────────────────────────────
import { vignette } from '../pdf.js';
import gabaritUrl from '../vendor/gabarit-mysubli.pdf?url';

const MM = 72 / 25.4;
const ZONE = { w: 200, h: 97 };
const PLANCHE_MM = 150; // au-delà : planche de plusieurs mugs (nominatif) → passer par le Mac
const LARGEUR_PLEINE_MM = 170;
const RAYON_MM = 41; // mug 11 oz

// ── 1. Fichier d'impression dans le gabarit ──────────────────
async function sourcePdf(PDFLib, fichier) {
  if (fichier.type === 'application/pdf' || /\.pdf$/i.test(fichier.name)) return PDFLib.PDFDocument.load(await fichier.arrayBuffer());
  // Image : 300 dpi par défaut, comme un fichier de prod.
  const doc = await PDFLib.PDFDocument.create();
  const octets = await fichier.arrayBuffer();
  const img = /png$/i.test(fichier.type) ? await doc.embedPng(octets) : await doc.embedJpg(octets);
  const w = (img.width / 300) * 25.4 * MM, h = (img.height / 300) * 25.4 * MM;
  doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  return doc;
}

async function fichierImpression({ PDFLib, fichier, position, marquageW }) {
  const src = await sourcePdf(PDFLib, fichier);
  const page0 = src.getPage(0);
  const { width: pw0, height: ph0 } = page0.getSize();
  const w = pw0 / MM, h = ph0 / MM;
  if (h > PLANCHE_MM) throw new Error(`fichier de ${Math.round(w)} × ${Math.round(h)} mm : planche de plusieurs mugs, à préparer à la main`);
  let k = Math.min(1, ZONE.w / w, ZONE.h / h);
  if (k > 0.995) k = 1;
  const pw = w * k, ph = h * k;
  const alertes = k < 1 ? [`fichier réduit à ${Math.round(pw)} × ${Math.round(ph)} mm (${(k * 100).toFixed(1)} %, homothétique)`] : [];

  // Logo sur un côté (aperçu du BAT OBJETRAMA) : calé contre le bord de la zone de 200 mm.
  let decal = 0;
  if (pw < LARGEUR_PLEINE_MM && position !== 'centre') {
    const mw = marquageW || Math.max(pw - 10, 0);
    decal = (Math.max(ZONE.w - mw, 0) / 2) * (position === 'gauche' ? -1 : 1);
    if (Math.abs(decal) < 3) alertes.push(`marquage de ${Math.round(mw)} mm presque aussi large que la zone : le logo ne bouge presque pas`);
  } else if (position !== 'centre') alertes.push('logo en pleine largeur : la position choisie ne change rien');

  const doc = await PDFLib.PDFDocument.load(await (await fetch(gabaritUrl)).arrayBuffer());
  const gp = doc.getPage(0);
  const { width: gw, height: gh } = gp.getSize();
  const [embarque] = await doc.embedPdf(src, [0]);
  let x = (gw - pw * MM) / 2 + decal * MM;
  x = Math.min(Math.max(x, 0), gw - pw * MM);
  gp.drawPage(embarque, { x, y: (gh - ph * MM) / 2, width: pw * MM, height: ph * MM });
  const pdf = new Blob([await doc.save()], { type: 'application/pdf' });
  return { pdf, largeur: pw, hauteur: ph, u: 0.5 + decal / (2 * Math.PI * RAYON_MM), alertes };
}

// ── 2 et 3. Rendu 3D (identique à bat3d.html) ────────────────
function scene3d(THREE, { image, largeur, hauteur, u, mat, couleurs = {} }) {
  const lin = (c) => new THREE.Color(c).convertSRGBToLinear();
  const rad = (d) => (d * Math.PI) / 180;
  const cv = document.createElement('canvas');
  const R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true });
  R.setPixelRatio(1); R.outputEncoding = THREE.sRGBEncoding; R.toneMapping = THREE.NoToneMapping; R.setClearColor('#ffffff', 1);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, 0.1, 300);
  const pm = new THREE.PMREMGenerator(R), es = new THREE.Scene();
  es.add(new THREE.Mesh(new THREE.BoxGeometry(80, 50, 80), new THREE.MeshBasicMaterial({ color: 0x262626, side: THREE.BackSide })));
  const panel = (w, h, x, y, z, k) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 4, 0); es.add(m); };
  panel(24, 16, -22, 12, 18, 6); panel(5, 34, -12, 6, 26, 9); panel(12, 22, 24, 8, 10, 3.2); panel(40, 8, 0, 24, 0, 2.4); panel(16, 10, 0, 4, -30, 1.4); panel(60, 10, 0, -20, 0, 0.8);
  scene.environment = pm.fromScene(es, 0.03).texture;
  const key = new THREE.DirectionalLight(0xffffff, 0.95); key.position.set(-6, 10, 8); scene.add(key);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x888070, 0.35));
  const FINI = mat ? { roughness: 0.9, metalness: 0, clearcoat: 0, envMapIntensity: 0.36 } : { roughness: 0.3, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.05, envMapIntensity: 0.6 };
  const ceramic = (c) => new THREE.MeshPhysicalMaterial({ color: lin(c), ...FINI });
  const mBody = ceramic(couleurs.corps || '#ffffff'), mInner = ceramic(couleurs.interieur || '#ffffff'), mHandle = ceramic(couleurs.anse || '#ffffff');
  const r = 4.1, h = 9.6, w = 0.32, y0 = 0.26, y1 = h - 0.1;
  const tcv = document.createElement('canvas'), TW = 4096, TH = Math.round((TW * (y1 - y0)) / (2 * Math.PI * r)); tcv.width = TW; tcv.height = TH;
  const C = 2 * Math.PI * r * 10, wpx = (TW * largeur) / C, hpx = (TH * hauteur) / ((y1 - y0) * 10), cy = (TH * (y1 - h / 2)) / (y1 - y0);
  const tc = tcv.getContext('2d'); tc.drawImage(image, TW * u - wpx / 2, cy - hpx / 2, wpx, hpx);
  const id = tc.getImageData(0, 0, TW, TH), d = id.data; // fond blanc → transparent
  for (let i = 0; i < d.length; i += 4) { const m = Math.min(d[i], d[i + 1], d[i + 2]); if (m >= 250) d[i + 3] = 0; else if (m >= 235) d[i + 3] = Math.round((d[i + 3] * (250 - m)) / 15); }
  tc.putImageData(id, 0, 0);
  const tex = new THREE.CanvasTexture(tcv); tex.encoding = THREE.sRGBEncoding; tex.anisotropy = R.capabilities.getMaxAnisotropy();
  const mPrint = new THREE.MeshPhysicalMaterial({ map: tex, transparent: true, ...FINI, polygonOffset: true, polygonOffsetFactor: -2 });
  const mug = new THREE.Group(); scene.add(mug);
  const V = (a) => a.map((p) => new THREE.Vector2(p[0], p[1]));
  mug.add(new THREE.Mesh(new THREE.LatheGeometry(V([[0, 0], [r - 0.4, 0], [r - 0.1, 0.05], [r, 0.25], [r, h - 0.13]]), 160), mBody));
  mug.add(new THREE.Mesh(new THREE.LatheGeometry(V([[r, h - 0.13], [r - 0.01, h - 0.06], [r - 0.04, h - 0.015], [r - 0.1, h], [r - 0.2, h - 0.02], [r - w, h - 0.1], [r - w, 0.9], [r - w - 0.25, 0.6], [0, 0.55]]), 160), mInner));
  const pr = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.004, r + 0.004, y1 - y0, 256, 1, true, Math.PI, Math.PI * 2), mPrint); pr.position.y = (y0 + y1) / 2; mug.add(pr);
  const hr = h * 0.29, arc = Math.PI * 1.22;
  const seg = (a0, a1, matl) => { const g = new THREE.TorusGeometry(hr, r * 0.13, 28, Math.max(6, Math.round((80 * (a1 - a0)) / arc)), a1 - a0); g.rotateZ(a0); g.rotateY(Math.PI / 2); g.scale(1, 1, 0.78); g.translate(0, h * 0.52, -(r - 0.1) - hr * 0.78 * Math.cos(Math.PI - arc / 2)); mug.add(new THREE.Mesh(g, matl)); };
  const cap = Math.PI * 0.12; seg(-arc / 2, -arc / 2 + cap, mBody); seg(-arc / 2 + cap, arc / 2 - cap, mHandle); seg(arc / 2 - cap, arc / 2, mBody);
  const sc = document.createElement('canvas'); sc.width = sc.height = 256;
  { const g = sc.getContext('2d'), gr = g.createRadialGradient(128, 128, 10, 128, 128, 128); gr.addColorStop(0, 'rgba(0,0,0,.55)'); gr.addColorStop(0.4, 'rgba(0,0,0,.22)'); gr.addColorStop(0.75, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); }
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(r * 3.4, r * 3.4), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false })); sh.rotation.x = -Math.PI / 2; sh.position.y = 0.01; scene.add(sh);
  { const span = Math.max(h * 1.3, (r * 2 + r * 1.1) * 1.3), dd = (span / 2 / Math.tan(rad(13))) * (100 / 98), e = rad(12), ty = h * 0.47; cam.position.set(0, ty + dd * Math.sin(e), dd * Math.cos(e)); cam.lookAt(0, ty, 0); }
  const liberer = () => { R.dispose(); pm.dispose(); tex.dispose(); };
  return { R, cv, scene, cam, mug, rad, liberer };
}

async function bat3dPdf(PDFLib, s) {
  const { R, cv, scene, cam, mug, rad } = s;
  R.setSize(1000, 1000, false);
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([297 * MM, 210 * MM]);
  const vues = [0, -45, -90, 180, 90, 45];
  for (const [i, a] of vues.entries()) {
    mug.rotation.y = rad(a); R.render(scene, cam);
    const jpg = await doc.embedJpg(await (await fetch(cv.toDataURL('image/jpeg', 0.92))).arrayBuffer());
    const col = i % 3, lig = Math.floor(i / 3);
    page.drawImage(jpg, { x: (8.25 + col * (88 + 8.25)) * MM, y: (210 - 11.33 - 88 - lig * (88 + 11.33)) * MM, width: 88 * MM, height: 88 * MM });
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

async function videoMp4(Mux, s, u, onProgres) {
  if (typeof VideoEncoder === 'undefined') throw new Error('navigateur sans encodeur vidéo (utilisez Chrome) : la vidéo sera faite par le Mac');
  const { R, cv, scene, cam, mug } = s;
  const V = 800, FPS = 30, N = FPS * 6;
  R.setSize(V, V, false);
  let conf = null;
  for (const codec of ['avc1.4d0028', 'avc1.42e01f', 'avc1.42001f']) {
    const k = { codec, width: V, height: V, bitrate: 3_000_000, framerate: FPS };
    try { if ((await VideoEncoder.isConfigSupported(k)).supported) { conf = k; break; } } catch { /* codec suivant */ }
  }
  if (!conf) throw new Error('encodage H.264 indisponible : la vidéo sera faite par le Mac');
  const muxer = new Mux.Muxer({ target: new Mux.ArrayBufferTarget(), video: { codec: 'avc', width: V, height: V }, fastStart: 'in-memory' });
  let erreur = null;
  const enc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { erreur = e; } });
  enc.configure(conf);
  const a0 = -2 * Math.PI * (u - 0.5); // départ face au marquage
  for (let i = 0; i < N; i += 1) {
    mug.rotation.y = a0 - (2 * Math.PI * i) / N; R.render(scene, cam);
    const f = new VideoFrame(cv, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(f, { keyFrame: i % FPS === 0 }); f.close();
    if (enc.encodeQueueSize > 8 || i % 10 === 0) { await new Promise((r) => setTimeout(r, 0)); onProgres?.(i / N); }
    if (erreur) throw erreur;
  }
  await enc.flush(); muxer.finalize();
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}

// Point d'entrée : renvoie { impression, bat3d, video?, alertes }.
// avec3d = false : seulement le fichier d'impression (nominatif en nombre : 3D sur quelques exemples).
export async function fabriquerMaquette({ fichier, mat = false, couleurs = {}, position = 'centre', marquageW = null, avec3d = true, onEtape = () => {} }) {
  onEtape('Chargement des outils…');
  const [THREE, PDFLib, Mux] = await Promise.all([
    import('../vendor/three-r128.module.js'), import('../vendor/pdf-lib.esm.js'), import('../vendor/mp4-muxer.mjs'),
  ]);
  onEtape('Pose dans le gabarit…');
  const imp = await fichierImpression({ PDFLib, fichier, position, marquageW });
  if (!avec3d) return { impression: imp.pdf, bat3d: null, video: null, alertes: imp.alertes };
  onEtape('Rendu du mug en 3D…');
  const image = await createImageBitmap(await vignette(fichier, 3000));
  const s = scene3d(THREE, { image, largeur: imp.largeur, hauteur: imp.hauteur, u: imp.u, mat, couleurs });
  try {
    const bat3d = await bat3dPdf(PDFLib, s);
    let video = null;
    const alertes = [...imp.alertes];
    try { video = await videoMp4(Mux, s, imp.u, (p) => onEtape(`Vidéo 3D… ${Math.round(p * 100)} %`)); } catch (e) { alertes.push(e.message); }
    return { impression: imp.pdf, bat3d, video, alertes };
  } finally { s.liberer(); image.close(); }
}
