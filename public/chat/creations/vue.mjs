/** Ce qui vient à l'écran, et ce qui en sort : rien n'est lu ni gardé pour ce qu'on ne voit pas. */
const suivis = new WeakMap(),
  observateur =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(entrees => entrees.forEach(une => suivis.get(une.target)?.(une.isIntersecting)), { rootMargin: '200px' })
      : null;
/** `change(vu)` à chaque passage. Retiré de la page, un élément n'est plus vu : il n'y a rien à défaire. */
export function suivreLaVue(element, change) {
  suivis.set(element, change);
  observateur?.observe(element);
}
