/**
 * (0.6.681, Paramètres › Modèles, étape 6) The licences of each model, whether its files are here or not: the line
 * « Licence » of its page (its name, « Lire », the sentence of its limits under the pointer; decision of 05/12, B.8
 * b). Until now a licence was only shown with what a download lacks (lib/model-downloads.mjs, offers): a model whose
 * files are all here had none to show. Read in runner/downloads.json by the files its workflow names (its components
 * and its LoRA), as the download reads them. Nothing is withheld for a licence: this only says it.
 *
 * `workflows`: the catalog's list; `catalog`: runner/downloads.json. → { workflowId: [{ name, url, limits,
 * restricted }] }, each licence once (by its name and its limits), those with conditions first.
 */
export function licensesByWorkflow(workflows, catalog) {
  const result = {};
  for (const record of workflows ?? []) {
    if (!record?.id || record.importDraft) continue;
    const files = [
      ...Object.values(record.components ?? {}).map(policy => policy?.file),
      ...(record.loras ?? []).map(lora => lora?.file),
    ].filter(file => typeof file === 'string' && file);
    const held = new Map();
    for (const file of files) {
      const license = catalog?.[file]?.license;
      if (!license?.name) continue;
      const item = {
        name: String(license.name),
        url: /^https:\/\//.test(license.url || '') ? license.url : '',
        limits: typeof license.limits === 'string' ? license.limits : '',
        restricted: license.restricted === true,
      };
      held.set(item.name + '\n' + item.limits, item);
    }
    if (held.size) result[record.id] = [...held.values()].sort((a, b) => Number(b.restricted) - Number(a.restricted));
  }
  return result;
}
