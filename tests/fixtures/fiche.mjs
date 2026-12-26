/**
 * La fiche qu'une création porte dans son fichier, telle que le serveur l'écrit (axolithe-media) : de quoi essayer la lecture
 * que la page en fait (public/media-info.mjs).
 */
import { crc32 } from 'node:zlib';
import { BOX, KEYWORD } from '../../public/media-info.mjs';

const nombre = valeur => {
  const octets = Buffer.alloc(4);
  octets.writeUInt32BE(valeur);
  return octets;
};
/** Le morceau « iTXt » d'un PNG : sa longueur, sa sorte, la fiche, sa somme. */
export function morceauPng(fiche) {
  const corps = Buffer.concat([Buffer.from('iTXt' + KEYWORD), Buffer.alloc(5), Buffer.from(JSON.stringify(fiche))]);
  return Buffer.concat([nombre(corps.length - 4), corps, nombre(crc32(corps))]);
}
/** La boîte « uuid » d'un MP4. */
export function boiteMp4(fiche) {
  const corps = Buffer.from(JSON.stringify(fiche));
  return Buffer.concat([nombre(8 + BOX.length + corps.length), Buffer.from('uuid'), Buffer.from(BOX), corps]);
}
