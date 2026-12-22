/**
 * « Quitter la page ? » : demandé seulement quand quelque chose se perdrait. Les réponses et les créations continuent au
 * serveur, la page qui revient les reprend.
 */
const ecrit = (texte, images, videos) => Boolean(texte?.trim() || images?.length || videos?.length);

/**
 * `etat` : celui de la page (app.js) ; `saisie` : ce qui est tapé ; `serie` : les prises d'une bobine encore à créer
 * (`montage.series()`) ; `dictee` : la dictée écoute ou transcrit.
 */
export function seraitPerdu(etat, { saisie = '', serie = null, dictee = false } = {}) {
  const aCote = [...(etat.asides?.values() ?? [])],
    tours = [...(etat.turns?.values() ?? [])],
    // Tapé ou joint, jamais envoyé : dans la conversation montrée ou une autre.
    brouillon =
      ecrit(saisie, etat.images, etat.videos) ||
      [...(etat.draftsLeft?.values() ?? []), ...aCote.map(aside => aside.draft)].some(un =>
        ecrit(un?.text, un?.images, un?.videos),
      ),
    // Un fichier qui s'envoie, un message ou une création que le serveur n'a pas encore.
    enRoute =
      etat.resourceWorking || etat.preparing || tours.some(tour => tour.aPartir) || Boolean(etat.work?.aPartir),
    // Sans l'historique, rien d'autre ne garde la conversation ; avec, seulement ce qui n'est pas encore enregistré.
    conversation = etat.saveHistory
      ? etat.savingHistory || etat.historyDirty || aCote.some(aside => aside.historyDirty)
      : tours.length > 0 || etat.messages?.length > 0 || aCote.some(aside => aside.messages?.length);
  // La page enchaîne elle-même les prises d'une série, et elle seule tient le micro.
  return Boolean(brouillon || enRoute || conversation || serie || dictee);
}
