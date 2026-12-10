// Retire du PDF les deux micro-traits parasites de l'ancien gabarit OBJETRAMA.
import { PDFDocument, PDFRawStream, PDFName, decodePDFRawStream } from 'pdf-lib';

const MOTIF = /0\.912 0\.787 0\.62 0\.974 k\n\/GS0 gs\nq 1 0 0 1 554\.6853 152\.8083 cm\n[\s\S]*?q 1 0 0 1 552\.9537 130\.3164 cm\n[\s\S]*?f\nQ\n/g;
const lat = (u) => Buffer.from(u).toString('latin1');

// Retourne le PDF nettoyé, ou null s'il ne contient pas les traits.
export async function nettoyerPdf(buf) {
  const doc = await PDFDocument.load(buf, { updateMetadata: false, ignoreEncryption: true });
  let n = 0;
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    let txt;
    try { txt = lat(decodePDFRawStream(obj).decode()); } catch { continue; }
    if (!txt.includes('554.6853 152.8083')) continue;
    const propre = txt.replace(MOTIF, '');
    if (propre === txt) continue;
    const dict = obj.dict.clone(doc.context);
    dict.delete(PDFName.of('Filter')); dict.delete(PDFName.of('DecodeParms')); dict.delete(PDFName.of('Length'));
    doc.context.assign(ref, doc.context.flateStream(Buffer.from(propre, 'latin1'), Object.fromEntries([...dict.entries()].map(([k, v]) => [k.asString().slice(1), v]))));
    n++;
  }
  return n ? Buffer.from(await doc.save({ useObjectStreams: false })) : null;
}

