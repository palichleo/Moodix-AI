import { readFile } from 'node:fs/promises';
import { projectId } from './projects.mjs';
import { problem } from './engine.mjs';
import { atomicFile } from './update-files.mjs';

/**
 * The numbers of the takes, « PRISE n » (claude_design/maquettes/reference-maquettes.md):
 * - one counter per project, every kind together, in the order of creation;
 * - a number is given when the take is made and never changes, except when its conversation
 *   goes to another project (moved, or its project deleted): it then takes the numbers that follow
 *   in the project it joins;
 * - a number is never given twice in a project: a counter only goes up.
 * The counters are kept in data/takes.json, the number of each take in the manifest of its run
 * (lib/gallery.mjs).
 */
export class Takes {
  constructor(path) {
    this.path = path;
    this.counters = null;
    // false until the file is there: the takes made before 0.6.4 are numbered once (server.mjs).
    this.known = false;
    this.pending = Promise.resolve();
  }

  async #load() {
    if (this.counters) return;
    const counters = {},
      erased = {};
    let known = false;
    try {
      const data = JSON.parse(await readFile(this.path, 'utf8'));
      if (data?.version === 1 && data.projects && typeof data.projects === 'object' && !Array.isArray(data.projects)) {
        for (const [id, last] of Object.entries(data.projects))
          if (Number.isInteger(last) && last >= 0) counters[id] = last;
        known = true;
      }
      if (data?.erased && typeof data.erased === 'object' && !Array.isArray(data.erased))
        for (const [id, numbers] of Object.entries(data.erased))
          if (Array.isArray(numbers)) erased[id] = numbers.filter(number => Number.isInteger(number) && number > 0);
    } catch (error) {
      // Missing or not JSON: the counters are made again from the manifests (server.mjs). Any other
      // failure (the file held by another program at that instant) keeps nothing: read again at the
      // next call. Counted from nothing, each project began again at « PRISE 1 » and the first take
      // made wrote that over the real counters.
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    this.counters = counters;
    this.erasedNumbers = erased;
    this.known = known;
  }

  async #save() {
    const erased = Object.fromEntries(Object.entries(this.erasedNumbers ?? {}).filter(([, numbers]) => numbers.length));
    await atomicFile(
      this.path,
      JSON.stringify({ version: 1, projects: this.counters, ...(Object.keys(erased).length ? { erased } : {}) }, null, 2),
    );
    this.known = true;
  }

  /**
   * (0.6.871) The numbers of takes erased for good in `project`: only their numbers, that the model and the page say
   * « supprimée définitivement » of them, never « n'existe pas ». Nothing else of them is kept.
   */
  erase(project, numbers) {
    return this.#queue(async () => {
      const id = projectId(project || 'inbox'),
        added = numbers.filter(number => Number.isInteger(number) && number > 0);
      if (!added.length) return;
      this.erasedNumbers[id] = [...new Set([...(this.erasedNumbers[id] ?? []), ...added])].sort((a, b) => a - b);
      await this.#save();
    });
  }

  /** (0.6.871) Those numbers, a Set. */
  erased(project) {
    return this.#queue(() => new Set(this.erasedNumbers[projectId(project || 'inbox')] ?? []));
  }

  #queue(work) {
    const run = this.pending.then(async () => {
      await this.#load();
      return work();
    });
    this.pending = run.catch(() => {});
    return run;
  }

  /** Whether the counters are written (false: the takes of earlier versions are to be numbered). */
  ready() {
    return this.#queue(() => this.known);
  }

  /** The last number given in a project (0 before any). */
  last(project) {
    return this.#queue(() => this.counters[projectId(project || 'inbox')] ?? 0);
  }

  /** `count` new numbers in `project`, those that follow its counter. */
  next(project, count) {
    return this.#queue(async () => {
      if (!Number.isInteger(count) || count < 0 || count > 100000) throw new Error('Nombre de prises invalide.');
      const id = projectId(project || 'inbox'),
        first = (this.counters[id] ?? 0) + 1;
      if (!count) return [];
      this.counters[id] = first + count - 1;
      await this.#save();
      return Array.from({ length: count }, (_, index) => first + index);
    });
  }

  /** The counters made again (numbering of the takes of earlier versions): never lowered. */
  raise(counters) {
    return this.#queue(async () => {
      for (const [id, last] of Object.entries(counters))
        if (Number.isInteger(last) && last > (this.counters[id] ?? 0)) this.counters[id] = last;
      await this.#save();
    });
  }
}

/**
 * The numbers of runs, in their order of creation: each output keeps its number, those without
 * one take the numbers that follow `last`. Returns the runs to write again and the new counter.
 */
