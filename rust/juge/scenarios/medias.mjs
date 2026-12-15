// Les médias (étape 7) : les refus des archives, des exports et des adresses signées, les sons importés (aucun).
const id = '55555555-5555-4555-8555-555555555555';
export default {
  nom: 'medias',
  preparation: 'vide',
  etapes: [
    { methode: 'POST', chemin: '/api/takes/zip', corps: { takes: [] } },
    { chemin: '/api/montage-sounds/inbox' },
    { chemin: '/api/montages/autoexport?id=pas-une-bobine' },
    { methode: 'POST', chemin: '/api/montages/autoexport', corps: { id: 'pas-une-bobine' } },
    { methode: 'POST', chemin: '/api/gallery/thumbnail-colors', corps: { index: 0, colors: 'rouge' } },
    { nom: 'vignette, mauvaise clé', chemin: `/media/thumbs/${id}/${id}/0?key=00`, sansCle: true },
    { nom: 'film, sans clé', chemin: `/media/films/${id}/${id}/0`, sansCle: true },
  ],
};
