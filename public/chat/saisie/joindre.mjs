/**
 * Les images et les vidéos jointes à un message : leurs vignettes, leur « #ref », leur copie gardée au départ.
 */
import { isVideo } from '../../chat-videos.mjs';
import { suiviDesColles } from './colles.mjs';
import { dataBlob } from '../../images.mjs';
import { imageReference, taper, withoutReference, withReference } from '../../reference-tokens.mjs';
import { rememberCopy } from '../../session-copies.mjs';
import { vignette } from '../agrandir.mjs';

export function userContent(text, images) {
  return images.length
    ? [
        { type: 'text', text: text || 'Décris les images.' },
        ...images.map(image => ({
          type: 'image_url',
          ...imageReference(image),
          ...(image.url ? { image_url: { url: image.url } } : {}),
          ...(image.file ? { file: image.file, view: image.view } : {}),
        })),
      ]
    : text;
}

export function piecesJointes(axolithe) {
  const { $, state, node, icon, api, notice, prepareImages, updateControls, busyHere } = axolithe;
  const colles = suiviDesColles();
  /** « Retirer » : la pièce `index` de `state[liste]` quitte le message, son « #ref » aussi. Elle reste dans le projet. */
  function retirer(nom, liste, index, reference) {
    const bouton = node('button');
    bouton.type = 'button';
    bouton.setAttribute('aria-label', `Retirer ${nom}`);
    bouton.append(icon('close'));
    bouton.onclick = () => {
      state[liste].splice(index, 1);
      if (reference) unwriteReference(reference);
      renderAttachments();
      updateControls();
    };
    return bouton;
  }
  function renderAttachments() {
    $('attachments').replaceChildren();
    state.images.forEach((image, index) => {
      const box = node('div', 'attachment');
      const preview = node('img');
      preview.src = image.url || image.view;
      preview.alt = image.name;
      box.append(vignette(preview, { ref: image.ref, nom: image.name, original: image.view || image.url }));
      if (image.ref) box.append(node('span', 'attachment-badge', image.ref));
      box.append(retirer(image.name, 'images', index, image.ref));
      $('attachments').append(box);
    });
    state.videos.forEach((video, index) => {
      const box = node('div', 'attachment is-video'),
        resource = axolithe.assetsUI.resource(video.id);
      box.title = `${video.label} · ${video.name}`;
      if (resource?.previewUrl) {
        const preview = node('img');
        preview.src = resource.previewUrl;
        preview.alt = video.name;
        box.append(preview);
      }
      box.append(node('span', 'attachment-badge', '▶ ' + video.label));
      box.append(retirer(video.name, 'videos', index, video.label));
      $('attachments').append(box);
    });
  }
  /** « #ref3 » written in the message where the cursor is, or from `start` (the « #re » being typed). */
  function writeReference(label, start) {
    const box = $('prompt'),
      written = withReference(box.value, label, start ?? box.selectionStart ?? box.value.length, box.selectionEnd ?? undefined);
    taper(box, written.text, written.caret);
    // Écrit comme au clavier, il rouvrait la liste des références sous le « #ref » qu'elle vient d'écrire.
    axolithe.referencePicker.close();
    updateControls();
  }
  /** « #ref3 » taken out of the message with its attachment. */
  function unwriteReference(label) {
    const box = $('prompt');
    taper(box, withoutReference(box.value, label));
    updateControls();
  }
  /**
   * Images and videos dropped, pasted or chosen in the message box: each is kept as a reference of
   * the project, and « #ref3 » is written in the message. A video is named so; an image is shown to
   * the model in the message as well, when it can see (its projector of vision).
   */
  function addFiles(files) {
    // Un ajout à la fois, chacun à son tour : une capture collée pendant « Préparation des images… » se perdait sans un mot.
    return (state.ajout = (state.ajout ?? Promise.resolve()).then(() => joindre(files)).catch(error => notice(error.message)));
  }
  async function joindre(files) {
    if (!files.length) return;
    // Retenu, il le dit, comme le bouton « + » : déposé ou collé, le fichier disparaissait sans un mot.
    if (busyHere() && !state.studio?.proposing?.()) return notice('Joindre attend la fin de la réponse.');
    if (state.projectWorking || state.preparing || state.loadingHistory)
      return notice('Axolithe finit autre chose : joignez ce fichier dans un instant.');
    // (0.6.551) Joined while a proposal of Axolithe waits in the Studio: it is for the message that answers it.
    if (files.filter(file => !isVideo(file)).length + state.images.length > 64)
      return notice('Vous pouvez joindre 64 images au maximum par message.');
    state.preparing = true;
    updateControls();
    const project = state.projectId || 'inbox',
      images = [];
    // Effacé avant : ce qu'un fichier refusé dit reste à l'écran (effacé après, il disparaissait sans avoir été lu).
    notice('');
    try {
      for (const file of files) {
        const [reference] = await axolithe.assetsUI.importFiles([file], { project });
        if (!reference) continue;
        // Already joined to this message (the same file again, the same reference): nothing more.
        if (
          state.images.some(image => image.resource === reference.id) ||
          state.videos.some(video => video.id === reference.id) ||
          images.some(item => item.reference.id === reference.id)
        )
          continue;
        writeReference(reference.label);
        if (isVideo(file)) state.videos.push({ id: reference.id, label: reference.label, name: reference.name });
        else images.push({ file, reference });
      }
      if (images.length && axolithe.seesImages()) {
        const before = state.images.filter(image => !image.file);
        // (0.6.292) The images the history already keeps (a message taken back by « Modifier », a conversation
        // opened again) stay as they are, their file with them. Prepared again with the others, one whose copy was
        // not made yet refused the whole lot (« Utilisez une image locale… », the new image left out though its
        // « #ref » was written), and one that had its copy lost its original for it (`file`, `view`). Their copy is
        // made again when the message leaves, for the number of images it has then (fillCopies).
        const made = await prepareImages([...before, ...images.map(item => item.file)], {
            among: state.images.length + images.length,
          }),
          nommee = (next, ref, resource) => (ref ? { ...next, ref, resource } : next),
          refaites = new Map(before.map((image, i) => [image, nommee(made[i], image.ref, image.resource)])),
          kept = ({ url, ...image }) => image;
        // Les images jointes telles qu'elles sont maintenant : une retirée pendant la préparation ne revient pas, et n'en
        // laisse aucune prendre son nom (l'image retirée partait, l'ajoutée se perdait).
        state.images = [
          ...state.images.map(image => (image.file ? kept(image) : (refaites.get(image) ?? image))),
          ...images.map((item, i) => nommee(made[before.length + i], item.reference.label, item.reference.id)),
        ];
      }
    } catch (error) {
      notice(error.message || 'Ce fichier ne peut pas être lu.');
    } finally {
      state.preparing = false;
      renderAttachments();
      updateControls();
    }
  }
  /**
   * Stores each attached image as the user gave it, before it is sent: the conversation keeps
   * the original (shown on screen, passed to generation models) and the model gets the reduced
   * copy made when it was attached, held in memory for this session.
   */
  async function storeAttachments(images, conversationId) {
    const stored = [];
    for (const image of images) {
      if (image.file) {
        stored.push(image);
        continue;
      }
      // (0.6.291) Its copy read here, not fetched: the page may only ask its own server (« connect-src 'self' »),
      // and the browser refuses to fetch a « data: » address. An image of the draft taken back after « Redémarrer »,
      // an update or a new version has no file of its own any more: « Image jointe non enregistrée : Failed to
      // fetch », and its message never left.
      const blob = image.source || dataBlob(image.url);
      const result = await (
        await api('attachments', blob, {
          raw: true,
          headers: { 'Content-Type': blob.type || 'application/octet-stream', 'X-Conversation-Id': conversationId },
        })
      ).json();
      rememberCopy(conversationId, result.file, image.url);
      stored.push({ ...image, file: result.file, view: result.view });
    }
    return stored;
  }
  /** Les fichiers joints : « + », collés, tirés dans la saisie. */
  function ecouterLesFichiers() {
    // Images need the vision projector (checked when they are added); videos go to the library.
    $('attach').onclick = () => $('image-input').click();
    $('image-input').onchange = event => {
      const files = [...event.target.files];
      event.target.value = '';
      addFiles(files);
    };
    colles.ecouter($('prompt'));
    $('prompt').onpaste = event => {
      // Cells of Excel (a paragraph of Word) come with a picture of themselves: their text is what is pasted, the
      // picture is not joined as a reference in its place (0.6.331). A picture alone (a screenshot) still is.
      const files = event.clipboardData.getData('text/plain').trim() ? [] : [...event.clipboardData.files];
      if (files.length) {
        event.preventDefault();
        addFiles(files);
      }
    };
    /** Un texte tiré dans une saisie s'y pose, comme partout ; un fichier ou un lien lâché ne remplace pas la page. */
    const texteDansUneSaisie = event =>
      Boolean(event.target?.closest?.('textarea, input')) && !event.dataTransfer?.types?.includes('Files');
    $('chat-form').ondragover = event => {
      if (texteDansUneSaisie(event)) return;
      event.preventDefault();
      $('chat-form').classList.add('dragging');
    };
    $('chat-form').ondragleave = event => {
      if (!$('chat-form').contains(event.relatedTarget)) $('chat-form').classList.remove('dragging');
    };
    $('chat-form').ondrop = event => {
      if (texteDansUneSaisie(event)) return;
      event.preventDefault();
      $('chat-form').classList.remove('dragging');
      addFiles([...event.dataTransfer.files]);
    };
    for (const sorte of ['dragover', 'drop'])
      document.addEventListener(sorte, event => texteDansUneSaisie(event) || event.preventDefault());
  }
  return { addFiles, renderAttachments, writeReference, storeAttachments, ecouterLesFichiers, colles };
}
