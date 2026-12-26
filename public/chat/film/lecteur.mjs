/**
 * Un film que le lecteur d'Axolithe (take-player.mjs) conduit comme une seule vidéo : `duration`, `currentTime`, `paused`,
 * `ended`, `muted`, `play()`, `pause()`, et leurs événements. Dedans, ses plans à leur instant, ses images fixes, ses trous,
 * ses sons et leurs volumes, comme dans la bobine. Rien n'est lu avant le premier geste.
 */
import { noeud } from '../../composants/noeud.mjs';
import { ecranDuFilm } from './ecran.mjs';
import { volumes } from './volume.mjs';

/** La moitié d'une image à 24 par seconde : le plan est à son bout. */
const DEMI_IMAGE = 1 / 48;
/** Un son à plus de tant de sa place y est remis, en secondes ; il se lit un peu d'avance. */
const ECART = 0.35,
  AVANCE = 3;
/** Entre deux « où il en est », en millisecondes. */
const REDITE = 60;
/** Une page arrêtée un moment ne fait pas sauter le film, en secondes. */
const SAUT = 0.25;
/** Le lecteur coupe une durée au centième : celle du film n'y perd rien. */
const PLUS = 1e-6;

export class FilmALire extends EventTarget {
  #lire;
  #secondes;
  #film = null;
  #lecture = null;
  #tete = 0;
  #muet = false;
  #image = 0;
  #heure = 0;
  #dite = 0;
  #sons = new Map();
  #ecran = ecranDuFilm();
  #volumes = volumes();
  #cachee = () => document.hidden && this.pause();
  paused = true;
  ended = false;

  /** `lire()` : ses plans et ses sons (a-lire.mjs) ; `secondes` : sa durée, dite avant de le lire. */
  constructor({ lire, secondes }) {
    super();
    this.#lire = lire;
    this.#secondes = secondes;
  }
  /** Là où il se voit. */
  get ecran() {
    return this.#ecran.element;
  }
  get duration() {
    return this.#fin + PLUS;
  }
  get currentTime() {
    return this.#tete;
  }
  set currentTime(secondes) {
    this.#tete = Math.min(this.#fin, Math.max(0, secondes));
    this.ended = false;
    this.#redire(true);
    void this.#placer().catch(() => this.#dire('error'));
  }
  get muted() {
    return this.#muet;
  }
  set muted(oui) {
    this.#muet = oui;
    this.#dire('volumechange');
  }
  /** L'identifiant du plan qu'on voit ; '' avant qu'on y touche, et dans un trou. */
  get plan() {
    return this.#film && !this.ended ? (this.#planA(this.#tete)?.id ?? '') : '';
  }

