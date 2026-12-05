import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { shardPaths } from './gguf-layout.mjs';
import { architectureFacts, modelHeader } from './llm-profiles.mjs';

/**
 * (0.6.656) What the list of « Vos LLM » says of a local LLM under its name (Paramètres › Moodix AI): its size
 * (« 35 B (3 B actifs) »), its quantification (« Q4_K_M ») and the bytes of its files, read in the first 2 MiB of
 * its GGUF (lib/llm-profiles.mjs, modelHeader) and kept while the file stays the same. Nothing is loaded.
 */

// llama.cpp's `general.file_type` (enum llama_ftype), for a file whose name says none.
const FILE_TYPES = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  7: 'Q8_0',
  8: 'Q5_0',
  9: 'Q5_1',
  10: 'Q2_K',
  11: 'Q3_K_S',
  12: 'Q3_K_M',
  13: 'Q3_K_L',
  14: 'Q4_K_S',
  15: 'Q4_K_M',
  16: 'Q5_K_S',
  17: 'Q5_K_M',
  18: 'Q6_K',
  19: 'IQ2_XXS',
  20: 'IQ2_XS',
  21: 'Q2_K_S',
  22: 'IQ3_XS',
  23: 'IQ3_XXS',
  24: 'IQ1_S',
  25: 'IQ4_NL',
  26: 'IQ3_S',
  27: 'IQ3_M',
  28: 'IQ2_S',
  29: 'IQ2_M',
  30: 'IQ4_XS',
  31: 'IQ1_M',
  32: 'BF16',
  36: 'TQ1_0',
  37: 'TQ2_0',
};
const QUANT = /(?:^|[-_.])((?:UD-)?(?:I?Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32|TQ\d_\d))(?=[-_.]|$)/i;

/** The quantification its name says (« …-UD-Q4_K_XL.gguf »), else its header, else ''. */
export function quantOf(path, metadata = {}) {
  const name = basename(path || '').replace(/(?:-\d{5}-of-\d{5})?\.gguf$/i, '');
  const found = QUANT.exec(name);
  if (found) return found[1].toUpperCase();
  return FILE_TYPES[metadata['general.file_type']] || '';
}

/** Its size as the user reads it: « 35B-A3B » becomes « 35 B (3 B actifs) », « 9B » « 9 B »; '' unknown. */
export function sizeLabel(label) {
  const text = String(label || '').trim();
  const moe = /^(\d+(?:\.\d+)?)\s*B\s*-\s*A(\d+(?:\.\d+)?)\s*B$/i.exec(text);
  const comma = value => value.replace('.', ',');
  if (moe) return `${comma(moe[1])} B (${comma(moe[2])} B actifs)`;
  const plain = /^(\d+(?:\.\d+)?)\s*([BMT])$/i.exec(text);
  if (plain) return `${comma(plain[1])} ${plain[2].toUpperCase()}`;
  return text.length <= 24 ? text : '';
}

const cache = new Map();

/**
 * { bytes, quant, size, architecture, family, minBuild, automatic } for the LLM whose main file is `modelPath`;
 * null when it cannot be read. `automatic`: Moodix places its weights itself (lib/moe-placement.mjs), so « all on
 * the card » is no truth for it.
 */
export async function llmFacts(modelPath, { header = modelHeader } = {}) {
  if (!modelPath) return null;
  let info;
  try {
    info = await stat(modelPath);
  } catch {
    return null;
  }
  const key = `${modelPath}|${info.size}|${info.mtimeMs}`;
  if (cache.has(key)) return cache.get(key);
  let bytes = 0;
  for (const part of shardPaths(modelPath)) bytes += (await stat(part).catch(() => null))?.size ?? 0;
  const read = await header(modelPath);
  const metadata = read?.metadata ?? {},
    known = architectureFacts(read?.architecture);
  const facts = {
    bytes: bytes || info.size,
    quant: quantOf(modelPath, metadata),
    size: sizeLabel(metadata['general.size_label']),
    architecture: read?.architecture || '',
    family: known?.name || '',
    minBuild: known?.minBuild ?? null,
    automatic: Boolean(known?.automatic),
  };
  if (cache.size > 200) cache.clear();
  cache.set(key, facts);
  return facts;
}
