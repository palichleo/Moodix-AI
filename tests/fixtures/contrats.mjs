// Les essais du Studio vérifient les réglages et les bobines avec les fonctions d'Axolithe.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../../rust/', import.meta.url));
let program;
function rust(action, values = {}) {
  const options = { cwd, windowsHide: true, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 };
  if (!program) {
    const built = execFileSync('cargo', ['build', '--locked', '-p', 'axolithe-agent', '--example', 'essais_page', '--message-format=json-render-diagnostics'], options);
    program = built.trim().split('\n').map(line => JSON.parse(line)).find(item => item.target?.name === 'essais_page' && item.executable)?.executable;
  }
  return JSON.parse(execFileSync(program, [], { ...options, input: JSON.stringify({ action, ...values }) }));
}

export const newMontage = ({ name = 'Sans titre', format = '16:9', id = randomUUID(), now = new Date().toISOString() } = {}) =>
  rust('bobine', { name, format, id, now });
export const validateMontage = (montage, { now = new Date().toISOString() } = {}) => rust('verifier', { montage, now });
export function validateMontages(samples) {
  const result = rust('verifier_lot', { montages: samples.map(sample => sample.montage), now: new Date().toISOString() });
  if ('error' in result) throw new Error(samples[result.index].where + ' : ' + result.error);
  if (result.checked !== samples.length) throw new Error('Vérification incomplète des bobines');
}
export const workflowFingerprint = workflow => rust('empreinte', { workflow });
let manifests;
export const families = () => (manifests ??= rust('familles'));
export const familyCatalog = () => Object.values(families()).map(({ template, ...manifest }) => manifest);
export const familyTemplate = ({ family, mediaType, template }) => ({
  schemaVersion: 1, id: family + '-' + mediaType, enabled: false, pipeline: family, mediaType, ...structuredClone(template),
});
export const validateNativeWorkflow = workflow => rust('modele', { workflow });
export const studioResult = content => rust('resultat', { content });
export const planWords = (text, studio = false) => rust('plan', { text, studio });
