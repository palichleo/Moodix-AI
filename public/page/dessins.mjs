/**
 * Les dessins de la page : un élément, une icône d'`index.html` (`i-…`), la marque de Moodix AI.
 */
export function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}
// The mark of Moodix AI (claude_design/maquettes/logo.md, Éclipse): a sphere in the dark, lit from
// below, and the light ring that draws the rest of it (studio/studio.css). Each mark has a mask of its own.
let eclipseCount = 0;
export function moodixMark() {
  const id = `eclipse-${++eclipseCount}`,
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'eclipse');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="-8" y="-8" width="48" height="48">` +
    '<rect x="-8" y="-8" width="48" height="48" fill="#000"/><circle cx="16" cy="16" r="12.5" fill="#fff"/>' +
    '<circle class="eclipse-shadow" cx="16" cy="11.6" r="11.4" fill="#000"/></mask></defs>' +
    '<circle class="eclipse-ring" cx="16" cy="16" r="12.5"/>' +
    `<circle class="eclipse-sphere" cx="16" cy="16" r="12.5" mask="url(#${id})"/>`;
  return [svg];
}
