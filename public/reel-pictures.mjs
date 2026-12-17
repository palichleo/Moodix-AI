const outputOf = record => record.outputs[record.outputIndex ?? 0];
export const posterOf = record => {
  const output = outputOf(record);
  return output.thumbUrl || output.analysisDataUrl || '';
};

// Les prises viennent de la même liste que les vignettes normales. Un plan répété ne lit son fichier qu'une fois.
export async function completeStrip(records, thumbnail) {
  const pictures = new Map();
  for (const record of records) {
    const output = outputOf(record);
    if (pictures.has(output)) continue;
    const url = posterOf(record) || await thumbnail(record, record.outputIndex ?? 0);
    pictures.set(output, url || posterOf(record));
  }
  return records.map(record => pictures.get(outputOf(record))).filter(Boolean);
}

/** Bande de film des Archives et du menu du Studio. Chaque rangée remplit la largeur disponible. */
export function filmStrip(node, className, urls) {
  const strip = node('span', className);
  strip.setAttribute('aria-hidden', 'true');
  const rows = Math.max(1, Math.round(Math.sqrt(urls.length / 3)));
  for (let row = 0, at = 0; row < rows && at < urls.length; row++) {
    const line = node('span', 'reel-pictures');
    const end = at + Math.ceil((urls.length - at) / (rows - row));
    for (; at < end; at++) {
      const image = node('img');
      image.onerror = () => {
        image.remove();
        if (!line.children.length) line.remove();
      };
      Object.assign(image, { alt: '', loading: 'lazy', decoding: 'async', src: urls[at] });
      line.append(image);
    }
    strip.append(line);
  }
  return strip;
}

// Jusqu'à trois carrés de large, 3 px entre les images, 10 px de perforations et 6 px aux extrémités.
export function stripRatio(height, count) {
  const width = Math.min(3, Math.max(1, count));
  return (width * (height - 20) + (width - 1) * 3 + 12) / height;
}