export function numbered(runs, last = 0) {
  let counter = Math.max(last, 0, ...runs.flatMap(run => run.outputs.map(output => output.take ?? 0)));
  const changed = [];
  for (const run of [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    if (run.outputs.every(output => output.removed || Number.isInteger(output.take))) continue;
    changed.push({ run, takes: run.outputs.map(output => output.removed ? null : output.take ?? ++counter) });
  }
  return { changed, last: counter };
}

/**
 * The sources of a call named by their number, `{ take: 12 }`, made the take they stand for:
 * `{ output, index?, conversation? }`, what else the source says kept (`frame`: the first or last
 * image of a video take). `listTakes()` gives the takes of the project ({ take, id, index,
 * conversationId }), read only when a number is named; a number that is none is refused in the
 * user's words. Arguments without a number come back as they were.
 */
export async function takesToOutputs(text, listTakes, conversationId, erasedTakes = async () => new Set()) {
  let args;
  try {
    args = JSON.parse(text);
  } catch {
    return text;
  }
  const named = value => !!value && typeof value === 'object' && !Array.isArray(value) && value.take !== undefined;
  if (
    !args ||
    typeof args !== 'object' ||
    !(
      Number.isInteger(args.reuse_output) ||
      Object.values(args).some(value => named(value) || (Array.isArray(value) && value.some(named)))
    )
  )
    return text;
  const takes = await listTakes(),
    erased = await erasedTakes();
  // (0.6.311) A take is one output of one run in one conversation: what else its source says of a place
  // (`index`, `output`, `conversation`) is left out. « index: 1 » beside the take 12 gave the take 13, the
  // second picture of the same run, without a word (a capable model may send both).
  const resolve = ({ take, index, output, conversation, ...rest }) => {
    const found = takes.find(item => item.take === take);
    if (!found)
      throw problem(
        erased.has(take) ? `La prise ${take} a été supprimée définitivement.` : `La prise ${take} n’existe pas dans ce projet.`,
        400,
      );
    return {
      ...rest,
      output: found.id,
      ...(found.index ? { index: found.index } : {}),
      ...(found.conversationId !== conversationId ? { conversation: found.conversationId } : {}),
    };
  };
  for (const [key, value] of Object.entries(args))
    if (named(value)) args[key] = resolve(value);
    else if (Array.isArray(value)) args[key] = value.map(item => (named(item) ? resolve(item) : item));
  // (0.6.946) The draft made in full, by its number.
  if (Number.isInteger(args.reuse_output)) args.reuse_output = resolve({ take: args.reuse_output }).output;
  return JSON.stringify(args);
}

/**
 * (0.6.946) The other way round, for the local model: the calls the conversation keeps were made with the identifiers
 * of their sources (takesToOutputs, refsToIds); read again, it would write them so, which its tools no longer take.
 * `takes` as above, `refs`: [{ id, reference }]. A source that has no number stays as it is.
 */
export function callsByNumber(messages, takes, refs) {
  const taken = new Map(takes.map(item => [item.id + '/' + (item.index || 0), item.take])),
    referenced = new Map(refs.map(item => [item.id, item.reference])),
    source = value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
      const { output, index, conversation, resource, ...rest } = value,
        take = output === undefined ? undefined : taken.get(output + '/' + (index || 0));
      if (take !== undefined) return { take, ...rest };
      return resource !== undefined && referenced.has(resource) ? { ref: referenced.get(resource), ...rest } : value;
    };
  const rewrite = text => {
    let args;
    try {
      args = JSON.parse(text);
    } catch {
      return text;
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) return text;
    const { resource_id, resource_ids, ...own } = args,
      read = [resource_ids ?? resource_id ?? []].flat();
    for (const [key, value] of Object.entries(own)) own[key] = Array.isArray(value) ? value.map(source) : source(value);
    if (taken.has(own.reuse_output + '/0')) own.reuse_output = taken.get(own.reuse_output + '/0');
    if (read.length && read.every(id => referenced.has(id))) own.refs = read.map(id => referenced.get(id));
    else Object.assign(own, { ...(resource_id ? { resource_id } : {}), ...(resource_ids ? { resource_ids } : {}) });
    const told = JSON.stringify(own);
    return told === JSON.stringify(args) ? text : told;
  };
  return messages.map(message => {
    if (message?.role !== 'assistant' || !Array.isArray(message.tool_calls)) return message;
    const calls = message.tool_calls.map(call => ({
      ...call,
      function: { ...call.function, arguments: rewrite(call.function?.arguments) },
    }));
    return { ...message, tool_calls: calls };
  });
}