  async play() {
    if (!this.paused) return;
    if (this.#tete >= this.#fin - DEMI_IMAGE) this.#tete = 0;
    Object.assign(this, { paused: false, ended: false });
    document.addEventListener('visibilitychange', this.#cachee);
    this.#dire('play');
    this.#volumes.reprendre();
    try {
      await this.#placer();
    } catch {
      this.pause();
      this.#dire('error');
    }
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    document.removeEventListener('visibilitychange', this.#cachee);
    this.#taire();
    this.#volumes.reposer();
    this.#dire('pause');
  }
  /** Hors de l'écran, ou changé : il revient au début et rend tout ce qu'il a lu. `secondes` : sa nouvelle durée. */
  rendre(secondes = this.#secondes) {
    this.pause();
    if (this.#image) cancelAnimationFrame(this.#image);
    this.#image = this.#tete = 0;
    this.#film = this.#lecture = null;
    this.#secondes = secondes;
    this.ended = false;
    this.#ecran.rendre();
    for (const son of this.#sons.values()) {
      son.removeAttribute('src');
      son.load();
    }
    this.#sons.clear();
    this.#volumes.fermer();
    this.#dire('emptied');
  }

  #dire(quoi) {
    this.dispatchEvent(new Event(quoi));
  }
  #redire(vite = false) {
    if (!vite && this.#heure - this.#dite < REDITE) return;
    this.#dite = this.#heure;
    this.#dire('timeupdate');
  }
  get #fin() {
    return this.#film?.secondes ?? this.#secondes;
  }
  #planA(secondes) {
    return this.#film.plans.find(plan => secondes >= plan.debut - PLUS && secondes < plan.fin - PLUS) ?? null;
  }
  /** Rien ne joue, l'image reste. */
  #taire() {
    this.#ecran.arreter();
    for (const son of this.#sons.values()) son.pause();
  }
  /** Lu au premier geste, puis mis là où est sa tête. */
  async #placer() {
    const lecture = (this.#lecture ??= this.#lire()),
      film = await lecture.catch(erreur => {
        if (this.#lecture === lecture) this.#lecture = null;
        throw erreur;
      });
    if (this.#lecture !== lecture) return;
    if (this.#film !== film) {
      this.#film = film;
      this.#dire('durationchange');
    }
    this.#ecran.ouvrir();
    const plan = this.#planA(this.#tete);
    if (plan?.genre === 'video' && plan.adresse) this.#ecran.tenir(plan).aller(plan.de + this.#tete - plan.debut);
    this.#tourner();
  }
  #tourner() {
    this.#image ||= requestAnimationFrame(heure => {
      this.#image = 0;
      const passe = Math.min(SAUT, Math.max(0, heure - (this.#heure || heure)) / 1000);
      this.#heure = heure;
      if (this.#avancer(passe)) this.#tourner();
      else this.#heure = 0;
    });
  }
  /** Une image de l'écran, `passe` secondes après la dernière. Vrai : il en faut une autre. */
  #avancer(passe) {
    const plan = this.#planA(this.#tete),
      filme = plan?.genre === 'video' && plan.adresse,
      relais = filme ? this.#ecran.tenir(plan) : null;
    if (relais?.video.error) {
      // Son fichier n'est plus là : un noir de sa durée.
      plan.adresse = '';
      return true;
    }
    if (relais && !relais.pret()) {
      // L'image d'avant reste devant, et tout l'attend.
      this.#taire();
      return true;
    }
    this.#ecran.montrer(plan?.adresse ? plan : null);
    if (this.paused) return false;
    const suivant = this.#film.plans.find(un => un.debut >= (plan?.fin ?? this.#tete) - PLUS && un.adresse);
    this.#tete = relais ? this.#suivre(plan, relais.video) : Math.min(plan?.fin ?? suivant?.debut ?? this.#fin, this.#tete + passe);
    this.#ecran.preparer(suivant);
    this.#jouerLesSons();
    if (this.#tete >= this.#fin - PLUS) return this.#finir();
    this.#redire();
    return true;
  }
  /** La vidéo mène : le film en est là où elle en est. */
  #suivre({ debut, fin, de, volume }, video) {
    this.#volumes.regler(video, this.#muet ? 0 : volume);
    if (video.paused && !video.ended) void video.play().catch(() => {});
    const ici = video.currentTime - de;
    return video.ended || ici >= fin - debut - DEMI_IMAGE ? fin : debut + Math.max(0, ici);
  }
  #jouerLesSons() {
    for (const { id, debut, fin, de, volume, adresse } of this.#film.sons) {
      const bientot = this.#tete >= debut - AVANCE && this.#tete < fin,
        ici = this.#tete >= debut && this.#tete < fin;
      if (bientot && !this.#sons.has(id)) this.#sons.set(id, noeud('audio', { src: adresse, preload: 'auto' }));
      const son = this.#sons.get(id);
      if (!son) continue;
      if (!ici) {
        son.pause();
        continue;
      }
      const place = de + this.#tete - debut;
      this.#volumes.regler(son, this.#muet ? 0 : volume);
      if (son.paused || Math.abs(son.currentTime - place) > ECART) son.currentTime = place;
      if (son.paused) void son.play().catch(() => {});
    }
  }
  #finir() {
    this.#tete = this.#fin;
    this.ended = true;
    this.pause();
    this.#dire('ended');
    return false;
  }
}
