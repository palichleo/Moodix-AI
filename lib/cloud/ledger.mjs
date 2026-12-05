import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicJson } from '../update-files.mjs';

/**
 * (0.6.676, cloud-moteur, étape 7) Le registre local des dépenses CLOUD, data/cloud-spending.json : une ligne par
 * création envoyée, avec son compte, son modèle, son prix estimé (celui de l'accord) et son coût réel quand le
 * service le dit. Ce qui compte dans les totaux : le coût réel quand il est connu ; sinon le prix de l'accord, tant
 * que la création est partie (en cours, faite, ou d'issue inconnue après une panne du service) ; rien pour une
 * création refusée avant de partir ou ratée chez le fournisseur (en général non facturée, rapport du 05/12).
 * Les périodes sont celles de l'heure de cet ordinateur : aujourd'hui, cette semaine (du lundi), ce mois-ci (du 1er).
 */
const KEEP = 5000;
export const COUNTED = new Set(['sent', 'done', 'unknown']);

/** Un montant comme la page le montre : « 0,00 $ ». */
export const dollars = value =>
  `${(Number.isFinite(value) ? value : 0).toFixed(value > 0 && value < 0.01 ? 3 : 2).replace('.', ',')} $`;

/** Le début de chaque période, à l'heure de cet ordinateur. */
export function periods(now = new Date()) {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    week = new Date(day);
  week.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  const month = new Date(now.getFullYear(), now.getMonth(), 1);
  return { today: day.getTime(), week: week.getTime(), month: month.getTime() };
}

/** Ce qu'une ligne du registre compte. */
export const spentOf = entry =>
  Number.isFinite(entry.cost)
    ? entry.cost
    : COUNTED.has(entry.state) && Number.isFinite(entry.estimate)
      ? entry.estimate
      : 0;

export class CloudLedger {
  constructor(dataDir, { now = () => new Date() } = {}) {
    this.file = join(dataDir, 'cloud-spending.json');
    this.now = now;
    this.pending = Promise.resolve();
  }
  async #read() {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      return Array.isArray(data?.entries) ? data.entries.filter(entry => entry && typeof entry.id === 'string') : [];
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      if (!(error instanceof SyntaxError)) throw error;
      // Illisible : jamais remis à zéro en silence (relecture, M7). Mis de côté sous un nom daté, et les créations
      // CLOUD attendent que l'utilisateur l'ait vu (`setAside`, acknowledge).
      const name = `cloud-spending.bad-${this.now().toISOString().replace(/[:.]/g, '-')}.json`;
      await rename(this.file, join(this.file, '..', name)).catch(() => {});
      this.setAside = { file: name, at: this.now().toISOString() };
      return [];
    }
  }
  /** L'utilisateur a vu que le registre illisible a été mis de côté : les créations reprennent. */
  acknowledge() {
    this.setAside = null;
  }
  #change(change) {
    const run = this.pending.then(async () => {
      const entries = await this.#read();
      const result = change(entries);
      await atomicJson(this.file, { version: 1, entries: entries.slice(-KEEP) });
      return result;
    });
    this.pending = run.catch(() => {});
    return run;
  }
  async entries() {
    await this.pending;
    return this.#read();
  }
  /** Une création qui part : sa ligne, avant même la réponse du service (une panne la compte quand même). */
  add(entry) {
    const line = {
      id: randomUUID(),
      at: this.now().toISOString(),
      state: 'sent',
      cost: null,
      ...entry,
    };
    return this.#change(entries => {
      entries.push(line);
      return line;
    });
  }
  /** Son issue : `state` ('done', 'failed', 'unknown', 'refused'), son coût réel, sa prise. */
  settle(id, change) {
    return this.#change(entries => {
      const line = entries.find(entry => entry.id === id);
      if (line) Object.assign(line, change, { settledAt: this.now().toISOString() });
      return line ?? null;
    });
  }
  /** Les totaux : `{ accounts: { compte: { today, week, month, ever } }, today, week, month, ever }`. */
  async totals() {
    const starts = periods(this.now()),
      zero = () => ({ today: 0, week: 0, month: 0, ever: 0 }),
      all = zero(),
      accounts = {};
    for (const entry of await this.entries()) {
      const spent = spentOf(entry),
        at = Date.parse(entry.at),
        sums = [all, (accounts[entry.account] ??= zero())];
      for (const sum of sums) {
        sum.ever += spent;
        if (at >= starts.month) sum.month += spent;
        if (at >= starts.week) sum.week += spent;
        if (at >= starts.today) sum.today += spent;
      }
    }
    return { ...all, accounts, ...(this.setAside ? { setAside: this.setAside } : {}) };
  }
}
