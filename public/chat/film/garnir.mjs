/** Les enfants voulus, dans l'ordre. Ceux qui y sont déjà ne bougent pas : rien ne se redessine, rien ne clignote. */
export function garnir(element, enfants) {
  const voulus = enfants.filter(Boolean);
  for (const enfant of [...element.children]) if (!voulus.includes(enfant)) enfant.remove();
  voulus.forEach((enfant, rang) => {
    if (element.children[rang] !== enfant) element.insertBefore(enfant, element.children[rang] ?? null);
  });
}
