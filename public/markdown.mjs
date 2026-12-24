import { estUnChemin } from './chat/chemins.mjs';
import { MARQUES, releverLesFormules } from './formules.mjs';

const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = text => text.replace(/[&<>"']/g, character => escaped[character]);
const word = character => Boolean(character && /[\p{L}\p{N}]/u.test(character));
/** Ce qui marque un chemin d'un clic (chat/chemins.mjs). */
const CHEMIN = ' class="chemin" role="link" tabindex="0"';

/** La destination d'un lien quand elle est un chemin de l'ordinateur, ou null. */
function localPath(destination) {
  let path = destination
    .trim()
    .replace(/^<([^<>]*)>$/, '$1')
    .replace(/^file:\/\/\/(?=[a-z]:)/i, '');
  try {
    path = decodeURI(path);
  } catch {}
  return estUnChemin(path) ? path : null;
}

const copyButton = kind =>
  '<button type="button" class="copy-button" data-copy-' +
  kind +
  ' aria-label="Copier ' +
  (kind === 'code' ? 'le bloc de code' : 'la citation') +
  '" title="Copier"><svg class="icone petite" aria-hidden="true"><use href="#k-copie"/></svg></button>';

function safeLink(destination) {
  const match = destination.trim().match(/^<?([^\s<>]+)>?(?:\s+["'][^\n]*["'])?$/);
  if (!match) return null;
  try {
    const url = new URL(match[1]);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** Les formules du texte qui se met en forme (formules.mjs) : leur marque les remplace jusqu'ici. */
let formules = [];
/** Le texte tel que le modèle l'a écrit, ses formules à leur place : dans du code, un lien, un chemin. */
const brut = texte => (formules.length ? texte.replace(MARQUES, (signe, rang) => formules[rang]?.source ?? signe) : texte);
/** Une formule : son code, que composants/formule.mjs dessine ; pas finie, sa place seulement. */
const formule = ({ source, seule, attend }) => `<span class="formule${seule ? ' seule' : ''}${attend ? ' en-suspens' : ''}">${escapeHtml(source)}</span>`;

function inline(source, depth = 0) {
  if (depth > 12) return escapeHtml(brut(source));
  let html = '';
  for (let i = 0; i < source.length;) {
    if (source[i] === '\\' && /[\\`*{}\[\]()#+\-.!_>~|$]/.test(source[i + 1] || '')) {
      html += escapeHtml(source[i + 1]);
      i += 2;
      continue;
    }
    const marquee = formules.length && source[i] === '\uE000' ? source.slice(i).match(/^\uE000(\d+)\uE001/) : null;
    if (marquee && formules[marquee[1]]) {
      html += formule(formules[marquee[1]]);
      i += marquee[0].length;
      continue;
    }
    // Un chemin entier écrit dans la phrase (`F:/dossier/x.css`, sans accents graves) : jusqu'à la première espace.
    if (source[i + 1] === ':' && !word(source[i - 1]) && source[i - 1] !== '/') {
      const path = source
        .slice(i, i + 1000)
        .match(/^[a-z]:[\\/](?![\\/])[^\s<>|*?"`]+/i)?.[0]
        .replace(/[.,;:!?)\]}»”’']+$/, '');
      if (path && estUnChemin(path)) {
        html += `<span${CHEMIN}>${escapeHtml(brut(path))}</span>`;
        i += path.length;
        continue;
      }
    }
    if (source[i] === '`') {
      const marker = source.slice(i).match(/^`+/)[0];
      const end = source.indexOf(marker, i + marker.length);
      if (end !== -1) {
        const code = brut(source.slice(i + marker.length, end)).replace(/\n/g, ' ');
        html += `<code${estUnChemin(code) ? CHEMIN : ''}>${escapeHtml(code)}</code>`;
        i = end + marker.length;
        continue;
      }
      html += marker;
      i += marker.length;
      continue;
    }
    if (source[i] === '[' || source.startsWith('![', i)) {
      const image = source[i] === '!';
      const match = source.slice(i + Number(image)).match(/^\[([^\[\]\n]*)\]\(([^()\n]*)\)/);
      if (match) {
        let label = inline(match[1], depth + 1);
        const vers = brut(match[2]),
          href = safeLink(vers),
          path = !image && !href ? localPath(vers) : null;
        // (Un chemin dans le texte d'un lien : le lien seul se clique.)
        if (href || path) label = label.replaceAll(CHEMIN, '');
        html += path
          ? `<a${CHEMIN} data-chemin="${escapeHtml(path)}">${label}</a>`
          : image || !href
            ? label
            : `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        i += match[0].length + Number(image);
        continue;
      }
    }
    const marker = ['***', '___', '**', '__', '~~', '*', '_'].find(token => source.startsWith(token, i));
    if (marker && !(marker.includes('_') && word(source[i - 1]) && word(source[i + marker.length]))) {
      let end = source.indexOf(marker, i + marker.length);
      if (marker.length === 2 && source.startsWith(marker + marker[0], end)) end++;
      const content = end < 0 ? '' : source.slice(i + marker.length, end);
      if (content && /^\S[\s\S]*$/.test(content) && /\S$/.test(content)) {
        const tag = marker === '~~' ? 'del' : marker.length === 1 ? 'em' : 'strong';
        const inside = inline(content, depth + 1);
        html += marker.length === 3 ? `<strong><em>${inside}</em></strong>` : `<${tag}>${inside}</${tag}>`;
        i = end + marker.length;
        continue;
      }
    }
    html += escapeHtml(source[i]);
    i++;
  }
  return html;
}

const fence = line => line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
const heading = line => line.match(/^ {0,3}(#{1,6})(?:[ \t]+|$)(.*)$/);
const rule = line => /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line);
const list = line => {
  const match = line.match(/^( *)([-+*]|\d{1,9}[.)])[ \t]+(.*)$/);
  return match
    ? { indent: match[1].length, ordered: /^\d/.test(match[2]), number: parseInt(match[2], 10), text: match[3] }
    : null;
};
const blockStart = line => fence(line) || heading(line) || rule(line) || list(line) || /^ {0,3}>/.test(line);

function cells(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map(cell => cell.trim());
}

function tableStart(lines, i) {
  return (
    lines[i]?.includes('|') &&
    lines[i + 1]?.includes('|') &&
    cells(lines[i + 1]).every(cell => /^:?-{3,}:?$/.test(cell)) &&
    cells(lines[i]).length === cells(lines[i + 1]).length
  );
}

/** `departs` reçoit la première ligne de chaque bloc. */
function blocks(lines, depth = 0, departs = []) {
  if (depth > 12) return `<p>${escapeHtml(brut(lines.join('\n')))}</p>`;
  let html = '';
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    departs.push(i);
    const code = fence(line);
    if (code) {
      const contents = [];
      const endFence = new RegExp(`^ {0,3}${code[1][0]}{${code[1].length},}[ \\t]*$`);
      i++;
      while (i < lines.length && !endFence.test(lines[i])) contents.push(lines[i++]);
      if (i < lines.length) i++;
      const language = code[2].trim().split(/\s+/)[0];
      html += `<div class="code-block copy-block"><div class="copy-content">${language ? `<span class="code-label">${escapeHtml(language)}</span>` : ''}<pre><code>${escapeHtml(brut(contents.join('\n')))}</code></pre></div>${copyButton('code')}</div>`;
      continue;
    }
    const title = heading(line);
    if (title) {
      const level = title[1].length;
      html += `<h${level}>${inline(title[2].replace(/[ \t]+#+[ \t]*$/, ''))}</h${level}>`;
      i++;
      continue;
    }
    // Underlined with two dashes at least (0.6.340): one is the first of a list being written under the line,
    // which was a heading for a word or two (CommonMark takes one; the models write « ## »).
    if (i + 1 < lines.length && /^ {0,3}(?:=+|-{2,})[ \t]*$/.test(lines[i + 1]) && !rule(line) && !list(line)) {
      const level = lines[i + 1].trim()[0] === '=' ? 1 : 2;
      html += `<h${level}>${inline(line.trim())}</h${level}>`;
      i += 2;
      continue;
    }
    if (rule(line)) {
      html += '<hr>';
      i++;
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) quoted.push(lines[i++].replace(/^ {0,3}> ?/, ''));
      html += `<blockquote class="copy-block"><div class="copy-content">${blocks(quoted, depth + 1)}</div>${copyButton('quote')}</blockquote>`;
      continue;
    }
    const firstItem = list(line);
    if (firstItem) {
      const tag = firstItem.ordered ? 'ol' : 'ul';
      html += `<${tag}${firstItem.ordered && firstItem.number !== 1 ? ` start="${firstItem.number}"` : ''}>`;
      while (i < lines.length) {
        const item = list(lines[i]);
        if (!item || item.indent !== firstItem.indent || item.ordered !== firstItem.ordered) break;
        const body = [item.text];
        i++;
        while (i < lines.length) {
          if (!lines[i].trim()) {
            const following = list(lines[i + 1] || '');
            if (following && following.indent === firstItem.indent && following.ordered === firstItem.ordered) {
              i++;
              break;
            }
            if (/^ +\S/.test(lines[i + 1] || '')) {
              body.push('');
              i++;
              continue;
            }
            break;
          }
          const indentation = lines[i].match(/^ */)[0].length;
          if (indentation <= firstItem.indent) break;
          body.push(lines[i++].slice(Math.min(indentation, firstItem.indent + 2)));
        }
        let content = blocks(body, depth + 1);
        if (/^<p>(?:(?!<\/p>)[\s\S])*<\/p>$/.test(content)) content = content.slice(3, -4);
        html += `<li>${content}</li>`;
      }
      html += `</${tag}>`;
      continue;
    }
    if (tableStart(lines, i)) {
      const headers = cells(line);
      html += `<div class="markdown-table"><table><thead><tr>${headers.map(cell => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>`;
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const row = cells(lines[i++]);
        html += `<tr>${headers.map((_, column) => `<td>${inline(row[column] || '')}</td>`).join('')}</tr>`;
      }
      html += '</tbody></table></div>';
      continue;
    }
    const paragraph = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !blockStart(lines[i]) && !tableStart(lines, i))
      paragraph.push(lines[i++]);
    html += `<p>${inline(paragraph.join('\n')).replace(/ {2,}\n/g, '<br>\n')}</p>`;
  }
  return html;
}

// Only tags constructed above enter the DOM; model HTML and all attribute values are escaped.
/** `vivante` : le modèle écrit encore ; une formule pas finie garde sa place sans montrer son code. */
export function markdownToHtml(text, { vivante = false } = {}) {
  return mettreEnForme(String(text).replace(/\r\n?/g, '\n'), vivante).html;
}

/**
 * Le texte que le modèle écrit encore : son `html`, et le début que la suite ne changera plus, `acquis` (son code) et `blocs` (combien
 * il en fait). Mis en forme une fois, il ne l'est plus : une longue réponse se relisait en entier à chaque mot.
 */
export const markdownAuFil = text => mettreEnForme(text, true, debutAcquis);

function mettreEnForme(texte, vivante, plus = () => {}) {
  const releve = releverLesFormules(texte, { vivante }),
    lignes = releve.texte.split('\n'),
    departs = [];
  formules = releve.formules;
  try {
    return { html: blocks(lignes, 0, departs), ...plus(texte, lignes, departs) };
  } finally {
    formules = [];
  }
}
/**
 * Un bloc ne dépend que de ses lignes et de celle qui le suit : tout est acquis jusqu'à l'avant-dernier, s'il commence après une ligne
 * vide et si rien n'est resté ouvert avant lui.
 */
function debutAcquis(texte, lignes, departs) {
  let blocs = departs.length - 2;
  while (blocs > 0 && !/^[ \t]*$/.test(lignes[departs[blocs] - 1])) blocs--;
  if (blocs <= 0) return { acquis: '', blocs: 0 };
  const acquis = brut(lignes.slice(0, departs[blocs]).join('\n') + '\n');
  return texte.startsWith(acquis) && !releverLesFormules(acquis).ouvert ? { acquis, blocs } : { acquis: '', blocs: 0 };
}
