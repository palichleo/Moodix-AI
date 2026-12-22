/** Ce que le lecteur d'un film joue : ses plans et ses sons, chacun à son instant, avec l'adresse de son fichier. */
import { montageSeconds, placed } from '../../montage-model.mjs';

const lu = async (api, adresse) => (await api(adresse)).json();

/** L'adresse de chaque son : une prise du projet, ou un fichier apporté de l'ordinateur. Absent, il ne se joue pas. */
async function lesSons(api, projet, sons) {
  const poses = sons.filter(son => son.source),
    apportes = poses.some(({ source }) => source.file) ? lu(api, `montage-sounds/${encodeURIComponent(projet)}`) : null,
    adresseDe = async ({ source }) => {
      if (source.file) return (await apportes).sounds.find(un => un.file === source.file)?.originalUrl;
      const prise = await lu(api, `gallery/${encodeURIComponent(source.conversationId)}/${encodeURIComponent(source.runId)}`);
      return prise.outputs?.[source.output ?? 0]?.originalUrl;
    };
  const lus = await Promise.all(
    poses.map(async son => {
      const adresse = await adresseDe(son).catch(() => '');
      return { id: son.id, debut: son.at, fin: son.at + son.to - son.from, de: son.from, volume: son.volume ?? 1, adresse };
    }),
  );
  return lus.filter(son => son.adresse);
}

/**
 * `vue` : celle du film (`GET /api/film`), qui sait où est la prise de chaque plan. Rend `{ secondes, plans, sons }` ; un plan :
 * `{ id, genre: 'video' | 'image', debut, fin, de, volume, remplir, adresse }`, en secondes dans le film et dans sa prise.
 */
export async function filmALire(api, { projet, id, plans }) {
  const bobine = placed(await lu(api, `montages/${encodeURIComponent(projet)}/${encodeURIComponent(id)}`)),
    prises = new Map(plans.map(plan => [plan.id, plan.prise]));
  return {
    secondes: montageSeconds(bobine),
    plans: bobine.plans.map(({ id: plan, kind, at, from, to, volume = 1, frame }) => ({
      id: plan,
      genre: kind,
      debut: at,
      fin: at + to - from,
      de: from,
      volume,
      remplir: frame === 'fill',
      adresse: prises.get(plan)?.adresse ?? '',
    })),
    sons: await lesSons(api, projet, bobine.sounds ?? []),
  };
}
