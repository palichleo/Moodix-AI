import { appSources } from './lib/app-sources.mjs';
import { Projects, projectId } from './lib/projects.mjs';
import { globalContext } from './lib/global-context.mjs';
import { ModelLibrary, llmSettings, memoryOf, modelFolderName, modelId } from './lib/models.mjs';
import { llmFacts } from './lib/llm-facts.mjs';
import { LlmAdvice } from './lib/llm-advice.mjs';
import {
  Resources,
  capableResourceTool,
  refsToIds,
  resourceCatalogPrompt,
  localResourceTool,
  resourceReadIds,
} from './lib/resources.mjs';
import { citedAsked, citedImages, citedMessage, citedSaid, citedUnused, citedNumbers } from './lib/cited-resources.mjs';
import { briefMissing, cardBrief, seenBefore, studioBrief } from './lib/video-brief.mjs';
import { questionFor } from './lib/proposal-question.mjs';
import { shortTitle, titleRequest } from './lib/conversation-title.mjs';
import { CAPABLE, CAPABLE_CARD, CAPABLE_STUDIO, capableMessages, localResults, screenOf, takesContext, wordingOf } from './lib/model-wording.mjs';
import { LISTED, listedSources } from './lib/listed-takes.mjs';
import { MARK_TOOL, hasMark, markRequest, markToolFor, markedTakes, markedText, marksAsked } from './lib/marked-takes.mjs';
import { stampRecord } from './lib/media-info.mjs';
import { SEEN_NOTE, joinedDigests, unseenResources } from './lib/seen-resources.mjs';
import { askedSince, characterOf, characterPrompt, lastReplacement, withScenePrompt } from './lib/scene-prompt.mjs';
import { pictureOf, planPrompt } from './lib/plan-prompt.mjs';
import { arrangePlan } from './lib/arrange.mjs';
import { passedImages, thinNote } from './lib/thin-prompt.mjs';
import { capableOutputTool, outputToolFor, readOutput, takesToRead } from './lib/output-tools.mjs';
import { FILM_REQUEST, FILM_TOOL, asksForReel, filmRequest, filmToolFor, lastAsked } from './lib/film-tool.mjs';
import { imagesAsked, withImagesAsked, withoutExtraImages } from './lib/images-asked.mjs';
import { CHOICE_TOOL, REMARKS_TOOL, takeToolRequest, takeToolsFor } from './lib/remarks-tool.mjs';
import { FILM_NOTE } from './lib/tool-catalog.mjs';
import { withChosenDefault, withoutUnnamedWorkflow } from './lib/unnamed-workflow.mjs';
import { refusedCall } from './lib/refused-call.mjs';
import { sendResourceMedia } from './lib/resource-media.mjs';
import { GUIDE_MOST_BYTES, Maquette } from './lib/maquette.mjs';
import { generatedFile } from './lib/generated-media.mjs';
import { objectPicture } from './lib/generated-media.mjs';
import { countContext } from './lib/context-count.mjs';
import { cardState, engineBuild, localRequest, memoryState } from './lib/llm-profiles.mjs';
import http from 'node:http';
import { compactSession } from './public/update-ui.mjs';
import { checkForUpdates } from './lib/updates.mjs';
import { componentVersions, runVersion } from './lib/components.mjs';
import { prepareUpdate, launchInstaller, pruneInstalls } from './lib/update-install.mjs';
import { atomicFile, atomicJson } from './lib/update-files.mjs';
import { updateSession, keptUpdateSession } from './lib/update-session.mjs';
import { randomBytes, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { AUTOMATIC_REASONS, History, MAX_CONVERSATION_MESSAGES, TRASH_DAYS, TRASH_DAYS_MS } from './lib/history.mjs';
import { HistoryJournal } from './lib/history-journal.mjs';
import { chooseLocalFile, isFileKind } from './lib/file-picker.mjs';
import { ERASED_SAID, Gallery, marksOf } from './lib/gallery.mjs';
import { MediaEraser } from './lib/erase-media.mjs';
import { Thumbnails, thumbnailColors } from './lib/thumbnails.mjs';
import { ToolRuntime, chatImageUrls, collectToolCalls, firstWholeCall, unreadAnswer } from './lib/tool-runtime.mjs';
import { roomSettings } from './public/room.mjs';
import { gpuChoices } from './public/graphics-cards.mjs';
import { GpuPlanner, apart } from './lib/gpu-devices.mjs';
import { WATERMARKS, watermarkSetting } from './public/watermark.mjs';
import { nativeFields, uniqueCallIds } from './lib/native-messages.mjs';
import { readSSE } from './public/stream.mjs';
import { Engine, defaults, nativeEnvironment, normalizeConfig, placedKey, problem } from './lib/engine.mjs';
import { ChatModel, estimateContext, listModels, testConnection } from './lib/chat-model.mjs';
import { PRESETS, RemoteModels, apiKey, connectionOf, hostOf } from './lib/remote-models.mjs';
import { ChatGPTAccount } from './lib/chatgpt.mjs';
import { OpenRouterSignIn, openRouterModels } from './lib/openrouter.mjs';
import { CLAUDE_DEFAULT, ClaudeAccess } from './lib/claude.mjs';
import { relocate } from './lib/relocate.mjs';
import { GenerationService, generationConfig } from './lib/generation-service.mjs';
import { setupView } from './lib/first-launch.mjs';
import { SystemLive } from './lib/system-live.mjs';
import { generatedMedia } from './lib/generated-media.mjs';
import { waveLevels } from './lib/wave-levels.mjs';
import { ZIP_FILES, ZIP_LIMIT, sendZip, zipLength, zipNames } from './lib/takes-zip.mjs';
import { outputPresence } from './lib/output-presence.mjs';
import { ProgressHistory } from './lib/generation-progress.mjs';
import { StudioPresets } from './lib/studio-presets.mjs';
import { Montages, soundFilesOf, validateMontage } from './lib/montages.mjs';
import { MontageSounds } from './lib/montage-sounds.mjs';
import { Distribution, keepPicture } from './lib/distribution.mjs';
import { takeSeconds } from './public/take-length.mjs';
import { exportMontage, exportTakes, takeFiles } from './lib/montage-export.mjs';
import { ReelExports, cpuEncoder, enginePython, galleryTakes } from './lib/reel-export.mjs';
import { STUDIO_ID, STUDIO_VERBS, enrichedPrompt, enrichMessages } from './lib/studio.mjs';
import { LlamaBuilds } from './lib/llama-builds.mjs';
import { Dictation, MAX_BYTES as DICTATION_BYTES } from './lib/dictation.mjs';
import { Voice } from './lib/voice.mjs';
import { voiceAction, voiceRequest } from './lib/voice-routes.mjs';
import { DesktopShortcut } from './lib/desktop-shortcut.mjs';
import { Takes, callsByNumber, numbered, takesToOutputs } from './lib/takes.mjs';
// (0.6.671, cloud-moteur) La table des modèles, leurs défauts, Moodix AI adaptatif, les créations CLOUD.
import { ModelChoices } from './lib/model-choices.mjs';
import { ModelDirector } from './lib/model-director.mjs';
import { modelRoutes } from './lib/model-routes.mjs';
import { CloudCreations } from './lib/cloud/creations.mjs';
// (0.6.681) Paramètres › Modèles : la licence de chaque modèle, sur sa page.
import { licensesByWorkflow } from './lib/model-license-list.mjs';
import { openFolder } from './lib/open-folder.mjs';
import { studioCloud, withCloud } from './lib/studio-cloud.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const maxBody = 20 * 1024 * 1024;
// (0.6.589) The inputs of the Studio the wand may show to the chat model (« Enrichissement intelligent »).
const INPUT_ROLES = new Set(['source', 'start_image', 'end_image', 'reference']);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  // The small logo (claude_design/maquettes/logo.md, Éclipse): its fallback, its icon for a phone's home
  // screen and a large one.
  ['/favicon.ico', ['favicon.ico', 'image/x-icon']],
  ['/apple-touch-icon.png', ['apple-touch-icon.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']],
  ['/assets/watermark-eclipse.svg', ['assets/watermark-eclipse.svg', 'image/svg+xml']],
  ['/assets/watermark-eclipse-nom.svg', ['assets/watermark-eclipse-nom.svg', 'image/svg+xml']],
  ['/update-ui.mjs', ['update-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/boot-guard.js', ['boot-guard.js', 'text/javascript; charset=utf-8']],
  ['/project-navigation.mjs', ['project-navigation.mjs', 'text/javascript; charset=utf-8']],
  ['/thread-panel.mjs', ['thread-panel.mjs', 'text/javascript; charset=utf-8']],
  ['/library.mjs', ['library.mjs', 'text/javascript; charset=utf-8']],
  ['/take-delete.mjs', ['take-delete.mjs', 'text/javascript; charset=utf-8']],
  ['/reference-tokens.mjs', ['reference-tokens.mjs', 'text/javascript; charset=utf-8']],
  ['/reference-picker.mjs', ['reference-picker.mjs', 'text/javascript; charset=utf-8']],
  ['/cited-takes.mjs', ['cited-takes.mjs', 'text/javascript; charset=utf-8']],
  ['/contact-sheet.mjs', ['contact-sheet.mjs', 'text/javascript; charset=utf-8']],
  ['/unexpected-errors.mjs', ['unexpected-errors.mjs', 'text/javascript; charset=utf-8']],
  ['/moodix.css', ['moodix.css', 'text/css; charset=utf-8']],
  ['/distribution.css', ['distribution.css', 'text/css; charset=utf-8']],
  ['/distribution.mjs', ['distribution.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.723) The line « Voix » of the sheet of a character.
  ['/cast-voice.mjs', ['cast-voice.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.783) The links that leave Moodix, opened by the server in the window of Moodix.
  ['/external-links.mjs', ['external-links.mjs', 'text/javascript; charset=utf-8']],
  // « Salle obscure » (0.6.0): the room behind the page, its two fonts, the tile of its dithering.
  ['/room.mjs', ['room.mjs', 'text/javascript; charset=utf-8']],
  ['/fonts/Gloock-latin.woff2', ['fonts/Gloock-latin.woff2', 'font/woff2']],
  ['/fonts/Gloock-latin-ext.woff2', ['fonts/Gloock-latin-ext.woff2', 'font/woff2']],
  ['/fonts/Jost-latin.woff2', ['fonts/Jost-latin.woff2', 'font/woff2']],
  ['/fonts/Jost-latin-ext.woff2', ['fonts/Jost-latin-ext.woff2', 'font/woff2']],
  ['/assets/tramage-64.png', ['assets/tramage-64.png', 'image/png']],
  ['/fonts/JetBrainsMono-Variable.ttf', ['fonts/JetBrainsMono-Variable.ttf', 'font/ttf']],
  ['/studio-explain.mjs', ['studio-explain.mjs', 'text/javascript; charset=utf-8']],
  ['/montage.mjs', ['montage.mjs', 'text/javascript; charset=utf-8']],
  ['/montage-model.mjs', ['montage-model.mjs', 'text/javascript; charset=utf-8']],
  ['/distribution-model.mjs', ['distribution-model.mjs', 'text/javascript; charset=utf-8']],
  ['/montage-arrange.mjs', ['montage-arrange.mjs', 'text/javascript; charset=utf-8']],
  ['/take-length.mjs', ['take-length.mjs', 'text/javascript; charset=utf-8']],
  ['/settings-search.mjs', ['settings-search.mjs', 'text/javascript; charset=utf-8']],
  ['/settings-tabs.mjs', ['settings-tabs.mjs', 'text/javascript; charset=utf-8']],
  ['/settings-pages.mjs', ['settings-pages.mjs', 'text/javascript; charset=utf-8']],
  ['/cloud-spending.mjs', ['cloud-spending.mjs', 'text/javascript; charset=utf-8']],
  ['/cloud-settings.mjs', ['cloud-settings.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.656, 0.6.659) Paramètres › Moodix AI: the lines of « Vos LLM », Ajouter un LLM.
  ['/llm-lines.mjs', ['llm-lines.mjs', 'text/javascript; charset=utf-8']],
  ['/llm-add.mjs', ['llm-add.mjs', 'text/javascript; charset=utf-8']],
  ['/room-pieces.mjs', ['room-pieces.mjs', 'text/javascript; charset=utf-8']],
  ['/computer-live.mjs', ['computer-live.mjs', 'text/javascript; charset=utf-8']],
  // Paramètres › Application › Cartes graphiques: the reckoning, and the block on the page.
  ['/graphics-cards.mjs', ['graphics-cards.mjs', 'text/javascript; charset=utf-8']],
  ['/graphics-cards-ui.mjs', ['graphics-cards-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/watermark.mjs', ['watermark.mjs', 'text/javascript; charset=utf-8']],
  ['/help-tips.mjs', ['help-tips.mjs', 'text/javascript; charset=utf-8']],
  ['/generation-ui.mjs', ['generation-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/generation-time.mjs', ['generation-time.mjs', 'text/javascript; charset=utf-8']],
  ['/work-miniature.mjs', ['work-miniature.mjs', 'text/javascript; charset=utf-8']],
  ['/take-recovery.mjs', ['take-recovery.mjs', 'text/javascript; charset=utf-8']],
  // (Réécriture en Rust) The turns led by the Rust server: served here too, the page imports them (unused here).
  ['/fil.mjs', ['fil.mjs', 'text/javascript; charset=utf-8']],
  ['/tours.mjs', ['tours.mjs', 'text/javascript; charset=utf-8']],
  // The takes no message of their conversation shows any more (0.6.99).
  ['/detached-takes.mjs', ['detached-takes.mjs', 'text/javascript; charset=utf-8']],
  ['/assets-ui.mjs', ['assets-ui.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.611) The window of a take: its scene, its light, the lines of its panel.
  ['/media-window.mjs', ['media-window.mjs', 'text/javascript; charset=utf-8']],
  ['/media-light.mjs', ['media-light.mjs', 'text/javascript; charset=utf-8']],
  ['/media-details.mjs', ['media-details.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.612) Why a take cannot be made again (« Refaire »), the same words on its button and from the server.
  ['/take-remake.mjs', ['take-remake.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.841) The tile of a take, the same in the Archives and in the Prises of the Studio, and its marks.
  ['/take-tile.mjs', ['take-tile.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.928) The bar of the takes chosen, the same in the Archives and in the Prises of the Studio.
  ['/take-choice.mjs', ['take-choice.mjs', 'text/javascript; charset=utf-8']],
  ['/take-scene.mjs', ['take-scene.mjs', 'text/javascript; charset=utf-8']],
  ['/resource-preparation.mjs', ['resource-preparation.mjs', 'text/javascript; charset=utf-8']],
  ['/copy.mjs', ['copy.mjs', 'text/javascript; charset=utf-8']],
  ['/thumbnails.mjs', ['thumbnails.mjs', 'text/javascript; charset=utf-8']],
  ['/live-preview.mjs', ['live-preview.mjs', 'text/javascript; charset=utf-8']],
  ['/interface-settings.mjs', ['interface-settings.mjs', 'text/javascript; charset=utf-8']],
  ['/take-flux.mjs', ['take-flux.mjs', 'text/javascript; charset=utf-8']],
  ['/take-player.mjs', ['take-player.mjs', 'text/javascript; charset=utf-8']],
  ['/first-launch.mjs', ['first-launch.mjs', 'text/javascript; charset=utf-8']],
  ['/missing-file.mjs', ['missing-file.mjs', 'text/javascript; charset=utf-8']],
  ['/model-licenses.mjs', ['model-licenses.mjs', 'text/javascript; charset=utf-8']],
  ['/models-page.mjs', ['models-page.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.481) The sections of the page « Modèles ».
  ['/model-sections.mjs', ['model-sections.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.680) Paramètres › Modèles: the table of the usages, and the page of a model.
  ['/models-table.mjs', ['models-table.mjs', 'text/javascript; charset=utf-8']],
  ['/models-ui.mjs', ['models-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/glass-menu.mjs', ['glass-menu.mjs', 'text/javascript; charset=utf-8']],
  ['/reflection.mjs', ['reflection.mjs', 'text/javascript; charset=utf-8']],
  ['/media-info.mjs', ['media-info.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.527) What a take of an object in 3D is, and what it may not do.
  ['/objects.mjs', ['objects.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.528) The viewer of an object in 3D, in the window of its take.
  ['/object-viewer.mjs', ['object-viewer.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.548) The grey maquette of a video (lib/maquette.mjs), drawn with three.js 0.170.0 (MIT, THIRD_PARTY_NOTICES).
  ['/maquette.mjs', ['maquette.mjs', 'text/javascript; charset=utf-8']],
  ['/vendor/three.module.min.js', ['vendor/three.module.min.js', 'text/javascript; charset=utf-8']],
  ['/transcript.mjs', ['transcript.mjs', 'text/javascript; charset=utf-8']],
  ['/settings-guard.mjs', ['settings-guard.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.800) The settings save themselves.
  ['/settings-autosave.mjs', ['settings-autosave.mjs', 'text/javascript; charset=utf-8']],
  ['/context-meter.mjs', ['context-meter.mjs', 'text/javascript; charset=utf-8']],
  ['/stream.mjs', ['stream.mjs', 'text/javascript; charset=utf-8']],
  ['/model-ready.mjs', ['model-ready.mjs', 'text/javascript; charset=utf-8']],
  ['/remote-llm-ui.mjs', ['remote-llm-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/model-choice.mjs', ['model-choice.mjs', 'text/javascript; charset=utf-8']],
  ['/prompt-examples.mjs', ['prompt-examples.mjs', 'text/javascript; charset=utf-8']],
  ['/image-series.mjs', ['image-series.mjs', 'text/javascript; charset=utf-8']],
  ['/images.mjs', ['images.mjs', 'text/javascript; charset=utf-8']],
  ['/video-plan.mjs', ['video-plan.mjs', 'text/javascript; charset=utf-8']],
  ['/film-card.mjs', ['film-card.mjs', 'text/javascript; charset=utf-8']],
  ['/pieces.mjs', ['pieces.mjs', 'text/javascript; charset=utf-8']],
  ['/camera.mjs', ['camera.mjs', 'text/javascript; charset=utf-8']],
  ['/camera-orbit.mjs', ['camera-orbit.mjs', 'text/javascript; charset=utf-8']],
  ['/conversation-corner.mjs', ['conversation-corner.mjs', 'text/javascript; charset=utf-8']],
  ['/compris.mjs', ['compris.mjs', 'text/javascript; charset=utf-8']],
  ['/camera-gesture.mjs', ['camera-gesture.mjs', 'text/javascript; charset=utf-8']],
  ['/formats.mjs', ['formats.mjs', 'text/javascript; charset=utf-8']],
  ['/polar-shape.mjs', ['polar-shape.mjs', 'text/javascript; charset=utf-8']],
  ['/output-actions.mjs', ['output-actions.mjs', 'text/javascript; charset=utf-8']],
  ['/chat-videos.mjs', ['chat-videos.mjs', 'text/javascript; charset=utf-8']],
  ['/studio.mjs', ['studio.mjs', 'text/javascript; charset=utf-8']],
  ['/studio-queue.mjs', ['studio-queue.mjs', 'text/javascript; charset=utf-8']],
  ['/studio-cloud.mjs', ['studio-cloud.mjs', 'text/javascript; charset=utf-8']],
  ['/image-compare.mjs', ['image-compare.mjs', 'text/javascript; charset=utf-8']],
  ['/session-copies.mjs', ['session-copies.mjs', 'text/javascript; charset=utf-8']],
  ['/generation-runtime.mjs', ['generation-runtime.mjs', 'text/javascript; charset=utf-8']],
  ['/native-workflow-ui.mjs', ['native-workflow-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/setting-names.mjs', ['setting-names.mjs', 'text/javascript; charset=utf-8']],
  ['/settings-controls.mjs', ['settings-controls.mjs', 'text/javascript; charset=utf-8']],
  ['/markdown.mjs', ['markdown.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.477) The boxes of a MOSS Image layout, the editor that places them in the frame of the Studio, and the eye
  // that shows a take with what its model received.
  ['/layout-boxes.mjs', ['layout-boxes.mjs', 'text/javascript; charset=utf-8']],
  ['/layout-editor.mjs', ['layout-editor.mjs', 'text/javascript; charset=utf-8']],
  ['/take-eye.mjs', ['take-eye.mjs', 'text/javascript; charset=utf-8']],
  // (0.6.452) The dictation: its button and its strip, and the sound of the microphone (an AudioWorklet).
  ['/dictation.mjs', ['dictation.mjs', 'text/javascript; charset=utf-8']],
  ['/dictation-worklet.mjs', ['dictation-worklet.mjs', 'text/javascript; charset=utf-8']],
  ['/dictation-settings.mjs', ['dictation-settings.mjs', 'text/javascript; charset=utf-8']],
]);

// (0.6.400) A part of an address, read as it was written. One badly written (« %E0 ») is refused: it was an
// unexpected error of the server (« Erreur locale inattendue », 500).
const decoded = text => {
  try {
    return decodeURIComponent(text);
  } catch {
    throw problem('Adresse invalide.');
  }
};

async function jsonBody(req, limit = maxBody) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
    throw problem('Le format JSON est attendu.', 415);
  // (0.6.399) The limit of this request, said as it is: « 20 Mo » was written for all of them, and the copy
  // of a session kept for an update has 40.
  const most = `La requête dépasse ${Math.round(limit / 1024 / 1024)} Mo.`;
  if (Number(req.headers['content-length'] || 0) > limit)
    throw problem(`${most} Réduisez le nombre d’images ou commencez une nouvelle conversation.`, 413);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw problem(most, 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw problem('Le JSON reçu est invalide.');
  }
}

/**
 * A request for a remote model that does not see images: the images of the conversation said in
 * words in their place. Refused, every turn of a conversation that once had an image would fail.
 */
function withoutImages(input) {
  if (!Array.isArray(input?.messages)) return input;
  const said = { type: 'text', text: '[Image jointe non montrée : ce modèle ne voit pas les images.]' };
  return {
    ...input,
    messages: input.messages.map(message =>
      Array.isArray(message?.content) && message.content.some(part => part?.type === 'image_url')
        ? { ...message, content: message.content.map(part => (part?.type === 'image_url' ? said : part)) }
        : message,
    ),
  };
}

function chatPayload(input, vision, maxOutputTokens, countOnly = false) {
  if (
    !input ||
    !Array.isArray(input.messages) ||
    !input.messages.length ||
    input.messages.length > MAX_CONVERSATION_MESSAGES
  )
    throw problem(
      `La conversation doit contenir entre 1 et ${MAX_CONVERSATION_MESSAGES} messages. Commencez une nouvelle conversation si nécessaire.`,
    );
  const messages = input.messages.map((message, index) => {
    if (
      !message ||
      !['system', 'user', 'assistant', 'tool'].includes(message.role) ||
      (message.role === 'system' && index !== 0)
    )
      throw problem('Rôle de message invalide.');
    let content = message.content;
    if (typeof content === 'string') {
      if (content.length > 200000) throw problem('Un message est trop long.');
    } else if (Array.isArray(content) && content.length > 0 && content.length <= 65 && message.role === 'user') {
      let imageCount = 0;
      content = content.map(part => {
        if (part?.type === 'text' && typeof part.text === 'string' && part.text.length <= 200000)
          return { type: 'text', text: part.text };
        if (part?.type !== 'image_url' || !vision)
          throw problem('Pour envoyer une image, charge le projecteur de vision avec le modèle.');
        if (++imageCount > 64) throw problem('Un message peut contenir au maximum 64 images.');
        const url = part.image_url?.url;
        if (typeof url !== 'string' || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(url))
          throw problem('Seules les images PNG/JPEG locales sont acceptées.');
        const comma = url.indexOf(',');
        const bytes = Buffer.from(url.slice(comma + 1), 'base64');
        if (bytes.length > 5 * 1024 * 1024) throw problem('Une image préparée dépasse 5 Mo.');
        const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
        if (
          (!png && !jpeg) ||
          (url.startsWith('data:image/png') && !png) ||
          (url.startsWith('data:image/jpeg') && !jpeg)
        )
          throw problem('Le contenu d’une image est invalide.');
        return { type: 'image_url', image_url: { url } };
      });
    } else throw problem('Contenu de message invalide.');
    const result = { role: message.role, content, ...nativeFields(message) };
    if (message.role === 'assistant' && typeof message.reasoning_content === 'string') {
      if (message.reasoning_content.length > 200000)
        throw problem('Le raisonnement conservé est trop long. Commencez une nouvelle conversation.');
      result.reasoning_content = message.reasoning_content;
    }
    return result;
  });
  const unresolved = new Set();
  for (const message of messages) {
    if (message.tool_calls) {
      if (unresolved.size) throw problem('Résultat d’outil manquant.');
      for (const call of message.tool_calls) unresolved.add(call.id);
    } else if (message.role === 'tool') {
      if (!unresolved.delete(message.tool_call_id)) throw problem('Résultat d’outil sans appel correspondant.');
    } else if (unresolved.size) throw problem('Résultat d’outil manquant.');
  }
  if (unresolved.size) throw problem('Résultat d’outil manquant.');
  const last = messages.at(-1);
  if (
    !countOnly &&
    (!['user', 'tool'].includes(last.role) || (typeof last.content === 'string' && !last.content.trim()))
  )
    throw problem('Écrivez un message ou joignez une image.');
  return {
    model: 'local',
    // (0.6.297) Every call under an identifier of its own for the model (lib/native-messages.mjs): two of one
    // identifier, both followed by their result, pass the check above, and Claude refuses them.
    messages: uniqueCallIds(messages),
    stream: true,
    stream_options: { include_usage: true },
    temperature: 0.7,
    top_p: 0.95,
    top_k: 20,
    max_tokens: maxOutputTokens,
    reasoning_format: 'deepseek',
    chat_template_kwargs: { enable_thinking: input.thinking !== false },
  };
}

/** 32 random bytes kept in a file of their own: drawn the first time, then read again. */
async function keptSecret(path) {
  try {
    const bytes = await readFile(path);
    if (bytes.length === 32) return bytes;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const bytes = randomBytes(32);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes, { mode: 0o600 });
  return bytes;
}

/** (0.6.871) How often the bins are looked at while Moodix stays open (purgeBins). */
const BINS_EVERY_MS = 6 * 60 * 60 * 1000;

export async function createApplication({
  port = 8787,
  dataDir = join(root, 'data'),
  publicDir = join(root, 'public'),
  modelsDir = join(root, 'models'),
  historyDir = dataDir === join(root, 'data') ? join(root, 'history') : join(dataDir, 'history'),
  workflowDir = dataDir === join(root, 'data') ? join(root, 'workflow') : join(dataDir, 'workflow'),
  // Workflows shipped with Atelier (replaced by updates); tests start without them.
  builtinWorkflowDir = dataDir === join(root, 'data') ? join(root, 'runner', 'workflows') : null,
  outputDir = dataDir === join(root, 'data') ? join(root, 'output') : join(dataDir, 'output'),
  generationWorker,
  spawnProcess,
  // Whether the local chat model is asked to name a conversation (/api/history/title): 'gpu', when
  // it runs on the card; true, always; false, never. Measured (17/11, RTX 4070 SUPER, a 9B model
  // with its projector, a prompt of 12 786 tokens): the request beside the conversation takes
  // 0.45 s, and the next message reads 188 tokens in 0.11 s, as without it — llama.cpp keeps the
  // prompt of the conversation aside and takes it back. Were it lost, that prompt would be read
  // again once (3.4 s on that card; far longer on a processor alone, hence 'gpu').
  localTitles = 'gpu',
  filePicker = chooseLocalFile,
  updateChecker = null,
  updateInstaller = null,
  managed = false,
  // Starts the launcher again (POST /api/relaunch); tests pass their own.
  launcher = startLauncher,
  // The official builds of llama.cpp (lib/llama-builds.mjs); tests pass their own.
  llamaBuilds: givenLlamaBuilds = null,
  // (0.6.451) The dictation (lib/dictation.mjs); tests pass their own.
  dictation: givenDictation = null,
  // (0.6.660) « Conseillé pour votre carte » (lib/llm-advice.mjs); tests pass their own.
  llmAdvice: givenLlmAdvice = null,
  // (0.6.720) The voice (lib/voice.mjs); tests pass their own.
  voice: givenVoice = null,
  // (0.6.459) What reads the film of a take for the timeline of the Bobine (lib/take-film.mjs); tests pass their own.
  takeFilm: givenTakeFilm = null,
  // (0.6.517) What writes a sound brought from the computer for a bobine (lib/montage-sounds.mjs); tests pass
  // their own.
  importSound: givenImportSound = null,
  // (« Exporter tout seul ») What writes the files a bobine keeps by itself (lib/reel-export.mjs, cpuEncoder); tests
  // pass their own.
  reelEncode: givenReelEncode = null,
  // (0.6.570) The shortcut of Moodix on the Desktop (lib/desktop-shortcut.mjs); tests pass their own.
  desktopShortcut: givenDesktopShortcut = null,
  // (Cartes graphiques) The NVIDIA cards of this computer (lib/system-live.mjs, readCards); tests pass their own.
  readGpus = null,
  // A generation call with a two-line prompt is sent back once (lib/thin-prompt.mjs).
  fullPrompts = true,
  currentSources = appSources,
  controlTimeoutMs = 15000,
  controlHeartbeatMs = 10000,
  controlReconnectMs = 2000,
  chatHeartbeatMs = 10000,
  // How long the chat model may take to enrich a prompt for the Studio.
  enrichTimeoutMs = 90000,
  // Opens a page in the browser of the system (the sign-in of ChatGPT); tests pass their own.
  openUrl = url => openBrowser(url, { report: () => {} }),
  // « Continuer avec ChatGPT » (lib/chatgpt.mjs); tests pass one that talks to their own server.
  chatgpt: givenChatGPT = null,
  // « Se connecter à OpenRouter » (lib/openrouter.mjs): where its pages are; tests pass their own server.
  openrouter: openrouterOptions = {},
  // Claude (lib/claude.mjs): where its API is, how its library loads; tests pass their own.
  claude: claudeOptions = {},
  // (0.6.674, cloud-moteur) Les créations CLOUD (lib/cloud/creations.mjs) : où sont les services, à quel rythme
  // les relire ; les tests y mettent leurs faux serveurs.
  cloud: cloudOptions = {},
} = {}) {
  // Keep HTML, scripts and styles paired with this running backend until restart.
  const frontend = new Map(
    await Promise.all(
      [...staticFiles].map(async ([path, [file, mime]]) => [
        path,
        { contents: await readFile(join(publicDir, file)), mime },
      ]),
    ),
  );
  const sources = await appSources(root);
  await mkdir(dataDir, { recursive: true });
  const { version: applicationVersion } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  let applyingUpdate = false,
    installState = { state: 'idle', error: '' };
  let installTask = Promise.resolve(),
    installHandle = null;
  const installController = new AbortController();
  const configPath = join(dataDir, 'config.json');
  // (0.6.656) The LLMs are searched as before, and in the folder LLMs of the folder of the models chosen as well.
  const models = new ModelLibrary(join(dataDir, 'models.json'), modelsDir, {
    extra: () => [join(generation.modelsDir(), 'LLMs')],
  });
  let config = { ...defaults };
  let configWarning = '';
  try {
    config = normalizeConfig(JSON.parse(await readFile(configPath, 'utf8')));
    const moved = {
      ...config,
      modelPath: relocate(config.modelPath, root),
      projectorPath: relocate(config.projectorPath, root),
    };
    if (moved.modelPath !== config.modelPath || moved.projectorPath !== config.projectorPath) {
      config = moved;
      await atomicJson(configPath, config);
    }
  } catch (error) {
    if (error.code !== 'ENOENT')
      configWarning = 'La configuration enregistrée est illisible. Renseigne à nouveau les chemins.';
  }
  const instructionsPath = join(dataDir, 'global-context.json');
  let instructions = '';
  try {
    const bytes = await readFile(instructionsPath);
    if (bytes.length > 100000) throw Error('too large');
    instructions = globalContext(JSON.parse(bytes).instructions);
  } catch (error) {
    if (error.code !== 'ENOENT') configWarning = 'Les consignes globales enregistrées sont illisibles.';
  }
  const preferencesPath = join(dataDir, 'preferences.json');
  const SETUP_STATES = ['open', 'done'];
  // (0.6.434) No « Jour » mode any more: the `theme` a version before saved is not read, nothing is said
  // of it, and the next preference saved writes the file without it.
  let preferences = { saveHistory: true };
  try {
    const saved = JSON.parse(await readFile(preferencesPath, 'utf8'));
    if (typeof saved?.saveHistory === 'boolean') preferences.saveHistory = saved.saveHistory;
    // Fond, éclairage, grain (Paramètres › Interface): read back too. Left out, they came back to
    // their defaults at every start, and the next preference saved wrote the file without them.
    if (saved?.room && typeof saved.room === 'object' && !Array.isArray(saved.room)) preferences.room = roomSettings(saved.room);
    // (0.6.187) The watermark of the exports (Paramètres › Interface); not chosen, L'Éclipse (watermarkSetting).
    if (WATERMARKS.includes(saved?.watermark)) preferences.watermark = saved.watermark;
    // (0.6.591) The first launch: under way (« open », its page shown until « Commencer »), or ended (« done »).
    if (SETUP_STATES.includes(saved?.setup)) preferences.setup = saved.setup;
    // (Cartes graphiques) Where each engine runs, chosen in Paramètres › Application: read back as it is kept (the
    // engines read it at their start, lib/gpu-devices.mjs).
    if (saved?.gpus !== undefined) preferences.gpus = gpuChoices(saved.gpus);
  } catch {
    /* Missing or damaged preferences use the default appearance. */
  }
  let savingPreferences = false;
  let disablingHistory = false;
  let clearingHistory = false;
  // (0.6.871) The bin, one click after another (« Supprimer définitivement » on two lines in a row): what is asked of
  // it while it erases or gives back waits its turn instead of being refused. Anything else that holds the history
  // (all of it deleted, its keeping turned off) still refuses it.
  let binTurns = Promise.resolve();
  const inBin = async (work, held = () => false) => {
    const before = binTurns;
    let release;
    binTurns = new Promise(resolve => (release = resolve));
    try {
      await before;
      if (clearingHistory || disablingHistory || held()) throw problem('Attendez la fin de l’opération en cours.', 409);
      clearingHistory = true;
      try {
        return await work();
      } finally {
        clearingHistory = false;
      }
    } finally {
      release();
    }
  };
  let persistingGallery = false;
  let galleryBatch = Promise.resolve();
  // What becomes of each conversation, one line each (0.6.103): data/history-journal.jsonl.
  const historyJournal = new HistoryJournal(join(dataDir, 'history-journal.jsonl'), { version: applicationVersion });
  const history = new History(historyDir, { journal: historyJournal });
  let historySaves = Promise.resolve();
  const projects = new Projects(join(dataDir, 'projects.json'));
  // « Enregistrer » of the Studio: the settings kept per model, apart from the workflows.
  const studioPresets = new StudioPresets(join(dataDir, 'studio-presets.json'));
  // (0.6.136) The montages of the projects: films laid by hand from their takes (lib/montages.mjs).
  const montages = new Montages({ dir: join(dataDir, 'montages') });
  // (0.6.690) The Distribution of the projects: their characters and places (lib/distribution.mjs).
  const distribution = new Distribution({ dir: join(dataDir, 'distribution') });
  // (0.6.517) The sounds brought from the computer for the bobines, kept beside them: no take, never in the gallery.
  const montageSounds = new MontageSounds({
    dir: join(dataDir, 'montages'),
    workDir: join(dataDir, 'runtime', 'tmp'),
    convert: givenImportSound ?? ((input, output, wave) => generation.importSound(input, output, wave)),
  });
  const attachmentUrl = (conversationId, file) =>
    `/media/attachments/${conversationId}/${file}?key=${mediaKey(conversationId + '/' + file, 'attachment')}`;
  /** A session taken back: each attached image links to its stored file, as in a conversation read from the history. */
  const sessionView = saved => {
    if (!saved?.conversationId) return saved;
    const seen = part =>
      part.type === 'image_url' && part.file ? { ...part, view: attachmentUrl(saved.conversationId, part.file) } : part,
      linked = list =>
        list.map(message => (Array.isArray(message.content) ? { ...message, content: message.content.map(seen) } : message));
    return {
      ...saved,
      messages: linked(saved.messages),
      ...(saved.archiveSnapshot
        ? { archiveSnapshot: { ...saved.archiveSnapshot, messages: linked(saved.archiveSnapshot.messages) } }
        : {}),
      images: saved.images.map(item =>
        item.file ? { ...item, view: attachmentUrl(saved.conversationId, item.file) } : item,
      ),
      // (0.6.353) The conversation set aside the same, in its own folder: its pictures had no address.
      ...(saved.aside ? { aside: sessionView(saved.aside) } : {}),
    };
  };
  const historyView = record => ({
    ...record,
    ...(record.preview
      ? { previewUrl: '/media/previews/' + record.id + '?key=' + mediaKey(record.id, 'conversation-preview') }
      : {}),
    // Each attached image links to its stored file, which the page shows instead of the model's copy.
    ...(Array.isArray(record.messages)
      ? {
          messages: record.messages.map(message =>
            Array.isArray(message.content)
              ? {
                  ...message,
                  content: message.content.map(part =>
                    part.type === 'image_url' && part.file ? { ...part, view: attachmentUrl(record.id, part.file) } : part,
                  ),
                }
              : message,
          ),
        }
      : {}),
  });
  const token = randomBytes(32).toString('hex');
  // (Cartes graphiques) The cards the chat model is given, asked at each of its starts (gpuPlanner, below).
  const engine = new Engine({ spawnProcess, cacheDir: join(dataDir, 'model-cache'), devices: () => gpuPlanner.devices('llm') });
  // The chat model of Moodix AI, the one of llama.cpp or a remote one (lib/chat-model.mjs): what the
  // chat, the Studio and the generations ask. `engine` stays for what only concerns llama.cpp.
  const remotes = new RemoteModels(dataDir);
  const chatgpt = givenChatGPT ?? new ChatGPTAccount({ dataDir, openUrl });
  // `chat` is made below: the sign-in only tells it once a key comes back.
  const openrouter = new OpenRouterSignIn({ remotes, openUrl, onSaved: id => chat.changed(id), ...openrouterOptions });
  // Claude by the key of its Console, through Anthropic's library installed on demand (lib/claude.mjs).
  const claude = new ClaudeAccess({ root, ...claudeOptions });
  const chat = await new ChatModel({
    engine,
    remotes,
    chatgpt,
    claude,
    openrouterModels: (connection, options) => openRouterModels(connection, { ...options, ...openrouterOptions.listing }),
  }).load();
  /** What the settings show of the remote models: the connections (whether a key is kept), the accounts. */
  const remoteView = async () => ({
    ...(await remotes.list()),
    presets: PRESETS,
    chatgpt: await chatgpt.status(),
    openrouter: openrouter.status(),
    claude: await claude.status(),
  });
  /**
   * The provider `name` of the list chosen for the chat (Paramètres › Moodix AI): its connection, made
   * the first time with a model it offers, once its account is associated (ChatGPT signed in, the
   * key of Claude checked, OpenRouter signed in).
   */
  async function useProvider(name, { key } = {}) {
    if (!['chatgpt', 'claude', 'openrouter'].includes(name)) throw problem('Fournisseur inconnu.');
    const existing = await remotes.provider(name);
    let model = existing?.model;
    if (name === 'chatgpt') {
      const account = await chatgpt.status();
      if (account.expired)
        throw problem('La connexion à ChatGPT a expiré : reconnectez-vous dans Paramètres › Cloud.', 409);
      if (!account.connected) throw problem('Connectez-vous d’abord à ChatGPT dans Paramètres › Cloud.', 409);
      // (0.6.790) Its models asked each time it is chosen, before anything changes: an account that can no longer
      // serve (its plan ended, its session expired, a service that refuses) says why where it was chosen. Chosen
      // with the model kept and unasked, it was lit without a word and failed at the first message; a session
      // expired took its line away.
      const listed = await chatgpt.models();
      if (!listed.length) throw problem('Votre compte ChatGPT ne propose aucun modèle utilisable ici.', 502);
      model = listed.some(item => item.id === model) ? model : listed[0].id;
    } else if (name === 'claude') {
      const kept = typeof key === 'string' && key.trim() ? apiKey(key) : existing?.key;
      if (!kept) throw problem('Collez d’abord votre clé d’API Claude (console.anthropic.com › API Keys).', 409);
      // The key checked by the list of its models, before it is kept.
      const listed = await claude.models(kept, { signal: AbortSignal.timeout(30000) });
      model = listed.some(item => item.id === model) ? model : (listed.find(item => item.id === CLAUDE_DEFAULT) ?? listed[0])?.id;
      key = kept;
    } else if (!existing?.key) throw problem('Connectez-vous d’abord à OpenRouter (Se connecter à OpenRouter).', 409);
    const { key: _kept, ...rest } = existing ?? {};
    const saved = await remotes.save({
      ...rest,
      preset: name,
      model: model ?? existing.model,
      vision: existing?.vision ?? name !== 'openrouter',
      ...(name === 'claude' ? { key } : {}),
    });
    await chat.changed(saved.id);
    await chat.use(saved.id);
    // What the model takes (images, its context, its efforts) from its listing, as when it is chosen
    // in the bar of the chat; a listing that does not answer leaves what was kept.
    try {
      await chat.choose({ model: saved.model });
    } catch (error) {
      console.error(`Modèles de ${name} :`, error.message);
    }
    return remotes.get(saved.id);
  }
  let componentsCheck = null;
  let savingSettings = false;
  let modelOperation = Promise.resolve();
  let pickingFile = false;
  let savingGeneration = false;
  // (0.6.429) Films of the Bobine being assembled (several files for « Un fichier par prise », one after the
  // other). Nothing counted them: « Redémarrer », an update or new settings of the generation closed the
  // engine under a film that had taken minutes.
  let exporting = 0;
  const whileExporting = async task => {
    exporting += 1;
    try {
      return await task();
    } finally {
      exporting -= 1;
    }
  };
  // The numbers of the takes, « PRISE n » (lib/takes.mjs): one counter per project. A take is
  // numbered in the project of its conversation: saved, its own; not saved yet, the one the page
  // named with its last request (chat, Studio); otherwise « Sans projet ».
  const takes = new Takes(join(dataDir, 'takes.json'));
  const namedProjects = new Map();
  const projectFor = async conversationId =>
    conversationId === STUDIO_ID
      ? 'inbox'
      : ((await history.projectOf(conversationId).catch(() => null)) ?? namedProjects.get(conversationId) ?? 'inbox');
  const gallery = new Gallery({
    historyDir,
    numbering: async (conversationId, count) => takes.next(await projectFor(conversationId), count),
  });
  /**
   * The takes made before the numbers (0.6.4), numbered once in the order of their creation, in
   * the project of their conversation; the counters made again from the manifests the same way if
   * takes.json is lost (a number already given is kept).
   */
  async function numberEarlierTakes() {
    if (await takes.ready()) return;
    const places = new Map();
    for (const item of (await history.list().catch(() => ({ conversations: [] }))).conversations)
      places.set(item.id, item.projectId || 'inbox');
    const byProject = new Map();
    for (const id of await gallery.conversations().catch(() => [])) {
      const project = id === STUDIO_ID ? 'inbox' : places.get(id) || 'inbox';
      try {
        const { runs } = await gallery.list(id, { includeImages: false });
        byProject.set(project, [...(byProject.get(project) ?? []), ...runs]);
      } catch {
        // A conversation that cannot be read leaves the others.
      }
    }
    const counters = { inbox: 0 };
    for (const [project, runs] of byProject) {
      const { changed, last } = numbered(runs);
      for (const { run, takes: numbers } of changed)
        await gallery.setTakes(run.conversationId, run.id, numbers).catch(error => console.error('Numéros de prise :', error.message));
      counters[project] = last;
    }
    await takes.raise(counters);
  }
  /**
   * The takes of a project by their number, for the model: those of the conversation open, and of
   * the others of its project (native results only: they are passed as their files). (0.6.944) With what the user
   * thinks of each, and the prompt that made it (lib/marked-takes.mjs).
   */
  async function projectTakes(conversationId, project) {
    const ids = new Set(conversationId ? [conversationId] : []);
    // (0.6.598) From the summaries and the index of the takes kept in memory (lib/history.mjs, lib/gallery.mjs).
    if (preferences.saveHistory)
      for (const item of (await history.summaries().catch(() => ({ conversations: [] }))).conversations)
        if ((item.projectId || 'inbox') === project) ids.add(item.id);
    const { lists } = await gallery.lists(ids, { includeImages: false }).catch(() => ({ lists: new Map() })),
      found = [];
    // A conversation that cannot be read has no list: it leaves the others.
    for (const id of ids)
      for (const run of lists.get(id) ?? [])
        if (run.provider === 'native')
          run.outputs.forEach((output, index) => {
            if (!Number.isInteger(output.take)) return;
            const mediaType = run.mediaType || 'image',
              about = { prompt: run.prompt, ...marksOf(output) };
            found.push({ take: output.take, id: run.id, index, conversationId: id, mediaType, ...about });
          });
    // (0.6.871) And those of their bins: named by the model, they are still made from (their file is there).
    for (const entry of await gallery.trashedTakes([...ids]).catch(() => []))
      if (entry.record.provider === 'native')
        for (const index of entry.indices) {
          const take = entry.record.outputs[index]?.take;
          if (Number.isInteger(take) && !found.some(item => item.take === take)) {
            const { runId: id, conversationId, record } = entry,
              mediaType = record.mediaType || 'image';
            found.push({ take, id, index, conversationId, mediaType, trashed: true });
          }
        }
    return found.sort((a, b) => a.take - b.take);
  }
  /**
   * (0.6.944) The other projects that hold takes with these `marks`: { favorite: [{ name, count }] }. Asked for a mark
   * no take of this project has: « aucun favori » would be said of them all.
   */
  async function markedElsewhere(marks, project) {
    if (!marks.length || !preferences.saveHistory) return {};
    const places = new Map();
    for (const item of (await history.summaries().catch(() => ({ conversations: [] }))).conversations)
      if ((item.projectId || 'inbox') !== project) places.set(item.id, item.projectId || 'inbox');
    const read = gallery.lists([...places.keys()], { includeImages: false }),
      { lists } = await read.catch(() => ({ lists: new Map() })),
      found = {};
    for (const mark of marks) {
      const counts = new Map();
      for (const [id, runs] of lists) {
        const count = runs.flatMap(run => run.outputs).filter(output => hasMark(output, mark)).length;
        if (count) counts.set(places.get(id), (counts.get(places.get(id)) ?? 0) + count);
      }
      for (const [id, count] of counts)
        (found[mark] ??= []).push({ name: (await projectName(id)) || 'Sans projet', count });
    }
    return found;
  }
  /** The name of a project as the user reads it; '' for « Sans projet ». */
  const projectName = async id =>
    id === 'inbox' ? '' : ((await projects.list().catch(() => [])).find(item => item.id === id)?.name ?? '');
  /** The sources of a call named by their number, `{ take: 12 }`, made the take they stand for. */
  async function withTakes(text, conversationId, project) {
    // (lib/takes.mjs: what else a source says stays, the `frame` of a video take among it.)
    return takesToOutputs(text, () => projectTakes(conversationId, project), conversationId, () => takes.erased(project));
  }
  /**
   * Conversations that go to another project (moved, or their project deleted): their takes take
   * the numbers that follow in it, in their order of creation.
   */
  async function renumber(conversationIds, project) {
    const runs = [];
    for (const id of conversationIds)
      try {
        runs.push(...(await gallery.list(id, { includeImages: false })).runs);
      } catch {
        // A conversation that cannot be read leaves the others.
      }
    runs.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const count = runs.reduce((sum, run) => sum + run.outputs.filter(output => !output.removed).length, 0);
    if (!count) return 0;
    const numbers = await takes.next(project, count);
    let at = 0;
    for (const run of runs)
      await gallery.setTakes(run.conversationId, run.id, run.outputs.map(output => output.removed ? null : numbers[at++]));
    return count;
  }
  // Small pictures of the creations, made by the page and kept here (lib/thumbnails.mjs).
  const thumbnails = await new Thumbnails(join(dataDir, 'thumbnails')).load();
  const resources = new Resources(join(dataDir, 'resources'));
  /**
   * (0.6.871) Erased for good, a conversation or a take of the bin leaves nothing (Léo, 12/12: « Il faut pas une seule
   * trace de ce qui a été supprimé »): its files in the folder of the outputs and what the engine kept of them
   * (lib/erase-media.mjs), the numbers of its takes kept alone (lib/takes.mjs), the references drawn from its videos,
   * its thumbnails and films, what this session read of them. `generating` and `forgetReadings` are given below, once
   * the engine and the films exist.
   */
  let generating = () => false,
    forgetReadings = async () => {};
  const eraser = new MediaEraser({ outputDir, dataDir, cited: () => gallery.citedSources(), busy: () => generating() });
  /** What goes with `outputs` ({ record, runId, index, output }) of conversation `conversationId`, in `project`. */
  async function eraseAround(conversationId, project, outputs) {
    await takes
      .erase(project, outputs.map(({ output }) => output.take).filter(Number.isInteger))
      .catch(error => console.error('Numéros de prise effacés :', error.message));
    // (D3) The pictures taken from them for the references of the project (« Première image · PRISE 12 »).
    const origins = outputs.map(({ runId, index }) => `take/${conversationId}/${runId}/${index}/`);
    for (const record of await resources.list().catch(() => []))
      if (typeof record.origin === 'string' && origins.some(origin => record.origin.startsWith(origin)))
        await resources.remove(record.id).catch(error => console.error('Référence non effacée :', error.message));
    for (const { runId, index } of outputs) {
      await forgetReadings(conversationId, runId, index).catch(() => {});
      await thumbnails.forget(conversationId, runId, index).catch(() => {});
    }
  }
  /** The outputs of `records` that a take still is: { record, runId, index, output }. */
  const takesOf = records =>
    records.flatMap(record =>
      record.outputs.flatMap((output, index) => (output.removed ? [] : [{ record, runId: record.id, index, output }])),
    );
  /** The files of `outputs` to erase: those of the engine only, never of an earlier ComfyUI. */
  const filesOf = outputs => outputs.filter(({ record }) => record.provider === 'native').map(({ output }) => output.source);
  /** A conversation of the bin erased for good, with all of it. */
  async function eraseConversation(id, { tab = '', reason = 'user', event = 'effacée' } = {}) {
    const { records } = await gallery.takesIn(join(history.trashDirectory, id), id).catch(() => ({ records: [] })),
      outputs = takesOf(records);
    // Kept to erase before the conversation leaves: a stop in between leaves them to the next pass.
    await eraser.forget(filesOf(outputs));
    const erased = await history.erase(id, { tab, reason, event });
    if (erased.erased) {
      await eraseAround(id, erased.projectId ?? 'inbox', outputs);
      await forgetReadings(id).catch(() => {});
      await thumbnails.forget(id).catch(() => {});
    }
    await eraser.drain().catch(error => console.error('Effacement des fichiers :', error.message));
    return erased;
  }
  /** A take of the bin of the takes erased for good. */
  async function eraseTake(conversationId, entryId) {
    const entry = await gallery.trashedTake(conversationId, entryId),
      outputs = takesOf([entry.record]);
    await eraser.forget(filesOf(outputs));
    const dropped = await gallery.dropTake(conversationId, entryId);
    if (dropped) await eraseAround(conversationId, entry.project, outputs);
    await eraser.drain().catch(error => console.error('Effacement des fichiers :', error.message));
    return { erased: Boolean(dropped) };
  }
  /** (0.6.871) What waited 30 days in the bins (conversations and takes) erased for good; then what was held before. */
  async function purgeBins({ now = Date.now() } = {}) {
    for (const id of await history.expired({ now }).catch(error => (console.error(error), [])))
      await eraseConversation(id, { reason: 'trente-jours', event: 'purgée' }).catch(error => console.error(error));
    for (const entry of await gallery.trashedTakes().catch(error => (console.error(error), [])))
      if (now - Date.parse(entry.deletedAt) > TRASH_DAYS_MS)
        await eraseTake(entry.conversationId, entry.id).catch(error => console.error(error));
    await eraser.drain().catch(error => console.error('Effacement des fichiers :', error.message));
  }
  // The secret of the media addresses (their `?key=`): kept in the data folder, the same from one
  // launch to the next (0.5.128). A page left open through a restart takes the new key of the page
  // by itself (public/app.js) and goes on showing and playing what it shows.
  const mediaSecret = await keptSecret(join(dataDir, 'media-secret')),
    resourceTurns = new Map(),
    // How many times the chat model was asked to name each conversation (/api/history/title).
    titleTries = new Map();
  // The pictures the chat model reads in a turn of a conversation: eight at most, counted for the
  // 256 latest turns.
  const READS_PER_TURN = 8,
    readsOf = turnId => resourceTurns.get(turnId) || 0,
    countReads = (turnId, count) => {
      resourceTurns.set(turnId, readsOf(turnId) + count);
      if (resourceTurns.size > 256) resourceTurns.delete(resourceTurns.keys().next().value);
    };
  const mediaKey = (id, part) =>
    createHmac('sha256', mediaSecret)
      .update(id + '/' + part)
      .digest('hex');
  // The key a media address carries (mediaKey), checked in constant time: anything else is refused.
  const checkKey = (requestURL, id, part) => {
    const key = requestURL.searchParams.get('key') || '';
    if (!/^[0-9a-f]{64}$/.test(key) || !timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(mediaKey(id, part), 'hex')))
      throw problem('Accès refusé.', 401);
  };
  const resourceUrl = (id, part) => `/media/resources/${id}/${part}?key=${mediaKey(id, part)}`;
  const resourceView = record => ({
    ...record,
    originalUrl: resourceUrl(record.id, 'original'),
    previewUrl: record.ready ? resourceUrl(record.id, 'preview') : null,
  });
  await numberEarlierTakes().catch(error => console.error('Numéros de prise :', error.message));
  // (0.6.287) As far as it can be read (lib/update-session.mjs): one refused no longer stops the launch nor the page.
  const pendingSession = await keptUpdateSession(dataDir);
  // (0.6.287) One by one: a take the rules of this version refuse stopped the launch itself, at each try.
  for (const record of pendingSession?.gallery ?? [])
    await gallery
      .put(record, { persist: false })
      .catch(error => console.error('Copie de reprise, une prise écartée :', error.message));
  // Attachments of conversations never saved belong to a session that has ended. (0.6.353) Not those of the
  // conversation set aside in the session taken back: kept without the history, it came back with its messages
  // and its files gone to the bin (« Image jointe introuvable »).
  await history
    .pruneUnsaved([pendingSession?.conversationId, pendingSession?.aside?.conversationId])
    .catch(error => console.error(error));
  // What waited 30 days in the bin of the history goes for good, its thumbnails with it (0.6.103). (0.6.871) Its media
  // with it, and the takes of the bin as long there; what Windows held at the last pass goes now.
  await purgeBins();
  // (0.6.442) The bobines set aside as long go too, at the same moment (lib/montages.mjs).
  await montages.purgeTrash().catch(error => console.error(error));
  // (0.6.517) Then the sounds brought from the computer that no bobine has named for a week (lib/montage-sounds.mjs).
  for (const { project, file } of await montageSounds
    .sweep(project => montages.soundFiles(project), { outputDir })
    .catch(error => (console.error(error), [])))
    console.log(`Son importé effacé, plus aucune bobine ne s’en sert : ${project}/${file}`);
  // (0.6.392) The folders of the updates installed before, but the last one (lib/update-install.mjs): each
  // kept the sources of the version before, 10 MB more at every update. Not waited for.
  void pruneInstalls(dataDir).catch(() => {});
  // (0.6.598) The summaries of the history and the index of the takes, read in the background (lib/history.mjs,
  // lib/gallery.mjs): the Archives, the Sortie of the Studio and the takes named by the model wait for them.
  void history.index();
  void gallery.index();
  const generation = await new GenerationService({
    root,
    dataDir,
    workflowDir,
    builtinWorkflowDir,
    outputDir,
    worker: generationWorker,
  }).init();
  const runtime = new ToolRuntime({
    engine: chat,
    catalog: generation.catalog,
    gallery,
    resources,
    getConfig: () => ({ ...generation.config, baseUrl: 'native' }),
    engineConfig: () => config,
    saveConfig: value => generation.save(value),
    persist: () => preferences.saveHistory,
    clientFactory: () => generation.client(),
    timing: new ProgressHistory(join(dataDir, 'generation-timing.json')),
    // What made a creation, written in its own file (public/media-info.mjs reads it back).
    stamp: record => stampRecord(outputDir, record, { version: applicationVersion }),
    // What a shipped workflow lacks, to download from the chat (etats-maquette.md, 53).
    offerOf: async workflow => (await generation.downloads.offers([workflow]))[workflow.id] ?? null,
    // The first or last picture of a video (`frame`: "first" or "last" where an image is taken): read
    // from its file by the Python of the engine, kept as a reference of the conversation's project.
    extractStill: (path, at) => generation.videoStill(path, at),
    // (0.6.451) The dictation leaves the card to a generation (`dictation` is made below, with the builds of
    // llama.cpp; nothing is generated before).
    // (Cartes graphiques) Not the dictation on a card the generation does not use: it goes on there. The voice runs on
    // the card of the generation.
    releaseCard: () => Promise.all([dictationApart() ? false : dictation.release(), voice.release()]),
    // (Cartes graphiques) The chat model stays during a creation when it is on other cards, all of it there.
    chatApart: () =>
      chat.local &&
      engine.state === 'ready' &&
      engine.placed?.whole === true &&
      apart(engine.placed.cards, [generation.cardInUse()]),
    projectOf: conversationId => projectFor(conversationId),
    // The LoRAs kept for a model with « Enregistrer », those whose file is still listed (one gone
    // would fail the creation): a creation asked in the Chat is made with them. Those gone are
    // given apart (`missing`): the proposal says which it is made without.
    savedStyles: async id => {
      const kept = (await studioPresets.all())[id]?.styles ?? [];
      if (!kept.length) return [];
      const listed = new Set(await generation.styles());
      return {
        kept: kept.filter(style => listed.has(style.name)),
        missing: kept.filter(style => !listed.has(style.name)),
      };
    },
    sourceMedia: async (ref, conversationId) => {
      if (ref.attachment) return { ...(await history.attachment(conversationId, ref.attachment)), name: 'Image jointe' };
      if (ref.resource_id) {
        await resources.activeRecord(ref.resource_id);
        return resources.media(ref.resource_id, 'original');
      }
      // Made in another conversation of the project (the Sortie of the Studio is the project's).
      // (0.6.871) A take of the bin too: its file is still there.
      const record = await gallery.get(ref.output_conversation ?? conversationId, ref.output_id, {
        includeImages: false,
        trashed: true,
      });
      if (record.outputs[ref.output_index ?? 0]?.removed) throw problem(ERASED_SAID, 404);
      if (record.provider !== 'native' || !record.outputs[ref.output_index ?? 0]?.source)
        throw problem('Le fichier original de ce résultat est indisponible.');
      const output = record.outputs[ref.output_index ?? 0];
      return {
        ...(await generatedMedia(outputDir, output.source)),
        name: Number.isInteger(output.take) ? 'Prise ' + output.take : record.workflowName,
      };
    },
    // The picture of an input of a proposal, for its card (DÉBUT, FIN, SUJET n): the image the user
    // joined, the preview of a reference, the thumbnail of a take (an image take itself until it has
    // one). Null for anything else: the card shows its name.
    previewOf: (ref, conversationId, media) => {
      if (ref.attachment) return attachmentUrl(conversationId, ref.attachment);
      if (ref.resource_id) return resourceUrl(ref.resource_id, 'preview');
      if (!ref.output_id) return null;
      const owner = ref.output_conversation ?? conversationId,
        index = ref.output_index ?? 0;
      if (thumbnails.has(Thumbnails.key(owner, ref.output_id, index))) return thumbUrl(owner, ref.output_id, index);
      return media === 'image' ? generatedUrl(owner, ref.output_id, index) : null;
    },
  });
  // (0.6.671, cloud-moteur) Ce que chaque modèle sait faire, le modèle par défaut de chaque usage
  // (lib/model-director.mjs).
  // (0.6.674) Les créations CLOUD : comptes, prix, accord à chaque création, plafond, registre des dépenses.
  const cloudCreations = new CloudCreations({
    dataDir,
    outputDir,
    remotes,
    gallery,
    stamp: record => stampRecord(outputDir, record, { version: applicationVersion }),
    persist: () => preferences.saveHistory,
    sourceMedia: (ref, conversationId) => runtime.sourceMedia(ref, conversationId),
    ...cloudOptions,
  });
  const modelChoices = new ModelChoices(dataDir),
    director = new ModelDirector({ workflows: generation.catalog, choices: modelChoices, cloud: cloudCreations });
  runtime.director = director;
  runtime.cloud = cloudCreations;
  // (0.6.748) The key of OpenRouter's chat taken off or replaced: its creations CLOUD are cut, as Runware's.
  remotes.keyChanged = preset => cloudCreations.keyChanged(preset);
  runtime.tools.firsts = () => director.firsts();
  const capabilityRoutes = modelRoutes({ director, choices: modelChoices, cloud: cloudCreations });
  // (0.6.548) The grey maquette of a video of LTX 2.5 (lib/maquette.mjs): the scene of its start image, its guide, its
  // LoRA (found by the generation service when the job goes to the engine, ownJob).
  const maquette = new Maquette({
    generation,
    dataDir,
    original: (ref, conversationId) => runtime.sourceMedia(ref, conversationId),
  });
  generation.maquette = maquette;
  runtime.maquette = maquette;
  // (Studio et Bobine réunis, étape 4: « Exporter tout seul ») The files each bobine keeps by itself in its folder
  // under `bobines`: its takes alone and its assembly, made again at each change (lib/reel-export.mjs). On the
  // processor, apart from the engine, never while a creation runs; with the watermark of Paramètres › Interface.
  const reels = new ReelExports({
    outputDir,
    read: (project, id) => montages.read(project, id),
    ...galleryTakes({
      gallery,
      pathOf: async source => (await generatedFile(outputDir, source)).path,
      projectOf: projectFor,
      lender: project => montageSounds.lender(project, outputDir),
    }),
    encode:
      givenReelEncode ??
      cpuEncoder({
        root,
        outputDir,
        workDir: join(dataDir, 'runtime', 'tmp'),
        python: () => enginePython(generation, join(dataDir, 'runtime')),
      }),
    watermark: () => watermarkSetting(preferences.watermark),
    // A creation, a film exported by hand (both in the engine), the environment of the engine being prepared: first.
    busy: () =>
      runtime.active ||
      exporting > 0 ||
      generation.worker.status?.().busy === true ||
      generation.environment.status?.().state === 'installing',
    pendingPath: join(dataDir, 'reel-exports.json'),
  });
  /**
   * A few frames of a video made earlier in a conversation, read from its file by the worker
   * (runner.video.frames): for the prompt of a character put in it. { urls, video }, or null.
   */
  async function outputFrames(conversationId, runId, index = 0) {
    const record = await gallery.get(conversationId, runId, { includeImages: false });
    const output = record.outputs[index];
    if (record.provider !== 'native' || !output?.source) return null;
    if ((record.mediaType || 'image') !== 'video') return { urls: [], video: false };
    const { path } = await generatedFile(outputDir, output.source);
    const frames = await generation.videoFrames(path, 3);
    return { urls: frames.map(frame => frame.url), video: true };
  }
  /**
   * (0.6.146) An image of the outputs as the chat model is shown it when no small picture of it is
   * kept yet: its file, as a data URL. Null for what is no image of the engine.
   */
  async function outputPicture(conversationId, runId, index = 0) {
    const record = await gallery.get(conversationId, runId, { includeImages: false });
    const output = record.outputs[index];
    if (record.provider !== 'native' || !output?.source || (record.mediaType || 'image') !== 'image') return null;
    const { path } = await generatedFile(outputDir, output.source);
    const kind = /\.jpe?g$/i.test(path) ? 'jpeg' : /\.webp$/i.test(path) ? 'webp' : 'png';
    return `data:image/${kind};base64,` + (await readFile(path)).toString('base64');
  }
  /** Width and height of the video a character is put in: as its record or its resource says. */
  async function sourceSize(source, conversationId) {
    try {
      if (typeof source?.resource === 'string') {
        const { width, height } = await resources.activeRecord(source.resource);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (typeof source?.output === 'string') {
        const record = await gallery.get(source.conversation ?? conversationId, source.output, { includeImages: false }),
          output = record.outputs[Number(source.index ?? 0)] ?? {},
          width = output.width ?? record.parameters?.width,
          height = output.height ?? record.parameters?.height;
        return width > 0 && height > 0 ? { width, height } : null;
      }
    } catch {
      // Unknown: the image of the character keeps the size of its own workflow.
    }
    return null;
  }
  /**
   * (0.6.147) The runs of a list, each with the names of the montages of its project that use it
   * (`montages`): the question « Supprimer la prise 12 ? » says them before a take goes (public/take-delete.mjs).
   * A project whose montages cannot be read says none; the takes are listed all the same.
   */
  async function withMontages(runs, projectOf, byOutput = false) {
    const uses = new Map();
    return Promise.all(
      runs.map(async run => {
        const project = projectOf(run);
        if (!uses.has(project)) uses.set(project, montages.uses(project, { byOutput }).catch(() => new Map()));
        const index = await uses.get(project), key = run.conversationId + '/' + run.id;
        if (byOutput && run.outputs.length > 1) return {
          ...run,
          outputs: run.outputs.map((output, i) => index.has(key + '/' + i) ? { ...output, montages: index.get(key + '/' + i) } : output),
        };
        const names = index.get(byOutput ? key + '/0' : key);
        return names?.length ? { ...run, montages: names } : run;
      }),
    );
  }
  /**
   * (0.6.583) The takes whose file the user deleted from the folder of the outputs, by hand (lib/output-presence.mjs):
   * `shown` leaves them out of a listing (the Sortie, the Bibliothèque, the Archives, the Bobine), `marked` says
   * them (`gone`) where a page needs them all (the Chat: a conversation is never deleted with its takes). Their
   * records stay as they are.
   */
  const presence = () => outputPresence(outputDir);
  const marked = (run, read) => {
    const outputs = run.outputs.map((output, index) => read.gone(run, index) ? { ...output, gone: true } : output);
    return { ...run, outputs, ...(outputs.length && outputs.every(output => output.gone) ? { gone: true } : {}) };
  };
  const shown = async runs => {
    const read = await presence();
    return runs.map(run => marked(run, read)).filter(run => run.outputs.some(output => !output.gone));
  };
  /**
   * (0.6.284) The chat model held for a request of its own, outside a conversation (the wand, the words of a
   * plan, the plan of a bobine): refused while a generation has the card, while it is not ready or answers
   * already; stopped when the page goes away (`signal`); let go by `release`, in a `finally`.
   */
  function holdChat(res) {
    if (runtime.active) throw problem('La génération utilise le GPU.', 409);
    if (chat.state !== 'ready') throw problem('Le moteur n’est pas prêt. Configure-le puis démarre-le.', 503);
    if (chat.busy) throw problem('Une réponse est déjà en cours.', 409);
    const controller = new AbortController(),
      onClose = () => controller.abort();
    chat.activeRequest = controller;
    chat.busy = true;
    res.once('close', onClose);
    return {
      signal: controller.signal,
      release() {
        res.off('close', onClose);
        if (chat.activeRequest === controller) {
          chat.activeRequest = null;
          chat.busy = false;
        }
      },
    };
  }
  /**
   * (0.6.162) The creations of a project as they are kept, the newest first: those of its conversations,
   * and of the one open (`open`), kept or not. What Moodix AI is told of the takes it may name when it
   * arranges a bobine (/api/montages/arrange).
   */
  async function projectRuns(project, open = null) {
    const ids = new Set(open ? [open] : []);
    if (preferences.saveHistory)
      for (const item of (await history.list()).conversations) if ((item.projectId || 'inbox') === project) ids.add(item.id);
    const runs = [];
    for (const id of ids)
      try {
        runs.push(...(await gallery.list(id, { includeImages: false })).runs);
      } catch {
        // A conversation that cannot be read leaves the others.
      }
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  function galleryView(record) {
    return {
      ...record,
      outputs: record.outputs.map((output, index) => output.removed || output.gone ? output : ({
        ...output,
        ...(record.provider === 'native'
          ? {
              originalUrl: generatedUrl(record.conversationId, record.id, index),
              // Only once the page has sent one: until then the original is shown.
              ...(thumbnails.has(Thumbnails.key(record.conversationId, record.id, index))
                ? { thumbUrl: thumbUrl(record.conversationId, record.id, index) }
                : {}),
              // (0.6.527) An object in 3D: the picture the engine made beside its GLB, wherever a take is shown
              // small (its `thumbUrl` too, so that no page makes one of the GLB). The GLB is `originalUrl`.
              ...(record.mediaType === 'object'
                ? {
                    pictureUrl: pictureUrl(record.conversationId, record.id, index),
                    ...(thumbnails.has(Thumbnails.key(record.conversationId, record.id, index))
                      ? {}
                      : { thumbUrl: pictureUrl(record.conversationId, record.id, index) }),
                  }
                : {}),
              // (0.6.459) What its piece shows on the timeline of the Bobine: read when first asked (filmOf).
              ...(['video', 'audio'].includes(record.mediaType) ? { filmUrl: filmUrl(record.conversationId, record.id, index) } : {}),
              // (0.6.622) A sound: its wave for its tile in the Archives (never its file in the page).
              ...(record.mediaType === 'audio' ? { waveUrl: waveUrl(record.conversationId, record.id, index) } : {}),
              // (0.6.598) The colours of its thumbnail, for the gradient the page draws while it loads.
              ...colorsOf(record.conversationId, record.id, index),
            }
          : {}),
      })),
    };
  }
  /** (0.6.598) `{ colors }` of an output whose thumbnail has some (lib/thumbnails.mjs), else nothing. */
  function colorsOf(conversationId, runId, index) {
    const colors = thumbnails.colors(Thumbnails.key(conversationId, runId, index));
    return colors ? { colors: [...colors] } : {};
  }
  /** The file of a creation as it was made. */
  const generatedUrl = (conversationId, runId, index) =>
    `/media/generated/${conversationId}/${runId}/${index}?key=` +
    mediaKey(conversationId + '/' + runId + '/' + index, 'generated');
  /**
   * (0.6.598) The original of a take by its address (generatedUrl, and /api/gallery/<conversation>/<run>/<index> that
   * the window of a take reads): the browser keeps it for good. A run is never written again under another file (a
   * take made again is a new run, an output removed answers 404 and its index is never given to another), and its
   * file is not written again once its sheet is in it (lib/media-info.mjs, right after its record, before the job
   * gives it to the page). Only its bytes, whole or in part: a refusal (416) and an error keep the `no-store` of every
   * answer.
   */
  async function sendOriginal(req, res, asset) {
    // Not in the first minute after its file was written: its sheet goes into it right after its record (the job
    // stamps it), and a listing read meanwhile kept for good a file without its sheet, or mixed the parts of both.
    const settled = !(asset?.info?.mtimeMs > Date.now() - 60_000);
    const writeHead = res.writeHead;
    res.writeHead = function (status, ...rest) {
      if (settled && (status === 200 || status === 206))
        this.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      return writeHead.call(this, status, ...rest);
    };
    await sendResourceMedia(req, res, asset);
  }
  // `v`: the time it was written; one made again has another address, the browser keeping each for good.
  const thumbUrl = (conversationId, runId, index) =>
    `/media/thumbs/${conversationId}/${runId}/${index}?key=${mediaKey(conversationId + '/' + runId + '/' + index, 'thumb')}` +
    `&v=${thumbnails.version(Thumbnails.key(conversationId, runId, index)).toString(36)}`;
  // (0.6.527) The picture of an object in 3D (objectPicture): written once with its GLB, never changed.
  const pictureUrl = (conversationId, runId, index) =>
    `/media/pictures/${conversationId}/${runId}/${index}?key=` +
    mediaKey(conversationId + '/' + runId + '/' + index, 'picture');
  // (0.6.459) The film of a take and the strip of its pictures: written once, as a take never changes.
  const filmUrl =(conversationId, runId, index) =>
    `/media/films/${conversationId}/${runId}/${index}?key=${mediaKey(conversationId + '/' + runId + '/' + index, 'film')}`;
  const stripUrl = (conversationId, runId, index) =>
    `/media/strips/${conversationId}/${runId}/${index}?key=${mediaKey(conversationId + '/' + runId + '/' + index, 'strip')}`;
  // (0.6.622) The wave of a sound for its tile in the Archives (waveOf): its small picture, read by the server.
  const waveUrl = (conversationId, runId, index) =>
    `/media/waves/${conversationId}/${runId}/${index}?key=${mediaKey(conversationId + '/' + runId + '/' + index, 'wave')}`;
  // (0.6.517) A sound brought from the computer for the bobines of a project (lib/montage-sounds.mjs), as the Bobine
  // plays it (`originalUrl`) and draws its wave (`filmUrl`, what the film of a take gives: frames 0).
  const importedView = (project, sound) => {
    const at = `${project}/${sound.file}`;
    return {
      file: sound.file,
      name: sound.name,
      seconds: sound.seconds,
      originalUrl: `/media/montage-sounds/${at}?key=${mediaKey(at, 'montage-sound')}`,
      filmUrl: `/media/montage-waves/${at}?key=${mediaKey(at, 'montage-wave')}`,
    };
  };
  /**
   * (0.6.459, Bobine Pro, B01) The film of a take: the loudness of its sound and, for a video, pictures along it
   * (lib/take-film.mjs), read from its file the first time the timeline of the Bobine shows it, then kept with its
   * thumbnail. One take read at a time, on the processor; a take asked twice meanwhile is read once.
   */
  const takeFilm = givenTakeFilm ?? ((path, options) => generation.takeFilm(path, options)),
    filmsRead = new Map();
  let filmTurn = Promise.resolve();
  async function filmOf(conversationId, runId, index) {
    const key = Thumbnails.key(conversationId, runId, index),
      kept = await thumbnails.film(key);
    if (kept) return kept;
    let reading = filmsRead.get(key);
    if (!reading) {
      reading = filmTurn.then(async () => {
        // (0.6.463) The application asked to stop, closing, or being updated: what waited its turn is not read. A
        // Python started after « Application arrêtée » wrote in data/thumbnails and kept Node alive meanwhile, while
        // the new version of an update started.
        if (closing || leaving || applyingUpdate) throw problem('L’application se ferme.', 503);
        const record = await gallery.get(conversationId, runId, { includeImages: false }),
          source = record.outputs[Number(index)]?.source;
        if (record.provider !== 'native' || !source || !['video', 'audio'].includes(record.mediaType))
          throw problem('Cette prise n’a ni images ni son à montrer.', 404);
        const { handle, path } = await generatedMedia(outputDir, source);
        await handle.close();
        await thumbnails.keepFilm(key, await takeFilm(path, { pictures: record.mediaType === 'video' }));
        return thumbnails.film(key);
      });
      filmsRead.set(key, reading);
      filmTurn = reading.catch(() => {}).finally(() => filmsRead.delete(key));
    }
    const film = await reading;
    if (!film) throw problem('Le film de cette prise n’a pas pu être gardé.', 500);
    return film;
  }
  /**
   * (0.6.622) The wave of a sound of the gallery for its tile in the Archives (lib/wave-levels.mjs): read from its WAV by
   * Node, a few milliseconds, kept for this session (the last WAVES read). Null when it cannot be read: a take gone or
   * of another kind, a file that is not a WAV of the engine, or longer than WAVE_BYTES.
   */
  const waves = new Map(),
    WAVES = 4000,
    WAVE_BYTES = 96 * 1024 * 1024;
  // (0.6.623) The archives of takes asked for download (POST /api/takes/zip): id → { files, at }, kept a few minutes.
  const zips = new Map(),
    ZIPS_KEPT = 30;
  async function waveOf(conversationId, runId, index) {
    const key = Thumbnails.key(conversationId, runId, index);
    if (waves.has(key)) return waves.get(key);
    let levels = null;
    try {
      const record = await gallery.get(conversationId, runId, { includeImages: false }),
        source = record.outputs[index]?.source;
      if (record.provider === 'native' && record.mediaType === 'audio' && source) {
        const { handle, info } = await generatedMedia(outputDir, source);
        try {
          if (info.size <= WAVE_BYTES) levels = waveLevels(await handle.readFile());
        } finally {
          await handle.close();
        }
      }
    } catch {
      // Unread: a flat wave.
    }
    // (Only what was read is kept: a take whose file comes back later is read again.)
    if (levels) {
      waves.set(key, levels);
      if (waves.size > WAVES) waves.delete(waves.keys().next().value);
    }
    return levels;
  }
  /**
   * (0.6.463) The readings of films under way or waiting whose key starts with `start` (« conversation. », a take:
   * « conversation.take. »), ended: a take removed while its film was read had its strip and its wave written after
   * thumbnails.forget, served and found again at each start.
   */
  const filmsDone = start =>
    Promise.allSettled([...filmsRead].filter(([key]) => key.startsWith(start)).map(([, reading]) => reading));
  // (0.6.871) What an erasing for good waits for, and forgets of this session (eraseAround).
  generating = () => runtime.active || exporting > 0 || generation.worker.status?.().busy === true;
  forgetReadings = async (conversationId, runId = null, index = null) => {
    const start = conversationId + '.' + (runId ? runId + '.' : ''),
      ours = key => (index === null ? key.startsWith(start) : key === start + index);
    await Promise.allSettled([...filmsRead].filter(([key]) => ours(key)).map(([, reading]) => reading));
    for (const key of [...waves.keys()]) if (ours(key)) waves.delete(key);
  };
  /** The creation the cover of a conversation shows: its thumbnail when there is one, else the image itself. */
  const coverOf = conversationId =>
    history.preview(conversationId, async runId => {
      const key = Thumbnails.key(conversationId, runId, 0);
      if (thumbnails.has(key)) return { bytes: await thumbnails.read(key), mime: 'image/jpeg', thumbnail: true };
      const record = await gallery.get(conversationId, runId, { includeImages: false });
      if (record.provider !== 'native' || ['video', 'audio'].includes(record.mediaType)) return null;
      // (0.6.527) An object in 3D: its picture, never its GLB.
      const shown = record.mediaType === 'object' ? objectPicture(record.outputs[0].source) : record.outputs[0].source;
      if (!shown) return null;
      const { handle, mime } = await generatedMedia(outputDir, shown);
      try {
        return { bytes: await handle.readFile(), mime };
      } finally {
        await handle.close();
      }
    });
  const status = () => ({
    ...chat.status(),
    toolJob: runtime.active ? runtime.status() : null,
    runner: generation.status(),
  });
  /**
   * What Moodix holds in memory and on the card, given back (« Arrêter », and « Libérer la mémoire » since 0.6.802):
   * the chat model stopped (its llama.cpp leaves memory and the card), what a creation left on the card, the image
   * and video models the engine keeps between two creations, the engines of the dictation and of the voice. The
   * engine of the creations itself stays started, with its libraries: it has nothing to give them back but its stop.
   * Says what left (`freed`).
   */
  async function releaseMemory({ stopChat = true } = {}) {
    const freed = { chat: false, card: false, models: false, dictation: false, voice: false };
    if (stopChat) {
      freed.chat = ['loading', 'ready'].includes(chat.state);
      await chat.stop();
    }
    // Stopped by hand: the image and video models kept between generations leave RAM and VRAM too.
    freed.card = (await runtime.yieldGpu()) === true;
    freed.models = await generation.unload().then(
      result => Number(result?.freedRamGiB) > 0 || Number(result?.allocatedGiB) > 0,
      error => (console.error('Déchargement des modèles :', error.message), false),
    );
    // (0.6.454) And the engine of the dictation (3 GB on the processor, 3.6 GB on the card), started again at
    // the next click on the microphone.
    freed.dictation = await dictation.unload().then(
      () => true,
      error => (console.error('Arrêt de la dictée :', error.message), false),
    );
    freed.voice = await voice.unload().then(
      () => true,
      error => (console.error('Arrêt de la voix :', error.message), false),
    );
    return freed;
  }
  /** (0.6.802) Why the memory cannot be given back now ('' when it can): a work goes on, never cut. */
  const memoryHeld = () =>
    runtime.active
      ? 'Attendez la fin de la création en cours.'
      : chat.busy
        ? 'Attendez la fin de la réponse en cours.'
        : exporting
          ? 'La Bobine exporte un film. Attendez sa fin.'
          : savingSettings || ['loading', 'stopping'].includes(chat.state)
            ? 'Le modèle change. Attendez un instant.'
            : '';
  // The official builds of llama.cpp the application installs (Réglages, Composants).
  const llamaBuilds = givenLlamaBuilds ?? new LlamaBuilds({ root: join(dataDir, 'engines', 'llama.cpp') });
  // (0.6.451) La dictée (Paramètres › Moodix AI › Dictée): a llama-server of its own, on the processor, or on the
  // card with a build of the chat's; the names of the models and of the LoRAs are words it is told to expect.
  const dictation =
    givenDictation ??
    (await new Dictation({
      dataDir,
      // (0.6.591) The folder of the models chosen (Paramètres › Modèles, the first launch), and the one of before.
      modelsDir: () => generation.modelsDir(),
      legacyModelsDir: modelsDir,
      catalogPath: builtinWorkflowDir ? join(builtinWorkflowDir, '..', 'downloads.json') : join(dataDir, 'no-downloads'),
      chatBuilds: llamaBuilds,
      spawnProcess,
      names: async () => [
        ...(await generation.catalog.list()).filter(workflow => !workflow.importDraft).map(workflow => workflow.name),
        ...(await generation.styles()),
      ],
      // (Cartes graphiques) A creation holds the card of the dictation only when it is the generation's.
      cardBusy: () => runtime.active && !dictationApart(),
      devices: () => gpuPlanner.devices('dictation'),
      where: () => gpuPlanner.dictationPlace(),
    }).load());
  // (0.6.720) La voix (lib/voice.mjs): a reply said with a voice, by a llama-server of its own, kept as a take.
  const voice =
    givenVoice ??
    (await new Voice({
      dataDir,
      modelsDir: () => generation.modelsDir(),
      catalogPath: dictation.downloads?.catalogPath ?? join(dataDir, 'no-downloads'),
      chatBuilds: llamaBuilds,
      dictationBuilds: dictation.builds,
      outputDir,
      gallery,
      stamp: record => stampRecord(outputDir, record, { version: applicationVersion }),
      persist: () => preferences.saveHistory,
      cardBusy: () => runtime.active,
      // (Cartes graphiques) The voice runs on the card of the generation (its memory, its variables).
      readCard: async () => {
        const card = (await voiceDevices())?.card;
        return cardState(card ? { card } : undefined);
      },
      devices: () => voiceDevices(),
      spawnProcess,
    }).load());
  const desktopShortcut = givenDesktopShortcut ?? new DesktopShortcut({ root, spawnProcess });
  /**
   * (0.6.656) « Vos LLM » (Paramètres › Moodix AI): the LLMs saved and found, with what each holds of its own (its
   * memory and its computing, lib/models.mjs) and what its file says (its size, its quantification, whether Moodix
   * places it itself: lib/llm-facts.mjs); and where they are searched, the folder LLMs of the folder of the models
   * first (`home`, shown in Ajouter un LLM).
   */
  async function libraryView() {
    const home = join(generation.modelsDir(), 'LLMs');
    const saved = await models.list(),
      scanned = await models.scan(),
      every = [...saved, ...scanned.detected.filter(item => !saved.some(other => other.id === item.id))];
    const ids = [...new Set([...every.map(item => item.id), modelId(config.modelPath, config.projectorPath)])];
    const facts = {};
    for (const item of every) facts[item.id] = await llmFacts(item.modelPath);
    if (config.modelPath && !every.some(item => item.modelPath === config.modelPath))
      facts[modelId(config.modelPath, config.projectorPath)] = await llmFacts(config.modelPath);
    return {
      models: saved,
      ...scanned,
      settings: await models.settingsFor(ids, config),
      // The id of the LLM config.json runs, listed or not.
      active: config.modelPath ? modelId(config.modelPath, config.projectorPath) : '',
      facts,
      // (0.6.730) `there`: the folder is on this computer (« Ouvrir » greyed with its reason until it is).
      folders: {
        home,
        there: Boolean((await stat(home).catch(() => null))?.isDirectory()),
        searched: models.folders(),
      },
    };
  }
  /** (0.6.656) The build of llama.cpp the chat runs on: said by the folder of an official one, else by --version. */
  const builds = new Map();
  async function engineBuildInUse() {
    const enginePath = config.enginePath;
    if (!enginePath) return null;
    const named = llamaBuilds.owns(enginePath) && /[\\/]b(\d+)-[^\\/]+[\\/]/i.exec(enginePath);
    if (named) return Number(named[1]);
    if (!builds.has(enginePath)) {
      const answer = await runVersion(enginePath, ['--version'], {
        env: await nativeEnvironment(config),
        ...(spawnProcess ? { spawnProcess } : {}),
      }).catch(() => null);
      builds.set(enginePath, engineBuild(answer?.output));
    }
    return builds.get(enginePath);
  }
  // (0.6.660) « Conseillé pour votre carte »: lib/llm-advice.mjs, its table lib/llm-advice.json.
  const llmAdvice =
    givenLlmAdvice ??
    new LlmAdvice({
      modelsDir: () => generation.modelsDir(),
      dataDir,
      hardware: async () => ({ card: (await cardState())?.total ?? null, ram: memoryState().total }),
      engineBuild: engineBuildInUse,
    });
  /**
   * (0.6.663) L'ordinateur en direct (Paramètres › Application › Ordinateur et moteurs): measured only while the page
   * asks, stopped fifteen seconds after its last question (lib/system-live.mjs). Who held the card: a creation, Moodix
   * AI on the card (its model loaded with layers there), or the dictation on the card.
   */
  const systemLive = new SystemLive({
    modelsDir: () => generation.modelsDir(),
    // (Cartes graphiques) Who held the card measured: with several cards, the one of the generation (measuredCard).
    who: () => {
      if (runtime.active) return 'creation';
      const measured = systemLive.measured ?? null,
        on = cards => !measured || !cards?.length || cards.includes(measured);
      if (
        ['loading', 'ready'].includes(engine.state) &&
        !chat.status().remote &&
        config.gpuLayers !== 0 &&
        on(engine.placed?.cards)
      )
        return 'ai';
      return dictation.running?.place === 'gpu' && on(dictation.engine?.placed?.cards) ? 'dictation' : '';
    },
    card: () => measuredCard(),
  });
  /**
   * (Cartes graphiques) Where each engine runs (Paramètres › Application › Cartes graphiques): the same reckoning as the
   * page (public/graphics-cards.mjs, placement), with what decides it here: the cards read once, the LLM in use, the
   * « Où » of the dictation, the models of the generation by default, the choices kept. lib/gpu-devices.mjs.
   */
  const gpuPlanner = new GpuPlanner({
    readCards: () => (readGpus ? readGpus() : systemLive.cards()),
    choices: () => preferences.gpus,
    llm: async () => ({
      place: chat.local ? 'local' : 'cloud',
      gpuLayers: config.gpuLayers,
      need: (await llmFacts(config.modelPath).catch(() => null))?.bytes ?? 0,
    }),
    dictation: async () => ({ place: dictation.settings?.place ?? 'cpu' }),
    // Not waited for long: past three seconds, the generation is taken as here, as the page takes it before it reads it.
    generationTable: () =>
      Promise.race([director.table(), new Promise(resolve => setTimeout(resolve, 3000).unref?.())]).catch(() => null),
  });
  generation.devices = () => gpuPlanner.generation();
  /** The voice runs on the card of the generation; never on the processor for it (its own place decides that). */
  async function voiceDevices() {
    const devices = await gpuPlanner.devices('generation');
    return devices?.cpu ? null : devices;
  }
  /**
   * The dictation on a card the generation does not use: a creation leaves it there, and it starts there meanwhile.
   * Known from the cards its engine was given (running) or will be (the last reckoning), and the generation's.
   */
  function dictationApart() {
    const used = generation.cardInUse();
    if (!used) return false;
    const own = dictation.running ? dictation.engine?.placed?.cards : gpuPlanner.last?.placement.dictation;
    return apart(own, [used]);
  }
  /** The card the curves measure: the generation's, when there are several (null: every line, as before). */
  function measuredCard() {
    const last = gpuPlanner.last;
    if (!last || last.cards.length < 2) return null;
    const card = generation.cardInUse() ?? last.placement.generation[0];
    return last.cards.some(item => item.id === card) ? card : null;
  }
  /**
   * (Cartes graphiques) The chat model started during a creation (/api/start): only on other cards than the
   * generation's, and when its last launch there, as it is set now, put all of it on them; else refused, as before.
   */
  async function startsApart() {
    const used = generation.cardInUse();
    if (!chat.local || !used) return false;
    const devices = await gpuPlanner.devices('llm').catch(() => null);
    return (
      Boolean(devices) &&
      apart(devices.cards, [used]) &&
      engine.placed?.whole === true &&
      engine.placed.key === placedKey(config, devices)
    );
  }
  /**
   * (Cartes graphiques) Another choice kept: each engine takes it at its next start; the engine of the generation, started
   * and doing nothing, starts again on its card at once; under a creation, once it is over.
   */
  async function applyGpuChoices() {
    await gpuPlanner.plan().catch(() => null);
    if (runtime.active) await runtime.finished.catch?.(() => {});
    if (runtime.active || closing) return;
    await generation.applyCards().catch(error => console.error('Carte de la génération :', error.message));
  }
  let llamaInstalling = null;
  /**
   * The build of llama.cpp just installed becomes the one the chat model runs on: once nothing
   * uses the model, it is stopped, the setting changed and the model started again on the new
   * build. If the model does not start on it, the former build comes back.
   */
  async function useLlama(kept) {
    const job = llamaBuilds.job;
    Object.assign(job, { state: 'switching', step: 'Mise en service dès que le modèle est libre…' });
    const until = Date.now() + 15 * 60000;
    while (chat.busy || runtime.active || savingSettings || ['loading', 'stopping'].includes(engine.state)) {
      if (closing || leaving || Date.now() > until)
        throw Object.assign(job, { state: 'error', error: 'Le modèle est resté occupé : llama.cpp n’a pas été mis en service.' });
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    // (0.6.389) The application closing: nothing is put in service, and above all nothing written. Closed, the
    // model is free: this went on, and wrote the settings as it knew them over those of the version just
    // installed by an update.
    if (closing || leaving) {
      const error = 'Application fermée : llama.cpp n’a pas été mis en service.';
      throw Object.assign(job, { state: 'error', error });
    }
    const former = config.enginePath,
      restart = engine.state === 'ready';
    if (restart) await engine.stop();
    const next = { ...config, enginePath: kept.enginePath };
    await atomicJson(configPath, next);
    config = next;
    if (restart) {
      job.step = `Chargement du modèle sur llama.cpp ${kept.tag}…`;
      // start() returns once the program is launched: the model itself is waited for, loaded or
      // failed (a build that cannot load it, an argument it does not know), before it is kept.
      let failure = '';
      try {
        await engine.start(config);
        const deadline = Date.now() + 330000;
        while (engine.state === 'loading' && !closing && !leaving && Date.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 250));
        // (0.6.390) The application closing while the model loads: stopped on purpose too, as below. It was
        // counted against the build (« ne démarre pas avec le modèle »), the engine of before put back in the
        // settings: the installation was to be asked again. And a stop waited for that load to end (330 s).
        if ((closing || leaving) && engine.state === 'loading') {
          const error = `Application fermée pendant le chargement du modèle sur llama.cpp ${kept.tag}.`;
          Object.assign(job, { state: 'error', step: '', error });
          return;
        }
        // Stopped meanwhile on purpose (the Studio took the card): nothing said against the build,
        // which stays and is tried at the next start. A failure is the engine's error, or a load
        // that never ends.
        if (engine.state === 'error' || engine.state === 'loading') {
          const said = engine.logs.findLast(line => /error|failed|unknown|invalid/i.test(line));
          failure = (engine.error || 'le modèle n’a pas fini de charger.') + (said ? ` (${said.slice(0, 300)})` : '');
        }
      } catch (error) {
        failure = error.message;
      }
      if (failure) {
        await engine.stop().catch(() => {});
        // Only the engine goes back: a setting saved meanwhile stays.
        const restored = { ...config, enginePath: former };
        await atomicJson(configPath, restored);
        config = restored;
        if (!closing) await engine.start(config).catch(() => {});
        Object.assign(job, {
          state: 'error',
          step: '',
          error: `llama.cpp ${kept.tag} (${kept.label}) ne démarre pas avec le modèle : ${failure} Le moteur d’avant est remis.`,
        });
        return;
      }
    }
    Object.assign(job, { state: 'done', step: '', used: true });
  }
  let url;
  let saving = false;

  const updateController = new AbortController();
  let updates = Promise.resolve({ available: false });
  let controlResponse = null,
    controlledOnce = false,
    controlTimer;
  /** The project a request names (its conversation's), Conversations when it names none. */
  const projectOf = value => {
    try {
      return projectId(value || 'inbox');
    } catch {
      return 'inbox';
    }
  };
  async function includeTools(payload, body, { prune = null } = {}) {
    // The references of the conversation's project; those it names stay in the list.
    const project = projectOf(body?.project),
      cited = citedNumbers(body?.messages),
      // The words of the small local model, or those of a large remote one (lib/model-wording.mjs).
      wording = wordingOf(chat.connection);
    // A large model gets its own consigne and the facts of the results (the page's history unchanged).
    if (wording === CAPABLE) payload.messages = capableMessages(payload.messages, { vision: chat.vision });
    else payload.messages = localResults(payload.messages);
    // What the user wrote last, where the facts of their takes are added below.
    const isWritten = message => message?.role === 'user' && !message.internal,
      written = payload.messages[(body.messages ?? []).findLastIndex(isWritten)];
    // A message answered (not a count of the context): too many references for the model's
    // list, the least used are removed from the disk (copies, never the user's originals), and
    // `prune` is told which.
    if (prune) {
      const removed = await resources.prune(project, { cited }).catch(error => {
        console.error('Références :', error.message);
        return [];
      });
      if (removed.length) prune(removed);
    }
    const active = await resources.catalog(project);
    const context = resourceCatalogPrompt(active, { cited, wording });
    // (A capable model is given it below, with what it is told of the takes.)
    if (context && wording !== CAPABLE) {
      if (payload.messages[0]?.role === 'system')
        payload.messages[0] = { ...payload.messages[0], content: payload.messages[0].content + context };
      else payload.messages.unshift({ role: 'system', content: context });
    }
    const definitions = [];
    const toolConfig = generation.config;
    generation.syncCapabilities();
    // Tools only advertise sources this conversation really holds, so the model is never asked
    // for a run_id, attached image or resource that does not exist.
    const conversationId =
      typeof body.conversationId === 'string' &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(body.conversationId)
        ? body.conversationId
        : null;
    // Not saved yet, the conversation is in the project the page names (its takes are numbered there).
    if (conversationId) namedProjects.set(conversationId, project);
    const runs = conversationId ? (await gallery.list(conversationId, { includeImages: false, trashed: true })).runs : [];
    // The takes of the project by their number (« PRISE n »), this conversation's and the others'. (0.6.944) Those the
    // user speaks of by their marks (« mes favoris », « celles que je n'aime pas »), told with their message.
    const numbered = await projectTakes(conversationId, project),
      asked = marksAsked(body.messages),
      marked = markedTakes(numbered, asked, wording === CAPABLE ? {} : { per: LISTED }),
      missing = marked.filter(section => !section.total && asked.includes(section.mark)).map(section => section.mark),
      opinions = marked.length
        ? markedText(marked, {
            wording,
            place: await projectName(project),
            elsewhere: await markedElsewhere(missing, project),
          })
        : '';
    if (wording !== CAPABLE) payload.messages = callsByNumber(payload.messages, numbered, active);
    // A capable model: at the end of the user's last message, after the consigne, the tools and
    // the history its provider keeps in cache. In the consigne, each project changed the start
    // of every request (0.6.44: nothing read again from the cache on going to another project).
    // After the references, the latest take of the conversation and the one on the user's screen
    // (`screen`, from the page): told nowhere, « la dernière prise » was read as the one before,
    // and a remark on a video just made was answered with an image (17/11).
    // (0.6.811) And the one looked at before, no longer on screen (`lookedBefore`): a fact, in a line.
    // (0.6.944) The local model too, of the takes spoken of by their marks: after what both read once and keep.
    const told = wording === CAPABLE ? context + takesContext(runs, body.messages, body.screen, body.lookedBefore) : '',
      at = payload.messages.indexOf(written);
    if ((told || opinions) && at >= 0)
      payload.messages[at] = {
        ...written,
        content:
          typeof written.content === 'string'
            ? written.content + told + opinions
            : [...written.content, { type: 'text', text: (told + opinions).trimStart() }],
      };
    // (0.6.100) The earlier creations the tools of the local model list: the latest, and those the last
    // exchange or the user's message name (lib/listed-takes.mjs), no longer every one made since the
    // conversation began. A large model is given no list: its tools are the same at every request.
    const shown =
      wording === CAPABLE
        ? { runs }
        : listedSources({
            runs,
            takes: numbered,
            messages: body.messages,
            screen: screenOf(body.screen),
            // (0.6.811) The take looked at before, no longer on screen: listed as it was when it was sent as `screen`.
            before: screenOf(body.lookedBefore),
            marked: marked.flatMap(section => section.takes.map(item => item.take)),
          });
    if (
      toolConfig.enabled &&
      body.tools !== false &&
      (runtime.turns.get(body.turnId) || 0) < toolConfig.maxIterations
    ) {
      // (0.6.510) A film longer than one clip is handed over to the Bobine (lib/film-tool.mjs). (0.6.710) In the Studio
      // too, since its field « Demandez un film, une suite… » went (Léo, 05/12): the small window lays it on the bobine
      // open (public/app.js, filmHere), the Chat in a new one.
      let made, available;
      definitions.push(
        // (0.6.672, cloud-moteur) Adaptées à la table des modèles : inchangées pour qui n'a rien choisi.
        ...(made = await director.adapt(await runtime.tools.definitions(available = {
          images: chatImageUrls(body.messages).length,
          resources: active.map(({ id, type, reference }) => ({ id, type, reference })),
          takes: numbered.map(({ take, mediaType }) => ({ take, mediaType })),
          // Only native results can be passed to a workflow as an original file.
          outputs: shown.runs
            .filter(run => run.provider === 'native')
            .map(run => ({
              id: run.id,
              mediaType: run.mediaType || 'image',
              count: run.outputs.length,
              workflowId: run.workflowId,
              take: run.outputs[0]?.take,
              numbered: run.outputs.every(output => output.removed || Number.isInteger(output.take)),
              draft:
                run.mediaType === 'video' && run.parameters?.stage === 'draft' && Boolean(run.parameters?.replay_args),
            })),
        }, { wording }), { available, capable: wording === CAPABLE })),
      );
      // (Offered with the videos alone: where no model makes one, there is no film to lay.)
      if (made.some(item => item.function.name === 'create_video'))
        definitions.push(filmToolFor({ capable: wording === CAPABLE, clips: made.clips }));
      // (0.6.603, l'atelier, étape 3) A message that names takes (« [Prise 183] »): what Moodix AI understood of each,
      // or a question between two of them, answered in a block « Compris » of the page (lib/remarks-tool.mjs).
      definitions.push(...takeToolsFor(body.messages, { capable: wording === CAPABLE }));
      // (0.6.944) « Mets la prise 2 dans mes favoris »: the mark set by the page, as on a tile (lib/marked-takes.mjs).
      const marking = markToolFor(body.messages, { capable: wording === CAPABLE });
      if (marking) definitions.push(marking);
      // (0.6.947) « Trois variantes »: the local model, held to what its tools say, must write them all.
      if (wording !== CAPABLE) withImagesAsked(definitions, imagesAsked(body.messages));
    }
    // A capable model reads by number, with the same two definitions at every request of every
    // conversation (the cache of its provider); the server answers a number or a run_id that is none.
    if (wording === CAPABLE) {
      if (chat.vision && body.resources !== false && readsOf(body.turnId) < READS_PER_TURN)
        definitions.push(capableResourceTool, capableOutputTool);
    } else if (active.length && chat.vision && body.resources !== false && readsOf(body.turnId) < READS_PER_TURN) {
      definitions.push(localResourceTool(active, READS_PER_TURN - readsOf(body.turnId)));
    }
    const outputDefinition = wording === CAPABLE ? null : outputToolFor(shown.runs, shown.read);
    if (chat.vision && outputDefinition && body.resources !== false && readsOf(body.turnId) < READS_PER_TURN)
      definitions.push(outputDefinition);
    if (definitions.length) {
      payload.tools = definitions;
      payload.tool_choice = 'auto';
      payload.parallel_tool_calls = false;
    }
    return definitions;
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    const send = (status, body) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    try {
      const expected = new URL(url);
      const allowedHosts = [expected.host, `localhost:${expected.port}`];
      if (!allowedHosts.includes(req.headers.host)) throw problem('Hôte refusé.', 403);
      if (req.headers.origin && ![url, `http://localhost:${expected.port}`].includes(req.headers.origin))
        throw problem('Origine refusée.', 403);
      if (req.headers['sec-fetch-site'] === 'cross-site') throw problem('Requête externe refusée.', 403);
      const requestURL = new URL(req.url, url),
        path = requestURL.pathname;
      // The tab of the page asking (0.6.86): the one that started a generation is there while it asks
      // (heard only once its key is checked, below: anything else could keep it there, 0.6.87).
      const tab = String(req.headers['x-moodix-tab'] || '').slice(0, 64);
      const previewMatch = path.match(/^\/media\/previews\/([0-9a-f-]{36})$/);
      if (previewMatch) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, previewMatch[1], 'conversation-preview');
        if (!preferences.saveHistory) throw problem('L’historique est désactivé.', 403);
        let cover;
        try {
          cover = await coverOf(previewMatch[1]);
        } catch (error) {
          if (!error.nothingToShow) throw error;
          // Nothing to show (a conversation whose creations are videos without a thumbnail
          // yet): an empty answer, which the page takes as « no cover », not an error.
          res.writeHead(204);
          return res.end();
        }
        res.writeHead(200, { 'Content-Type': cover.mime, 'Content-Length': cover.bytes.length });
        return res.end(req.method === 'HEAD' ? undefined : cover.bytes);
      }
      const livePreview = path.match(/^\/media\/job-preview\/([0-9a-f-]{36})\/[0-9]{1,6}$/);
      if (livePreview) {
        if (req.method !== 'GET') throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, livePreview[1], 'job-preview');
        // Whatever number was asked, the picture so far: the job may have moved on, or ended.
        const picture = runtime.preview(livePreview[1]);
        if (!picture) {
          res.writeHead(204);
          return res.end();
        }
        res.writeHead(200, {
          'Content-Type': picture.mime,
          'Content-Length': picture.bytes.length,
          'Cache-Control': 'no-store',
        });
        return res.end(picture.bytes);
      }
      const thumb = path.match(/^\/media\/thumbs\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([0-9]{1,3})$/);
      if (thumb) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, thumb.slice(1).join('/'), 'thumb');
        const bytes = await thumbnails.read(Thumbnails.key(thumb[1], thumb[2], thumb[3]));
        // Written once and never changed: the browser keeps it.
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': bytes.length,
          'Cache-Control': 'private, max-age=31536000, immutable',
        });
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      }
      // (0.6.459) The film of a take (filmOf): its wave, and where the strip of its pictures is.
      const film = path.match(/^\/media\/films\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([0-9]{1,3})$/);
      if (film) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, film.slice(1).join('/'), 'film');
        const { wave, frames } = await filmOf(film[1], film[2], film[3]),
          body = Buffer.from(JSON.stringify({ ...wave, frames, ...(frames ? { stripUrl: stripUrl(film[1], film[2], film[3]) } : {}) }));
        // Read once and never changed: the browser keeps it.
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': body.length,
          'Cache-Control': 'private, max-age=31536000, immutable',
        });
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      // (0.6.622) The wave of a sound for its tile in the Archives (waveOf): { levels } from 0 to 1, or { levels: null }
      // when its file cannot be read (gone, of another kind), said so without an error: the tile keeps a flat wave.
      // (0.6.623) The ZIP of the takes chosen in the Archives (POST /api/takes/zip): written as it is sent, each file
      // read in its turn, its length said first.
      const zip = path.match(/^\/media\/zips\/([0-9a-f-]{36})$/);
      if (zip) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, zip[1], 'zip');
        const kept = zips.get(zip[1]);
        if (!kept) throw problem('Cette archive n’est plus là : choisissez de nouveau les prises.', 404);
        const name = `Moodix · ${kept.files.length} ${kept.files.length > 1 ? 'prises' : 'prise'}.zip`;
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Length': zipLength(kept.files),
          // (Its name in plain letters for an old browser, whole in UTF-8 for the others.)
          'Content-Disposition':
            `attachment; filename="${name.replace('·', '-')}"; filename*=UTF-8''` + encodeURIComponent(name),
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') return res.end();
        try {
          await sendZip(res, kept.files);
          res.end();
        } catch (error) {
          // (Half sent: cut, the browser says the download failed.)
          if (error.name !== 'AbortError') console.error('Archive des prises :', error.message);
          res.destroy();
        }
        return;
      }
      const wave = path.match(/^\/media\/waves\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([0-9]{1,3})$/);
      if (wave) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, wave.slice(1).join('/'), 'wave');
        const levels = await waveOf(wave[1], wave[2], Number(wave[3])),
          body = Buffer.from(JSON.stringify({ levels }));
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': body.length,
          // The file of a take never changes: the browser keeps what was read of it, not what could not be.
          'Cache-Control': levels ? 'private, max-age=31536000, immutable' : 'no-store',
        });
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      const strip = path.match(/^\/media\/strips\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([0-9]{1,3})$/);
      if (strip) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, strip.slice(1).join('/'), 'strip');
        const bytes = await thumbnails.strip(Thumbnails.key(strip[1], strip[2], strip[3]));
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': bytes.length,
          'Cache-Control': 'private, max-age=31536000, immutable',
        });
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      }
      // (0.6.517) A sound brought from the computer for the bobines of a project (importedView): its file, its wave.
      const imported = path.match(/^\/media\/montage-(sounds|waves)\/(inbox|[0-9a-f-]{36})\/([0-9a-f-]{36}\.wav)$/);
      if (imported) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        const part = imported[1] === 'sounds' ? 'montage-sound' : 'montage-wave';
        checkKey(requestURL, imported[2] + '/' + imported[3], part);
        if (imported[1] === 'sounds') {
          await sendResourceMedia(req, res, await montageSounds.media(imported[2], imported[3]));
          return;
        }
        const { wave } = await montageSounds.info(imported[2], imported[3]),
          body = Buffer.from(JSON.stringify({ ...wave, frames: 0 }));
        // Written once and never changed: the browser keeps it.
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': body.length,
          'Cache-Control': 'private, max-age=31536000, immutable',
        });
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      const attached = path.match(/^\/media\/attachments\/([0-9a-f-]{36})\/([a-z0-9.-]{1,90})$/);
      if (attached) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, attached[1] + '/' + attached[2], 'attachment');
        await sendResourceMedia(req, res, await history.attachment(attached[1], attached[2]));
        return;
      }
      const generated = path.match(/^\/media\/generated\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([0-9]+)$/);
      if (generated) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, generated.slice(1).join('/'), 'generated');
        const record = await gallery.get(generated[1], generated[2], { includeImages: false }),
          source = record.outputs[Number(generated[3])]?.source;
        if (!source) throw problem('Sortie introuvable.', 404);
        if (record.provider !== 'native')
          throw problem('Original ComfyUI non disponible : seule la copie compressée est conservée.', 410);
        await sendOriginal(req, res, await generatedMedia(outputDir, source));
        return;
      }
      // (0.6.527) The picture of an object in 3D (pictureUrl): the PNG beside its GLB; nothing for another take.
      const pictured = path.match(/^\/media\/pictures\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([0-9]{1,3})$/);
      if (pictured) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, pictured.slice(1).join('/'), 'picture');
        const record = await gallery.get(pictured[1], pictured[2], { includeImages: false }),
          object = record.mediaType === 'object' && record.provider === 'native',
          picture = object ? objectPicture(record.outputs[Number(pictured[3])]?.source) : null;
        if (!picture) throw problem('Sortie introuvable.', 404);
        await sendResourceMedia(req, res, await generatedMedia(outputDir, picture));
        return;
      }
      const media = path.match(/^\/media\/resources\/([0-9a-f-]{36})\/(original|preview)$/);
      if (media) {
        if (!['GET', 'HEAD'].includes(req.method)) throw problem('Méthode non prise en charge.', 405);
        checkKey(requestURL, media[1], media[2]);
        await sendResourceMedia(req, res, await resources.media(media[1], media[2]));
        return;
      }
      if (req.method === 'GET' && staticFiles.has(path)) {
        const { contents, mime } = frontend.get(path);
        res.writeHead(200, { 'Content-Type': mime });
        return res.end(contents);
      }
      if (path === '/api/bootstrap' && req.method === 'GET') {
        // Who answers on this port, for the launcher and the update installer: said from memory
        // alone. The page's answer below reads the workflow catalog and checks its files, which
        // takes most of a second, and several at once while the model loads.
        if (requestURL.searchParams.get('brief') === '1')
          return send(200, {
            application: 'atelier-local',
            ...sources,
            controlled: !!controlResponse,
            token,
            status: status(),
            version: applicationVersion,
            updateNonce: process.env.ATELIER_UPDATE_NONCE || '',
            updating: applyingUpdate,
            // (0.6.388) Its process: the launcher that replaces this instance waits for its end.
            pid: process.pid,
          });
        // (0.6.601) Never the catalog of the models of creation here (generation.snapshot: 2.2 s of the 4.5 s of a
        // start on his computer, measured on 4/12): the page reads it from /api/generation, which it asks just after
        // (workflowsUI.refresh), and nothing of the start waits for it any more. The settings of generation and the
        // state of its engine are in memory: said as before.
        // (0.6.356) A list of the models that cannot be read (its file damaged) is none listed, and said: it
        // failed this answer, and the page then showed « Impossible de joindre le serveur local. », nothing
        // working. Its file is left as it is.
        let listed = [],
          modelsWarning = '';
        try {
          listed = await models.list();
        } catch (error) {
          console.error('Liste des modèles illisible :', error.message);
          modelsWarning =
            'La liste de vos modèles enregistrés est illisible (models.json) : elle n’est pas affichée, ' +
            'et son fichier est laissé tel quel.';
        }
        return send(200, {
          application: 'atelier-local',
          ...sources,
          controlled: !!controlResponse,
          token,
          config,
          instructions,
          models: listed,
          modelName:
            listed.find(item => item.modelPath === config.modelPath && item.projectorPath === config.projectorPath)
              ?.name || modelFolderName(config.modelPath),
          preferences,
          status: status(),
          generation: generation.config,
          runner: generation.status(),
          platform: process.platform,
          warning: configWarning || modelsWarning,
          version: applicationVersion,
          updateNonce: process.env.ATELIER_UPDATE_NONCE || '',
          updating: applyingUpdate,
        });
      }
      if (!path.startsWith('/api/')) throw problem('Page introuvable.', 404);
      if (req.headers.authorization !== `Bearer ${token}`) throw problem('Accès refusé. Rechargez la page.', 401);
      runtime.seen(tab);
      if (req.method === 'GET' && path === '/api/generation') return send(200, await generation.snapshot());
      if (path === '/api/lifecycle' && req.method === 'GET') {
        if (closing || controlResponse) throw problem('Une fenêtre contrôle déjà cette application.', 409);
        controlResponse = res;
        controlledOnce = true;
        clearTimeout(controlTimer);
        req.socket.setTimeout(0);
        res.setTimeout(0);
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson',
          'Cache-Control': 'no-store',
          'X-Accel-Buffering': 'no',
        });
        const heartbeat = () => {
          if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify({ state: 'running' }) + '\n');
        };
        heartbeat();
        const keepalive = setInterval(heartbeat, controlHeartbeatMs);
        keepalive.unref();
        res.once('close', () => {
          clearInterval(keepalive);
          if (controlResponse === res) controlResponse = null;
          if (!closing) {
            clearTimeout(controlTimer);
            controlTimer = setTimeout(() => {
              void stopApplication().catch(console.error);
            }, controlReconnectMs);
            controlTimer.unref();
          }
        });
        return;
      }
      if (path === '/api/updates/install' && req.method === 'GET') {
        if (!applyingUpdate && installState.state === 'idle') {
          try {
            return send(200, JSON.parse(await readFile(join(dataDir, 'update-status.json'), 'utf8')));
          } catch {}
        }
        return send(200, installState);
      }
      if (path === '/api/updates/session' && req.method === 'GET')
        return send(200, applyingUpdate ? null : sessionView(await keptUpdateSession(dataDir)));
      if (path === '/api/updates' && req.method === 'GET') {
        // Asked again from the update button: a failed check (offline) never hides a known update.
        if (requestURL.searchParams.get('refresh') === '1' && updateChecker && !applyingUpdate) {
          const fresh = await updateChecker({ signal: updateController.signal }).catch(() => ({ available: false }));
          if (fresh.available || !(await updates).available) updates = Promise.resolve(fresh);
        }
        return send(200, await updates);
      }
      if (path === '/api/llama' && req.method === 'GET')
        return send(200, { ...llamaBuilds.status(), ours: llamaBuilds.owns(config.enginePath) });
      // (0.6.662) Whether a llama.cpp more recent than the one in use is out: the newest official version (GitHub asked
      // at most once an hour), and the one of the build Moodix installed (its folder says it). A refusal of GitHub is
      // said in `error`, never as a failure of the page.
      if (path === '/api/llama/news' && req.method === 'GET') {
        const ours = llamaBuilds.owns(config.enginePath);
        let offer = null,
          error = '';
        try {
          offer = await llamaBuilds.check();
        } catch (failure) {
          error = failure.message;
        }
        return send(200, {
          engine: Boolean(config.enginePath),
          ours,
          installed: ours ? (/[\\/](b\d+)-[^\\/]+[\\/]/i.exec(config.enginePath)?.[1] ?? '') : '',
          latest: offer?.tag ?? '',
          label: offer?.candidates[0]?.label ?? '',
          size: offer?.candidates[0]?.size ?? 0,
          error,
        });
      }
      // (0.6.663) What this computer is (`brief`: without the disk of the models), and its measures since `since`.
      if (path === '/api/system' && req.method === 'GET') {
        const info = await systemLive.info({ disk: requestURL.searchParams.get('brief') !== '1' });
        // (Cartes graphiques) Where each engine runs, reckoned again for the curves (the card they measure).
        void gpuPlanner.plan().catch(() => {});
        return send(200, info ?? {});
      }
      if (path === '/api/system/live' && req.method === 'GET')
        return send(200, systemLive.live(Number(requestURL.searchParams.get('since')) || 0));
      // (0.6.451) La dictée: whether its model is here, its download, its engine and its settings.
      if (path === '/api/dictation' && req.method === 'GET') return send(200, await dictation.status());
      // (0.6.570) The shortcut on the Desktop: whether it can be offered here, whether it is there already.
      if (path === '/api/shortcut' && req.method === 'GET') return send(200, await desktopShortcut.status());
      // (0.6.591) The first launch: Python and its libraries, the folder of the models and the room of its disk.
      if (path === '/api/setup' && req.method === 'GET') return send(200, await setupView(generation));
      if (path === '/api/components' && req.method === 'GET') {
        // The Update tab asks once when it opens and again on its button: two at once share one answer.
        componentsCheck ||= (async () =>
          componentVersions({
            config,
            pythonPath: generation.config.pythonPath || '',
            runtimeDir: generation.environment.directory,
            ...(spawnProcess ? { run: (command, args, options) => runVersion(command, args, { ...options, spawnProcess }) } : {}),
          }))().finally(() => {
          componentsCheck = null;
        });
        return send(200, { version: applicationVersion, components: await componentsCheck });
      }
      if (path === '/api/downloads' && req.method === 'GET')
        return send(200, { job: generation.downloads.status(), hasToken: await generation.downloads.hasToken() });
      // (0.6.681) The licence of each model, its files here or not: the line « Licence » of its page in the settings.
      // (0.6.751) From the workflows as written: their files are not checked for it (definitions).
      if (path === '/api/model-licenses' && req.method === 'GET')
        return send(
          200,
          licensesByWorkflow(await generation.catalog.definitions(), await generation.downloads.catalog()),
        );
      if (path === '/api/models' && req.method === 'GET') return send(200, await libraryView());
      // (0.6.660) « Conseillé pour votre carte »: null when nothing is advised here (the block is not shown).
      if (path === '/api/llm/advice' && req.method === 'GET') return send(200, await llmAdvice.view());
      if (path === '/api/remote' && req.method === 'GET') return send(200, await remoteView());
      // What the bar of the chat offers for the remote model in use (its models, their efforts); null for the local one.
      if (path === '/api/remote/options' && req.method === 'GET')
        return send(200, {
          options: await chat.options({
            again: requestURL.searchParams.get('again') === '1',
            // A service that never answers leaves the menu with what stopped it, not waiting.
            signal: AbortSignal.timeout(30000),
          }),
        });
      if (path === '/api/status' && req.method === 'GET') return send(200, status());
      // (0.6.671, cloud-moteur) La table des modèles et les comptes cloud (lib/model-routes.mjs).
      if (path.startsWith('/api/capabilities') || path.startsWith('/api/cloud')) {
        const given = req.method === 'POST' ? await jsonBody(req) : null;
        return send(200, await capabilityRoutes(req.method, path, requestURL.searchParams, given));
      }
      if (req.method === 'GET' && path === '/api/resources')
        return send(200, { resources: (await resources.list()).map(resourceView) });
      // An attached image as the user gave it, stored before the message is sent.
      if (path === '/api/attachments' && req.method === 'POST') {
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        if (clearingHistory) throw problem('Suppression de l’historique en cours.', 409);
        const conversationId = String(req.headers['x-conversation-id'] || '');
        const stored = await history.addOriginal(conversationId, req);
        return send(201, { ...stored, view: attachmentUrl(conversationId, stored.file) });
      }
      if (path === '/api/gallery/thumbnail' && req.method === 'POST') {
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        if (clearingHistory) throw problem('Suppression de l’historique en cours.', 409);
        const conversationId = String(req.headers['x-conversation-id'] || '');
        const parts = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 400 * 1024) throw problem('Vignette trop lourde.', 413);
          parts.push(chunk);
        }
        let runId = String(req.headers['x-run-id'] || ''),
          index = Number(req.headers['x-output-index'] || 0);
        if (req.headers['x-preview'] === '1') {
          // The cover of a conversation: the server knows which creation it shows.
          const cover = await coverOf(conversationId);
          if (cover.kind !== 'generation' || cover.thumbnail) return send(200, {});
          runId = cover.runId;
          index = 0;
        }
        const record = await gallery.get(conversationId, runId, { includeImages: false });
        if (record.provider !== 'native' || !record.outputs[index]?.source) throw problem('Sortie introuvable.', 404);
        // `X-Replace`: made again, the one kept being black (see public/thumbnails.mjs).
        await thumbnails.write(Thumbnails.key(conversationId, runId, index), Buffer.concat(parts), {
          replace: req.headers['x-replace'] === '1' && req.headers['x-preview'] !== '1',
        });
        // (0.6.598) `X-Colors`: its colours, for the gradient shown while a take loads (2 to 4 `#rrggbb`, separated by
        // commas). Anything else is left aside, the thumbnail kept all the same.
        const colors = thumbnailColors(req.headers['x-colors']);
        if (colors) thumbnails.paint(Thumbnails.key(conversationId, runId, index), colors);
        return send(201, { thumbUrl: thumbUrl(conversationId, runId, index) });
      }
      // (0.6.451) What was said into the microphone, as a WAV the page made (PCM 16 bits, mono, 16 kHz, two
      // minutes at most): its text. The sound is kept nowhere, and given up when the page closes the request.
      if (path === '/api/dictation/transcribe' && req.method === 'POST') {
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        if (Number(req.headers['content-length'] || 0) > DICTATION_BYTES)
          throw problem('La dictée dure deux minutes au plus.', 413);
        const parts = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > DICTATION_BYTES) throw problem('La dictée dure deux minutes au plus.', 413);
          parts.push(chunk);
        }
        const left = new AbortController();
        res.once('close', () => left.abort());
        return send(200, await dictation.transcribe(Buffer.concat(parts), { signal: left.signal }));
      }
      // (0.6.720) La voix: its state, a recording kept (its sound, one sent as it is) (lib/voice-routes.mjs).
      const busyNow = () => applyingUpdate || closing || relaunching,
        named = (conversation, project) => namedProjects.set(conversation, projectOf(project));
      if (await voiceRequest({ voice, path, req, res, url: requestURL, send, busy: busyNow, nameProject: named }))
        return;
      // (0.6.548) The maquette of a video (lib/maquette.mjs): what the cube lacks, the depths of a scene for the page.
      if (req.method === 'GET' && path === '/api/studio/maquette') return send(200, await maquette.status());
      const sceneRead = req.method === 'GET' && path.match(/^\/api\/studio\/scene\/([0-9a-f]{64})$/);
      if (sceneRead) {
        const depths = await readFile(maquette.depths(sceneRead[1])).catch(() => null);
        if (!depths) throw problem('Maquette introuvable.', 404);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': depths.length,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return void res.end(depths);
      }
      // (0.6.549) The frames of its guide, drawn by the page for a proposal (X-Request-Id): checked, written as a
      // video, given to that proposal, which checks its size and its length against its job.
      if (path === '/api/studio/guide' && req.method === 'POST') {
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        if (Number(req.headers['content-length'] || 0) > GUIDE_MOST_BYTES) throw problem('Maquette trop lourde.', 413);
        const requestId = String(req.headers['x-request-id'] || '');
        runtime.guideWanted(requestId);
        const parts = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > GUIDE_MOST_BYTES) throw problem('Maquette trop lourde.', 413);
          parts.push(chunk);
        }
        const left = new AbortController();
        res.once('close', () => left.abort());
        const guide = await maquette.guide(Buffer.concat(parts), { signal: left.signal });
        return send(200, runtime.attachGuide(requestId, guide));
      }
      const attachmentRead = req.method === 'GET' && path.match(/^\/api\/attachments\/([0-9a-f-]{36})\/([a-z0-9.-]{1,90})$/);
      if (attachmentRead) {
        await sendResourceMedia(req, res, await history.attachment(attachmentRead[1], attachmentRead[2]));
        return;
      }
      if (path === '/api/resources/upload' && req.method === 'POST') {
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        let name;
        try {
          name = decodeURIComponent(req.headers['x-resource-name'] || '');
        } catch {
          throw problem('Nom de fichier invalide.');
        }
        const resource = await resources.add(req, {
          name,
          mime: (req.headers['content-type'] || '').split(';')[0],
          length: req.headers['content-length'],
          // The project of the conversation (the Studio, a chat): its references are shared there.
          project: String(req.headers['x-resource-project'] || 'inbox'),
        });
        // The same file already kept in this project: that reference (`existing`), not a new one.
        return send(resource.existing ? 200 : 201, resourceView(resource));
      }
      // (0.6.517) A file of the computer dropped on the track « Audio » of the Bobine: its sound copied beside the
      // bobines of the project (lib/montage-sounds.mjs), no take of it. The page lays it on its bobine.
      if (path === '/api/montages/import-sound' && req.method === 'POST') {
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        let name, project;
        try {
          name = decodeURIComponent(req.headers['x-sound-name'] || '');
          project = projectId(decodeURIComponent(req.headers['x-sound-project'] || 'inbox'));
        } catch (error) {
          throw error.status ? error : problem('Nom de fichier invalide.');
        }
        if (project !== 'inbox') await projects.require(project);
        const sound = await montageSounds.add(req, { project, name, length: req.headers['content-length'] });
        return send(201, importedView(project, sound));
      }
      // (0.6.695, « Amener la bobine ») An image of the computer given to the sheet of a character or a place: a take of
      // the conversation of the Studio, in the folder of the outputs (lib/distribution.mjs keepPicture), numbered in its
      // project as any take. The Distribution keeps takes only.
      if (path === '/api/distribution/import' && req.method === 'POST') {
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        let name, project;
        try {
          name = decodeURIComponent(req.headers['x-cast-name'] || '').trim().slice(0, 120) || 'Image importée';
          project = projectId(decodeURIComponent(req.headers['x-cast-project'] || 'inbox'));
        } catch (error) {
          throw error.status ? error : problem('Nom de fichier invalide.');
        }
        const conversationId = String(req.headers['x-cast-conversation'] || '');
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(conversationId)) throw problem('Conversation invalide.');
        if (project !== 'inbox') await projects.require(project);
        namedProjects.set(conversationId, project);
        const kept = await keepPicture(req, {
          mime: (req.headers['content-type'] || '').split(';')[0],
          length: req.headers['content-length'],
          folder: outputDir,
        });
        const record = await gallery.put(
          {
            id: randomUUID(),
            conversationId,
            provider: 'native',
            mediaType: 'image',
            workflowId: 'image-importee',
            workflowName: 'Image importée',
            prompt: name,
            parameters: { width: kept.width, height: kept.height },
            createdAt: new Date().toISOString(),
            outputs: [{ source: kept.source, width: kept.width, height: kept.height }],
          },
          { persist: preferences.saveHistory },
        );
        return send(201, galleryView(record));
      }
      if (req.method === 'GET' && path === '/api/tools/actions') return send(200, await runtime.tools.actions());
      // The Studio: where its results are kept, and the style LoRAs of the loras folders.
      if (req.method === 'GET' && path === '/api/studio') {
        // Asked together: the workflows and the LoRAs are both read from the disk.
        const [tools, styles, presets, video, cloud] = await Promise.all([
          // (0.6.480) With what each shipped model this computer lacks would download: the Studio draws it too.
          runtime.tools.studio({ offers: lacking => generation.downloads.offers(lacking) }),
          generation.styles(),
          studioPresets.all(),
          // (0.6.461, Bobine Pro, B04) The models a take of the Bobine may be made with, one by family.
          runtime.tools.videoModels(),
          // (0.6.714) The CLOUD models of an account that creates, without waiting for the network
          // (lib/studio-cloud.mjs): none without one, and the Studio is as before.
          studioCloud({ cloud: cloudCreations, choices: modelChoices }).catch(() => null),
        ]);
        // (0.6.480) While the generation engine starts (ten seconds at each launch, minutes the first time it is
        // installed), no model is ready yet: said (`engine`), so that the Studio says it starts. It showed « Aucun
        // modèle prêt : vérifiez Paramètres › Modèles » meanwhile, on a computer that has them all (27/11).
        const engine = generation.status();
        // `presets`: the settings saved for each model (« Enregistrer »).
        return send(200, {
          enabled: generation.config.enabled === true,
          tools: withCloud(tools, cloud),
          // (0.6.714) A catalogue still being read: the page asks for them again a moment later.
          ...(cloud?.later ? { cloudLater: true } : {}),
          styles,
          // (0.6.549) Those that are no style (« Layout to Render »): greyed in its list, why in their bubble.
          stylesHeld: await generation.heldStyles(styles),
          presets,
          video,
          ...(engine.state === 'ready' || engine.recovering
            ? {}
            : { engine: { state: engine.state, ...(engine.error ? { error: String(engine.error) } : {}) } }),
        });
      }
      if (req.method === 'GET' && path === '/api/tools/job') {
        // With what a page draws its card (`proposal`): one reloaded meanwhile follows it again (0.6.82).
        const job = runtime.status({ view: true });
        return send(
          200,
          job && {
            ...job,
            ...(job.record ? { record: galleryView(job.record) } : {}),
            // Its number is in the address: the page loads each new picture once.
            ...(job.preview
              ? { previewUrl: `/media/job-preview/${job.id}/${job.preview}?key=${mediaKey(job.id, 'job-preview')}` }
              : {}),
          },
        );
      }
      // The Sortie of the Studio: the creations of every conversation of a project, the newest
      // first, the open one too (even before it is saved). Without the history, the open one alone.
      // (0.6.136) The montages of a project, then one of them by its identifier.
      // (0.6.517) The sounds brought from the computer for the bobines of a project, as the Bobine plays them.
      if (req.method === 'GET' && path.startsWith('/api/montage-sounds/')) {
        const project = projectId(decoded(path.slice('/api/montage-sounds/'.length)));
        return send(200, { sounds: (await montageSounds.list(project)).map(sound => importedView(project, sound)) });
      }
      // (« Exporter tout seul ») The files a bobine keeps by itself, where they are in the folder of the outputs, and
      // what is being made of them: { state, takes, assembly, error } (lib/reel-export.mjs). Before the route below,
      // which would read « autoexport » as a project.
      if (req.method === 'GET' && path === '/api/montages/autoexport') {
        const id = requestURL.searchParams.get('id') ?? '';
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw problem('Bobine invalide.');
        return send(200, await reels.status(projectId(requestURL.searchParams.get('project')), id));
      }
      // (0.6.690) The Distribution of a project: its characters and places (lib/distribution.mjs).
      if (req.method === 'GET' && path.startsWith('/api/distribution/'))
        return send(200, await distribution.read(projectId(decoded(path.slice('/api/distribution/'.length)))));
      if (req.method === 'GET' && path.startsWith('/api/montages/')) {
        const [project, id, more] = path.slice('/api/montages/'.length).split('/').map(decoded);
        if (more !== undefined) throw problem('Bobine introuvable.', 404);
        if (id === undefined) return send(200, { montages: await montages.list(project) });
        return send(200, await montages.read(project, id));
      }
      if (req.method === 'GET' && path.startsWith('/api/project-gallery/')) {
        const project = projectId(decoded(path.slice('/api/project-gallery/'.length))),
          open = requestURL.searchParams.get('conversation'),
          includeImages = requestURL.searchParams.get('images') !== '0',
          ids = new Set(open ? [open] : []);
        // (0.6.598) From the summaries and the index of the takes kept in memory, as the Archives.
        if (preferences.saveHistory)
          for (const item of (await history.summaries()).conversations)
            if ((item.projectId || 'inbox') === project) ids.add(item.id);
        const { lists } = await gallery.lists(ids, { includeImages }),
          runs = [];
        // A conversation that cannot be read has no list: it leaves the others.
        for (const id of ids) runs.push(...(lists.get(id) ?? []));
        runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        // The number of the take to come (« PRISE 32 » on the screen of the Studio while it is made).
        // (0.6.583) Without the takes whose file was deleted by hand: their numbers are not given again.
        const listed = (await withMontages(await shown(runs), () => project)).map(galleryView);
        const partial = listed.filter(run => run.outputs[0].gone);
        return send(200, {
          runs: listed.filter(run => !run.outputs[0].gone),
          ...(partial.length ? { partialRuns: partial } : {}),
          nextTake: (await takes.last(project)) + 1,
        });
      }
      // The Bibliothèque: the creations of every conversation of every project, the newest first,
      // each with its project; the open one too (even before it is saved, `project` its own), those
      // of conversations never saved (`unsaved`, under Conversations: made in the Studio before any
      // message, or a chat closed before its first save), and those of the Studio of before, which
      // had no conversation (`legacy`). Without the history, the open one and those of before.
      // The numbers the takes of a conversation would take in another project (the window of the
      // pencil says them before the move).
      if (req.method === 'GET' && path === '/api/takes/preview') {
        const project = projectId(requestURL.searchParams.get('project') || 'inbox'),
          { runs } = await gallery.list(requestURL.searchParams.get('conversation') || '', { includeImages: false }),
          count = runs.reduce((sum, run) => sum + run.outputs.filter(output => !output.removed).length, 0),
          first = (await takes.last(project)) + 1;
        return send(200, { count, first, last: first + count - 1 });
      }
      if (req.method === 'GET' && path === '/api/library') {
        const open = requestURL.searchParams.get('conversation'),
          includeImages = requestURL.searchParams.get('images') !== '0',
          places = new Map(open ? [[open, projectId(requestURL.searchParams.get('project') || 'inbox')]] : []),
          unsaved = new Set();
        // (0.6.598) From the summaries and the index of the takes kept in memory (lib/history.mjs, lib/gallery.mjs):
        // every conversation.json and every manifest read again took 12.5 s for 10 000 takes. The same answer.
        if (preferences.saveHistory)
          for (const item of (await history.summaries()).conversations) places.set(item.id, item.projectId || 'inbox');
        const { lists, conversations } = await gallery.lists([...places.keys(), STUDIO_ID], {
          includeImages,
          all: preferences.saveHistory,
        });
        for (const id of conversations)
          if (!places.has(id) && id !== STUDIO_ID) {
            places.set(id, 'inbox');
            unsaved.add(id);
          }
        places.set(STUDIO_ID, 'inbox');
        const runs = [];
        // A conversation that cannot be read has no list: it leaves the others.
        for (const [id, project] of places)
          for (const run of lists.get(id) ?? [])
            runs.push({
              ...run,
              projectId: project,
              ...(id === STUDIO_ID ? { legacy: true } : {}),
              ...(unsaved.has(id) ? { unsaved: true } : {}),
            });
        runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        // (0.6.154) The bobines « Enregistrer » put in the Archives, of every project, the last put first.
        const bobines = [];
        for (const project of new Set(['inbox', ...(await projects.list()).map(item => item.id)]))
          for (const item of await montages.list(project).catch(() => []))
            if (item.archived) bobines.push({ ...item, project });
        bobines.sort((a, b) => b.archived.at.localeCompare(a.archived.at));
        // (0.6.583) Without the takes whose file was deleted by hand.
        const kept = await shown(runs);
        return send(200, { runs: (await withMontages(kept, run => run.projectId, true)).map(galleryView), bobines });
      }
      // (0.6.937) The takes of each conversation kept, for the panel of the bar (public/project-navigation.mjs): how many,
      // when the newest was made, the pictures of the three newest that have one. From the same index as the Archives.
      if (req.method === 'GET' && path === '/api/takes/conversations') {
        if (!preferences.saveHistory) return send(200, { conversations: [] });
        // The files of the takes read once for all of them; a list already the newest first (gallery.lists).
        const ids = (await history.summaries()).conversations.map(item => item.id),
          { lists } = await gallery.lists(ids, { includeImages: false }),
          read = await presence(),
          conversations = [];
        for (const id of ids) {
          let count = 0,
            last = '';
          const thumbs = [];
          for (const run of lists.get(id) ?? []) {
            const kept = run.outputs.filter((output, index) => !read.gone(run, index)).length;
            if (!kept) continue;
            count += kept;
            last ||= run.createdAt;
            if (thumbs.length < 3)
              for (const output of galleryView(marked(run, read)).outputs) {
                const picture = !output.gone && (output.thumbUrl || output.pictureUrl);
                if (picture && thumbs.length < 3) thumbs.push(picture);
              }
          }
          if (count) conversations.push({ id, count, last, thumbs });
        }
        return send(200, { conversations });
      }
      if (req.method === 'GET' && path.startsWith('/api/gallery/')) {
        const [, , , conversationId, runId, index] = path.split('/');
        if (!runId) {
          // `?images=0`: without the session copies kept for the model (the Studio shows the files).
          const result = await gallery.list(conversationId, {
              includeImages: requestURL.searchParams.get('images') !== '0',
            }),
            read = await presence();
          // (0.6.583) Every take, those whose file was deleted by hand said `gone`: a conversation without
          // takes may be deleted (public/app.js, forgetConversation), never one with takes it no longer shows.
          result.runs = result.runs.map(run => galleryView(marked(run, read)));
          return send(200, result);
        }
        let record;
        try {
          record = await gallery.get(conversationId, runId, { includeImages: index === undefined });
        } catch (error) {
          if (error.status !== 404 || index !== undefined) throw error;
          // (0.6.871) Its run gone whole: in the bin of the takes, or erased for good; said so in its card of the Chat.
          const found = await gallery.get(conversationId, runId, { includeImages: false, trashed: true }).catch(failure => failure);
          throw found instanceof Error ? found : problem('Cette prise est dans la corbeille.', 404);
        }
        if (res.destroyed) return;
        // (0.6.583) Its file deleted by hand: the card of its message says so (public/generation-ui.mjs).
        if (index === undefined) return send(200, galleryView(marked(record, await presence())));
        if (!/^\d+$/.test(index) || !record.outputs[Number(index)]?.source) throw problem('Image introuvable.', 404);
        if (record.provider !== 'native')
          throw problem('Original ComfyUI non disponible : seule la copie compressée est conservée.', 410);
        await sendOriginal(req, res, await generatedMedia(outputDir, record.outputs[Number(index)].source));
        return;
      }
      if (req.method === 'GET' && path === '/api/projects') return send(200, { projects: await projects.list() });
      // The bin of the history (0.6.103), Paramètres › Application: what waits there, 30 days at most.
      // (With the history off too: what it holds is on the disk.)
      // (0.6.871) With the takes deleted alone, each under its number and the name of its conversation.
      if (req.method === 'GET' && path === '/api/history/trash') {
        const titles = new Map(
          (await history.summaries().catch(() => ({ conversations: [] }))).conversations.map(item => [item.id, item.title]),
        );
        const binned = (await gallery.trashedTakes()).map(entry => ({
          id: entry.id,
          conversationId: entry.conversationId,
          from: entry.conversationId === STUDIO_ID ? 'Studio' : (titles.get(entry.conversationId) ?? ''),
          takes: entry.indices.map(index => entry.record.outputs[index]?.take).filter(Number.isInteger),
          mediaType: entry.record.mediaType || 'image',
          workflowName: entry.record.workflowName,
          deletedAt: entry.deletedAt,
        }));
        return send(200, { conversations: (await history.trash()).filter(item => item.saved), takes: binned, days: TRASH_DAYS });
      }
      if (req.method === 'GET' && (path === '/api/history' || path.startsWith('/api/history/'))) {
        if (!preferences.saveHistory) throw problem('L’historique est désactivé.', 403);
        if (path === '/api/history') {
          const result = await history.list();
          return send(200, {
            ...result,
            conversations: result.conversations.map(historyView),
            // Unreadable, their version before taken back (0.6.103): told once.
            recovered: history.takeRecovered(),
          });
        }
        return send(200, historyView(await history.read(path.slice('/api/history/'.length))));
      }
      if (req.method !== 'POST') throw problem('Méthode non prise en charge.', 405);
      const body = await jsonBody(req, path === '/api/updates/install' ? 40 * 1024 * 1024 : maxBody);
      // (0.6.136) A montage kept, set aside, or made into its film: a take of the conversation it is
      // asked from, assembled by the engine from the takes of its project.
      // (0.6.154) `archive`: « Enregistrer » puts the bobine in the Archives as it is now.
      if (path === '/api/montages/save') {
        // (0.6.289) In a project that exists: a tab left on one deleted since wrote a bobine no list would show.
        if (projectId(body?.project) !== 'inbox') await projects.require(body.project);
        const saved = await montages.save(body.project, body.montage, { archive: body.archive === true });
        // (0.6.517) The sounds brought from the computer it names, and those the « Annuler » of its page may bring
        // back (`held`): a week more before they may go (lib/montage-sounds.mjs, sweep).
        const held = Array.isArray(body.held) ? body.held.slice(0, 256) : [];
        await montageSounds.touch(body.project, [...soundFilesOf(saved), ...held]);
        // (« Exporter tout seul ») Its files follow what changed, by themselves (lib/reel-export.mjs).
        reels.schedule(projectId(body.project), saved.id);
        return send(200, saved);
      }
      // (« Exporter tout seul ») Asked by the page after each change it kept, as often as it likes: the files of the
      // bobine are made once the changes stop. 202: they are being made; GET /api/montages/autoexport says them.
      if (path === '/api/montages/autoexport') {
        if (typeof body?.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(body.id))
          throw problem('Bobine invalide.');
        return send(202, { state: reels.schedule(projectId(body.project), body.id) });
      }
      // (0.6.690) A character or a place added, changed or taken out of the Distribution of a project.
      if (path === '/api/distribution/save') {
        if (projectId(body?.project) !== 'inbox') await projects.require(body.project);
        return send(200, await distribution.save(body.project, body.member));
      }
      if (path === '/api/distribution/remove') return send(200, await distribution.remove(body?.project, body?.id));
      if (path === '/api/montages/remove') return send(200, await montages.remove(body.project, body.id));
      // (0.6.939) A bobine renamed from its menu while another is open (public/montage.mjs); its files follow its name.
      if (path === '/api/montages/rename') {
        if (projectId(body?.project) !== 'inbox') await projects.require(body.project);
        const renamed = await montages.rename(body.project, body.id, body.name);
        reels.schedule(projectId(body.project), renamed.id);
        return send(200, { id: renamed.id, name: renamed.name });
      }
      // (0.6.442) A bobine of the corbeille back where it was set aside, in a project that is still there.
      if (path === '/api/montages/restore') {
        if (projectId(body?.project) !== 'inbox') await projects.require(body.project);
        return send(200, await montages.restore(body.project, body.id));
      }
      if (path === '/api/montages/export') {
        if (closing || relaunching) throw problem('L’application est en cours de fermeture.', 409);
        const project = projectId(body.project),
          montage = await montages.read(project, body.id),
          conversationId = body.conversation;
        if (typeof conversationId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(conversationId))
          throw problem('Conversation du film invalide.');
        // The film is a take of its project: kept in a conversation of that project, numbered there.
        const known = await history.projectOf(conversationId).catch(() => null);
        if (known && known !== project) throw problem('Cette conversation est d’un autre projet que cette bobine.', 409);
        if (!known && conversationId !== STUDIO_ID) namedProjects.set(conversationId, project);
        // (0.6.517) Its sounds brought from the computer, read by the engine in the folder of the outputs meanwhile.
        const lent = montageSounds.lender(project, outputDir);
        const record = await whileExporting(() => exportMontage({
          montage,
          conversationId,
          fileOf: takeFiles({
            project,
            gallery,
            pathOf: async source => (await generatedFile(outputDir, source)).path,
            projectOf: projectFor,
            soundOf: lent.path,
          }),
          assemble: (request, options) => generation.assembleFilm(request, options),
          gallery,
          persist: preferences.saveHistory,
          // (0.6.187) What goes out of Moodix carries the watermark of Paramètres › Interface.
          watermark: watermarkSetting(preferences.watermark),
        })).finally(lent.release);
        return send(200, galleryView(record));
      }
      // (0.6.154) « Un fichier par prise »: the takes of the bobine already made, one file each, in a
      // folder of its own under `bobines` in the folder of the outputs; no take of the project is made.
      if (path === '/api/montages/export-takes') {
        if (closing || relaunching) throw problem('L’application est en cours de fermeture.', 409);
        const project = projectId(body.project),
          montage = await montages.read(project, body.id);
        return send(
          200,
          await whileExporting(() => exportTakes({
            montage,
            outputDir,
            fileOf: takeFiles({
              project,
              gallery,
              pathOf: async source => (await generatedFile(outputDir, source)).path,
              projectOf: projectFor,
            }),
            assemble: (request, options) => generation.assembleFilm(request, options),
            watermark: watermarkSetting(preferences.watermark),
          })),
        );
      }
      // The files of a shipped workflow: downloaded in the background, followed with GET /api/downloads.
      if (path === '/api/downloads/start') {
        if (closing || relaunching) throw problem('L’application est en cours de fermeture.', 409);
        const record =
          (await generation.catalog.list()).find(item => item.id === body.id) ??
          // (0.6.481) A version of a model on its own, from its row in « Modèles » (GenerationService.versionWorkflow).
          (await generation.versionWorkflow(body.id));
        // (0.6.198) Said to the user, as the page names a model (« Workflow introuvable » before).
        if (!record) throw problem('Modèle introuvable.', 404);
        // `accepted`: the licences with conditions of these files were shown, read and confirmed.
        return send(200, await generation.downloads.start(record, { accepted: body.accepted === true }));
      }
      if (path === '/api/downloads/cancel') {
        generation.downloads.cancel();
        return send(200, generation.downloads.status());
      }
      if (path === '/api/downloads/token') return send(200, { hasToken: await generation.downloads.setToken(body.token) });
      // (0.6.783) A link of the page that leaves Moodix (the text of a licence, a page of Hugging Face), opened in the
      // browser of the system: in the window of Moodix a link `target="_blank"` opens nothing (public/external-links.mjs).
      // An address of the web alone, as the page shows it; never a file, never a command.
      if (path === '/api/links/open') {
        const asked = typeof body?.url === 'string' && body.url.length <= 2000 ? body.url : '';
        let link = null;
        try {
          link = new URL(asked);
        } catch {
          link = null;
        }
        if (!link || !['http:', 'https:'].includes(link.protocol) || link.username || link.password)
          throw problem('Ce lien ne s’ouvre pas dans le navigateur.', 400);
        openUrl(link.href);
        return send(200, { opened: link.href });
      }
      // (0.6.683) « Ouvrir » a folder of the models (Paramètres › Modèles › Localiser mes modèles): one the settings
      // name, never another path. (0.6.730) And the folder of the LLMs (Moodix AI › Ajouter un LLM).
      if (path === '/api/files/open') {
        const folders = generation.folders(),
          usual = generation.defaultFolders(),
          llms = join(generation.modelsDir(), 'LLMs');
        return send(200, await openFolder(body?.path, [...Object.values(folders), ...Object.values(usual), llms]));
      }
      if (path.startsWith('/api/generation/')) {
        if (closing || relaunching) throw problem('L’application est en cours de fermeture.', 409);
        if (runtime.active || chat.busy || clearingHistory || savingSettings || savingGeneration || pickingFile)
          throw problem('Attendez la fin de l’opération en cours.', 409);
        if (exporting) throw problem('La Bobine exporte un film. Attendez sa fin.', 409);
        savingGeneration = true;
        try {
          if (path === '/api/generation/test') {
            if (body.pythonPath !== undefined) await generation.save(body);
            void generation.start().catch(() => {});
            return send(200, await generation.snapshot());
          }
          if (path === '/api/generation/assets') {
            const { pipeline: familyAlias, ...asset } = body;
            return send(200, await generation.assets.register({ ...asset, family: body.family || familyAlias }));
          }
          if (path === '/api/generation/tokenizer')
            return send(200, await generation.suggestTokenizer(body.encoder, body.family));
          if (path === '/api/generation/workflows') return send(200, await generation.catalog.save(body));
          // (0.6.118) The version of a model the user picks in the page « Modèles ».
          if (path === '/api/generation/models/version') {
            await generation.useVersion(body.workflowId, body.path);
            return send(200, await generation.snapshot());
          }
          // (0.6.782) The row of a version has no « Proposé à Moodix AI » of its own any more (retour du 05/12): the
          // switch of its model says it for the version in use, and each version keeps what was said while it served
          // (GenerationService.useVersion). The route that wrote it for a version not in use is gone with its switch.
          if (path === '/api/generation/reset') {
            await generation.resetWorkflow(body.id);
            return send(200, await generation.snapshot());
          }
          if (path === '/api/generation/unhide') {
            await generation.catalog.unhide();
            return send(200, await generation.snapshot());
          }
          throw problem('Route de génération introuvable.', 404);
        } finally {
          savingGeneration = false;
        }
      }
      if (applyingUpdate) throw problem('Installation de la mise à jour en cours.', 409);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw problem('Un objet JSON est attendu.');
      // What a relaunch, a closing « if idle » or an update would cut short. (0.6.389) One list for the three:
      // the relaunch counted neither the references being imported nor the history being turned off.
      const working = () =>
        resources.busy ||
        runtime.active ||
        exporting > 0 ||
        chat.busy ||
        // (0.6.454) A dictation being written: what was said is kept nowhere, and was lost.
        dictation.busy ||
        voice.busy ||
        saving ||
        savingSettings ||
        savingGeneration ||
        savingPreferences ||
        clearingHistory ||
        disablingHistory ||
        persistingGallery ||
        pickingFile ||
        ['loading', 'stopping'].includes(engine.state);
      // Nothing running that a relaunch would cut short.
      const occupied = () => closing || relaunching || working();
      // (0.6.389) Nor an installation of llama.cpp: the instance closed by an update went on downloading, then
      // wrote its copy of the settings over those of the new version. Said by its name: it lasts minutes.
      const llamaFirst = (before, extra = {}) => {
        if (llamaInstalling)
          throw Object.assign(problem(`Attendez la fin de l’installation de llama.cpp avant ${before}.`, 409), extra);
      };
      if (path === '/api/relaunch') {
        // Loads the files of this folder as they are now, without a hand on the launcher: the
        // launcher is started again in its own window, stops this instance (only if idle, see
        // /api/shutdown below) and starts the new one. For changes made from another program.
        // `always` (« Redémarrer » in the settings): even when nothing changed; the open
        // conversation, its draft and its images are kept for the page to take back, as after an
        // update (a session too large or too long is left: the conversation is in the history).
        llamaFirst('de relancer l’application');
        if (occupied())
          throw problem('Termine l’opération en cours avant de relancer l’application.', 409);
        const always = body.always === true;
        if (!always && (await currentSources(root)).sourceRevision === sources.sourceRevision)
          throw problem('Les fichiers de ce dossier n’ont pas changé depuis le lancement : rien à recharger.', 409);
        if (always && body.session) {
          let snapshot = null;
          try {
            snapshot = updateSession(body.session);
          } catch {
            // Not kept: the page starts on the history.
          }
          if (snapshot) {
            await historySaves;
            await history.flush();
            await gallery.pending;
            // With those of the conversation set aside without the history (0.6.103).
            snapshot.gallery = [];
            for (const id of [snapshot.conversationId, snapshot.aside?.conversationId].filter(Boolean))
              snapshot.gallery.push(...(await gallery.list(id)).runs);
            snapshot = { ...compactSession(snapshot), restarted: true };
            if (Buffer.byteLength(JSON.stringify(snapshot)) <= 40 * 1024 * 1024)
              await atomicJson(join(dataDir, 'update-session.json'), snapshot);
          }
        }
        launcher({ root, port: server.address().port, restart: always });
        return send(202, { relaunching: true });
      }
      if (path === '/api/shutdown') {
        if (body.onlyIfIdle === true) {
          if (body.installationId !== sources.installationId || body.sourceRevision !== sources.sourceRevision)
            throw problem('L’instance à relancer a changé.', 409);
          llamaFirst('de relancer l’application');
          if (occupied())
            throw problem(
              'Termine l’opération en cours, puis relance l’application pour charger les derniers fichiers.',
              409,
            );
          relaunching = true;
          try {
            await engine.stop();
          } catch (error) {
            relaunching = false;
            throw error;
          }
        }
        send(202, { stopping: true });
        setImmediate(() => {
          void stopApplication().catch(console.error);
        });
        return;
      }
      if (closing || relaunching) throw problem('L’application est en cours de fermeture.', 409);
      if (path === '/api/llama/check')
        // The newest release of llama.cpp and the builds it offers this computer (GitHub asked at
        // most once an hour, unless `again`).
        return send(200, await llamaBuilds.check({ again: body.again === true }));
      if (path === '/api/llama/install') {
        // Downloaded, checked, unpacked and tried in the background; the status says where it is.
        if (llamaInstalling) throw problem('Une installation de llama.cpp est déjà en cours.', 409);
        llamaInstalling = (async () => {
          try {
            // The build in use stays on disk whatever comes: it is the one to go back to.
            await useLlama(await llamaBuilds.install({ inUse: config.enginePath }));
          } catch {
            // Told by the status of the installation.
          } finally {
            llamaInstalling = null;
            componentsCheck = null;
          }
        })();
        return send(202, llamaBuilds.status());
      }
      // (0.6.451) La dictée: its download (its build of llama.cpp, then its model), « Retirer », its settings, and
      // its engine started at the click on the microphone, while the user speaks.
      if (path === '/api/dictation/download') return send(202, await dictation.download());
      // (0.6.660) The LLM advised: downloaded into the folder LLMs of the folder of the models, where « Vos LLM »
      // finds it.
      if (path === '/api/llm/advice/download') return send(202, await llmAdvice.download());
      if (path === '/api/llm/advice/cancel') {
        llmAdvice.cancel();
        return send(200, await llmAdvice.view());
      }
      if (path === '/api/dictation/cancel') {
        dictation.cancel();
        return send(200, await dictation.status());
      }
      if (path === '/api/dictation/remove') return send(200, await dictation.remove());
      if (path === '/api/dictation/settings') return send(200, await dictation.save(body));
      if (path === '/api/dictation/warm') {
        dictation.warm();
        return send(202, {});
      }
      // (0.6.720) La voix: a reply said, a recording let go, its download and its settings.
      const nameProject = (conversation, project) => namedProjects.set(conversation, projectOf(project));
      // (0.6.723) A reply said by a character of the Distribution: the voice kept in its sheet.
      const memberVoice = async (project, id) => {
        if (typeof project !== 'string' || typeof id !== 'string') return null;
        const member = (await distribution.read(projectId(project))).members.find(item => item.id === id);
        return member ? { name: member.name, voice: member.voice } : null;
      };
      if (await voiceAction({ voice, path, body, res, send, nameProject, memberVoice })) return;
      // The chat models reached by an address (Paramètres › Moodix AI) and the accounts of the user.
      // Keys and tokens stay here: the page only learns whether one is kept.
      if (path.startsWith('/api/remote/')) {
        // ChatGPT, Claude or OpenRouter chosen for the chat (its account associated: a key for Claude).
        if (path === '/api/remote/provider') {
          if (runtime.active || savingSettings || saving) throw problem('Attendez la fin de l’opération en cours.', 409);
          await useProvider(body.provider, { key: body.key });
          return send(200, { ...(await remoteView()), status: status() });
        }
        // The account of a provider taken off this computer: its connection (and its key) go; the
        // chat comes back to the local model if it was the one in use.
        if (path === '/api/remote/forget') {
          if (!['claude', 'openrouter', 'chatgpt'].includes(body.provider)) throw problem('Fournisseur inconnu.');
          const kept = await remotes.provider(body.provider);
          if (kept && chat.connection?.id === kept.id && (chat.busy || runtime.active))
            throw problem('Attendez la fin de la réponse avant de retirer ce compte.', 409);
          // The connection first: if it cannot be removed, the account stays signed in (nothing half done).
          if (kept) {
            await remotes.remove(kept.id);
            chat.forget(kept.id);
          }
          const revoked = body.provider === 'chatgpt' ? await chatgpt.signOut() : {};
          return send(200, { ...revoked, ...(await remoteView()), status: status() });
        }
        // The model and the effort chosen in the bar of the chat, kept as the last choice.
        if (path === '/api/remote/choice') {
          if (runtime.active) throw problem('Attendez la fin de la génération.', 409);
          const options = await chat.choose({ model: body.model, effort: body.effort });
          return send(200, { options, status: status() });
        }
        // Anthropic's library, installed on demand the first time Claude is chosen.
        if (path === '/api/remote/claude/install') {
          void claude.install();
          return send(202, await remoteView());
        }
        if (path === '/api/remote/save') {
          const saved = await remotes.save(body);
          await chat.changed(saved.id);
          return send(200, { saved, ...(await remoteView()), status: status() });
        }
        if (path === '/api/remote/remove') {
          if (chat.connection?.id === body.id && (chat.busy || runtime.active))
            throw problem('Attendez la fin de la réponse avant de retirer ce modèle.', 409);
          await remotes.remove(body.id);
          chat.forget(body.id);
          return send(200, { ...(await remoteView()), status: status() });
        }
        if (path === '/api/remote/select') {
          if (runtime.active || savingSettings || saving) throw problem('Attendez la fin de l’opération en cours.', 409);
          await chat.use(body.id ?? null);
          return send(200, { ...(await remoteView()), status: status() });
        }
        if (path === '/api/remote/test' || path === '/api/remote/models') {
          // What the editor holds, saved or not; its kept key when none is written.
          const listing = path === '/api/remote/models',
            draft = connectionOf({ ...body, key: undefined, model: listing ? body.model || '-' : body.model }),
            kept = typeof body.id === 'string' ? await remotes.get(body.id).catch(() => null) : null,
            // A kept key goes only to the server it was given for: another address, no key.
            sameHost = kept && hostOf(kept.baseUrl) === hostOf(draft.baseUrl),
            connection = {
              ...draft,
              key: typeof body.key === 'string' && body.key ? apiKey(body.key) : sameHost ? kept.key : '',
            },
            signal = AbortSignal.timeout(30000);
          if (listing)
            return send(200, {
              models:
                connection.preset === 'chatgpt'
                  ? await chatgpt.models()
                  : (await listModels(connection, { signal })).map(id => ({ id, name: id })),
            });
          return send(200, await testConnection(connection, { chatgpt, signal }));
        }
        if (path === '/api/remote/chatgpt/start') return send(200, await chatgpt.signIn());
        if (path === '/api/remote/chatgpt/cancel') {
          chatgpt.cancelSignIn();
          return send(200, await remoteView());
        }
        // A key of the user's OpenRouter account, made without copying it: the connection is saved once back.
        if (path === '/api/remote/openrouter/start') return send(200, await openrouter.start());
        if (path === '/api/remote/openrouter/cancel') {
          openrouter.cancel();
          return send(200, await remoteView());
        }
        throw problem('Route introuvable.', 404);
      }
      if (
        path === '/api/models/add' ||
        path === '/api/models/locate' ||
        path === '/api/models/select' ||
        path === '/api/models/remove'
      ) {
        if (
          savingSettings ||
          saving ||
          savingGeneration ||
          pickingFile ||
          runtime.active ||
          chat.busy ||
          clearingHistory ||
          ['loading', 'stopping'].includes(engine.state)
        )
          throw problem('Attendez la fin de l’opération en cours.', 409);
        savingSettings = true;
        saving = true;
        let finishModelOperation;
        modelOperation = new Promise(done => {
          finishModelOperation = done;
        });
        try {
          if (path === '/api/models/add') {
            const profile = await models.add(body);
            return send(200, { profile, models: await models.list() });
          }
          // (0.6.790) « Un fichier .gguf » (Ajouter un LLM): the file located is a LLM of the list at once (its
          // projector found beside it, its name from its file), or the one already there (`known`).
          if (path === '/api/models/locate') {
            const located = await models.locate(body?.path);
            return send(200, { ...located, models: await models.list() });
          }
          if (path === '/api/models/remove') {
            const candidate =
              (await models.list()).find(item => item.id === body.id) ||
              (await models.scan()).detected.find(item => item.id === body.id);
            const previous = config,
              active =
                candidate &&
                candidate.modelPath === config.modelPath &&
                candidate.projectorPath === (config.projectorPath || '');
            if (active) {
              // (0.6.601) An installation of before the first launch (0.6.591) never went through it, its model
              // configured by hand: once its model is removed, it is not shown the first launch for that.
              // Kept in its preferences, as « Commencer » does (the page decides it once, as it starts).
              if (!preferences.setup && config.enginePath) {
                if (savingPreferences) throw problem('Préférences en cours d’enregistrement.', 409);
                savingPreferences = true;
                try {
                  const nextPreferences = { ...preferences, setup: 'done' };
                  await atomicFile(preferencesPath, JSON.stringify(nextPreferences, null, 2));
                  preferences = nextPreferences;
                } finally {
                  savingPreferences = false;
                }
              }
              await engine.stop();
              const next = { ...config, modelPath: '', projectorPath: '' };
              await atomicJson(configPath, next);
              config = next;
            }
            try {
              await models.remove(body.id);
            } catch (error) {
              if (active) {
                await atomicJson(configPath, previous);
                config = previous;
              }
              throw error;
            }
            if (active) configWarning = '';
            return send(200, {
              models: await models.list(),
              ...(await models.scan()),
              config,
              modelName:
                (await models.list()).find(
                  item => item.modelPath === config.modelPath && item.projectorPath === (config.projectorPath || ''),
                )?.name || modelFolderName(config.modelPath),
              status: status(),
            });
          }
          const selected = await models.get(body.id),
            // (0.6.656) With its own memory and computing: those of before for a LLM never set apart.
            next = {
              ...config,
              modelPath: selected.modelPath,
              projectorPath: selected.projectorPath,
              ...(await models.settingsOf(selected.id, config)),
            };
          // A local LLM chosen: the chat leaves the remote model it used.
          await chat.use(null);
          if (JSON.stringify(next) === JSON.stringify(config))
            return send(200, { config, modelName: selected.name, status: status() });
          const restart = engine.state === 'ready';
          await engine.stop();
          await atomicJson(configPath, next);
          config = next;
          configWarning = '';
          let warning = '';
          if (restart && !closing) {
            try {
              await engine.start(config);
            } catch (error) {
              warning = error.message;
            }
          }
          return send(200, { config, modelName: selected.name, status: status(), warning });
        } finally {
          savingSettings = false;
          saving = false;
          finishModelOperation();
        }
      }
      if (path === '/api/resources/update') {
        if ((runtime.active || chat.busy) && ((await resources.record(body.id)).ready || !body.patch?.prepared))
          throw problem('Attendez la fin de la réponse avant de modifier une ressource.', 409);
        return send(200, resourceView(await resources.update(body.id, body.patch)));
      }
      if (path === '/api/resources/delete') {
        if ((runtime.active || chat.busy) && (await resources.record(body.id)).ready)
          throw problem('Attendez la fin de la réponse avant de supprimer une ressource.', 409);
        await resources.remove(body.id);
        return send(200, { deleted: true });
      }
      if (path === '/api/resources/read') {
        // Read by the model: a use, counted (the least used leave its list first).
        if (body.ids !== undefined) {
          const ids = resourceReadIds({ resource_ids: body.ids });
          const read = await Promise.all(ids.map(id => resources.readActive(id)));
          void resources.used(ids).catch(() => {});
          return send(200, { resources: read });
        }
        const read = await resources.readActive(body.id);
        void resources.used([body.id]).catch(() => {});
        return send(200, read);
      }
      if (path === '/api/updates/session/clear') {
        await rm(join(dataDir, 'update-session.json'), { force: true });
        return send(200, { cleared: true });
      }
      if (path === '/api/updates/install') {
        const available = await updates;
        if (!available.available || !updateInstaller) throw problem('Aucune mise à jour installable.', 409);
        llamaFirst('la mise à jour', { busy: true });
        if (working())
          // Busy: the page asks again (installFromButton) instead of dropping the click.
          throw Object.assign(problem('Attendez la fin de l’opération en cours avant la mise à jour.', 409), {
            busy: true,
          });
        let snapshot;
        try {
          snapshot = updateSession(body.session);
        } catch (error) {
          throw problem(error.message);
        }
        applyingUpdate = true;
        installState = { state: 'preparing', error: '' };
        installTask = (async () => {
          try {
            await historySaves;
            await history.flush();
            await gallery.pending;
            // With those of the conversation set aside without the history (0.6.103).
            snapshot.gallery = [];
            for (const id of [snapshot.conversationId, snapshot.aside?.conversationId].filter(Boolean))
              snapshot.gallery.push(...(await gallery.list(id)).runs);
            snapshot = compactSession(snapshot);
            if (Buffer.byteLength(JSON.stringify(snapshot)) > 40 * 1024 * 1024)
              throw new Error('La session est trop volumineuse pour une reprise automatique.');
            await atomicJson(join(dataDir, 'update-session.json'), snapshot);
            const plan = await updateInstaller.prepare({
              version: available.version,
              port: server.address().port,
              signal: installController.signal,
            });
            installController.signal.throwIfAborted();
            installHandle = await updateInstaller.launch({ ...plan, managed: managed || controlledOnce });
            installController.signal.throwIfAborted();
            installState = { state: 'restarting', error: '' };
            await closeApplication();
            await installHandle.commit();
            installHandle = null;
          } catch (error) {
            installHandle?.abort();
            installHandle = null;
            applyingUpdate = false;
            installState = { state: 'error', error: error.message };
            if (!closing) await rm(join(dataDir, 'update-session.json'), { force: true }).catch(() => {});
          }
        })();
        return send(202, { state: 'preparing' });
      }
      // (0.6.570) « Raccourci sur le Bureau », accepted at the first launch: made by Windows itself.
      if (path === '/api/shortcut') return send(200, await desktopShortcut.make());
      // (0.6.591) « Installation » of the first launch: Python and its libraries, prepared now (for every model).
      if (path === '/api/setup/python') {
        generation.prepareEnvironment();
        return send(202, await setupView(generation));
      }
      // (0.6.591) « Où ranger les modèles ? »: the folder of the models (Paramètres › Modèles › Fichiers), chosen
      // there.
      if (path === '/api/setup/folder') {
        if (typeof body?.path !== 'string' || !body.path.trim() || !isAbsolute(body.path.trim()))
          throw problem('Dossier des modèles invalide.');
        if (runtime.active || chat.busy || savingSettings || savingGeneration || pickingFile)
          throw problem('Attendez la fin de l’opération en cours.', 409);
        savingGeneration = true;
        try {
          await generation.save({ ...generation.config, modelsDir: body.path.trim() });
        } finally {
          savingGeneration = false;
        }
        return send(200, await setupView(generation));
      }
      if (path === '/api/files/choose') {
        if (!isFileKind(body?.kind)) throw problem('Type de fichier invalide.');
        if (saving || savingSettings || savingGeneration || pickingFile)
          throw problem('Un choix de fichier ou un enregistrement est déjà en cours.', 409);
        if (
          runtime.active ||
          chat.busy ||
          (body.kind === 'engine' && engine.child) ||
          ['loading', 'stopping'].includes(engine.state)
        )
          throw problem('Arrêtez le modèle avant de choisir un fichier.', 409);
        pickingFile = true;
        const controller = new AbortController();
        const abort = () => controller.abort();
        res.once('close', abort);
        // (0.6.790) A LLM is looked for in the folder « Vos LLM » is searched in first, the one of the folder of the
        // models of the user when it is there (the one Ajouter un LLM opens): before, always in `<Moodix>\models\LLMs`.
        const home = join(generation.modelsDir(), 'LLMs'),
          llms = (await stat(home).catch(() => null))?.isDirectory() ? home : join(modelsDir, 'LLMs');
        const initialPath =
          body.initialPath ||
          {
            model: llms,
            projector: join(modelsDir, 'vision'),
            generation: generation.folders().model,
            directory: generation.folders().model,
          }[body.kind] ||
          '';
        try {
          const chosen = await filePicker(body.kind, { initialPath, signal: controller.signal }),
            // (0.6.591) Its size, said under its name at the first launch (« GGUF · 16,8 Go »).
            info = chosen && body.kind !== 'directory' ? await stat(chosen).catch(() => null) : null;
          return send(200, { path: chosen, ...(info?.isFile() ? { size: info.size } : {}) });
        } finally {
          res.off('close', abort);
          pickingFile = false;
        }
      }
      if (path === '/api/settings') {
        if (
          pickingFile ||
          savingSettings ||
          savingGeneration ||
          saving ||
          runtime.active ||
          chat.busy ||
          clearingHistory
        )
          throw problem('Attendez la fin de l’opération en cours.', 409);
        // (0.6.800) The settings save themselves, one part at a time (public/settings-autosave.mjs): a part the page
        // does not send stays as it is kept. The generation not sent is not written again, and its engine is left
        // as it is (generation.save starts it when it is not running).
        let nextConfig = body.config === undefined ? config : normalizeConfig(body.config);
        const nextGeneration = body.generation === undefined ? null : generationConfig(body.generation),
          nextInstructions = globalContext(body.instructions === undefined ? instructions : body.instructions);
        // (0.6.656) The memory and the computing of each LLM, set in its page (`llms`: id → values). Those of the
        // LLM in use go to config.json as well, which its engine reads; and what config.json gets is kept as its own.
        const llms = llmSettings(body.llms),
          activeId = nextConfig.modelPath ? modelId(nextConfig.modelPath, nextConfig.projectorPath) : '';
        if (activeId && llms[activeId]) nextConfig = normalizeConfig({ ...nextConfig, ...llms[activeId] });
        if (activeId) llms[activeId] = memoryOf(nextConfig);
        const modelChanged = JSON.stringify(config) !== JSON.stringify(nextConfig);
        if (modelChanged && (engine.child || ['loading', 'stopping'].includes(engine.state)))
          throw problem('Arrêtez le modèle avant de modifier ses réglages.', 409);
        // (0.6.429) Another Python, or the generation switched off, closes its engine (generation.save): not
        // under a film being assembled.
        if (
          exporting &&
          nextGeneration &&
          (nextGeneration.pythonPath !== generation.config.pythonPath ||
            (generation.config.enabled && !nextGeneration.enabled))
        )
          throw problem('La Bobine exporte un film. Attendez sa fin.', 409);
        savingSettings = true;
        saving = true;
        try {
          try {
            await models.remember(llms, config);
          } catch (error) {
            // A models.json that cannot be read (said at the start) stops only a change asked for a LLM's page.
            if (Object.keys(body.llms || {}).length) throw error;
          }
          if (modelChanged) {
            await atomicFile(configPath, JSON.stringify(nextConfig, null, 2));
            config = nextConfig;
            configWarning = '';
          }
          if (nextGeneration) await generation.save(nextGeneration);
          if (nextInstructions !== instructions) {
            await atomicJson(instructionsPath, { instructions: nextInstructions });
            instructions = nextInstructions;
          }
          return send(200, {
            config,
            instructions,
            generation: generation.config,
            runner: generation.worker.status(),
            workflows: await generation.catalog.list(),
          });
        } finally {
          savingSettings = false;
          saving = false;
        }
      }
      // (0.6.603, l'atelier, étape 3) « Lancer directement » of a block « Compris »: the setting « lancer seules » of
      // Paramètres for images or videos, the same data, saved alone. Allowed while a proposal waits (the chat is busy
      // then): it counts from the next creation, and never stops what runs.
      if (path === '/api/auto-launch') {
        const key = body?.media === 'image' ? 'autoAllow' : body?.media === 'video' ? 'autoAllowVideos' : null;
        if (!key || typeof body.on !== 'boolean') throw problem('Réglage invalide.');
        if (pickingFile || savingSettings || savingGeneration) throw problem('Attendez la fin de l’opération en cours.', 409);
        savingGeneration = true;
        try {
          await generation.save({ ...generation.config, [key]: body.on });
        } finally {
          savingGeneration = false;
        }
        return send(200, { generation: generation.config });
      }
      if (path === '/api/tools/recover') return send(200, await runtime.recover());
      if (path === '/api/tools/cancel') {
        if (
          (!body.requestId && !body.jobId) ||
          [body.requestId, body.jobId].some(
            id =>
              id !== undefined && (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)),
          )
        )
          throw problem('Identifiant de génération requis.');
        return send(200, runtime.cancel(body));
      }
      if (path === '/api/tools/revise') return send(200, await runtime.revise(body));
      // A creation that failed, proposed again with the same settings (« Relancer », 52).
      if (path === '/api/tools/again') {
        if (chat.busy) throw problem('Une réponse est en cours. Attendez sa fin.', 409);
        return send(200, await runtime.again(body));
      }
      // The next image of a series the model asked in one call (create_image with `series`).
      if (path === '/api/tools/series') {
        // The page says the series stopped before its last image (`end`): its prompts are let go,
        // and the answer comes once the chat model its images left out is back (endSeries).
        if (body?.end === true) return send(200, await runtime.endSeries(body));
        if (runtime.active) throw problem('Une génération est déjà en cours.', 409);
        return send(200, await runtime.next(body));
      }
      // Output buttons (Upscale, Interpoler): the same proposal a model call would make, without the model.
      if (path === '/api/tools/action') {
        if (clearingHistory || savingGeneration || savingSettings || pickingFile)
          throw problem('Une opération est en cours.', 409);
        if (chat.busy) throw problem('Une réponse est en cours. Attendez sa fin.', 409);
        // In a conversation the output buttons, and every creation of its Studio (`studio`); the
        // former Studio, which had no conversation, keeps its own identifier.
        const studio = body.studio === true || body.conversationId === STUDIO_ID;
        // (0.6.144) `estimate`: asked only to know what it would be made with and in how long (the
        // montage, before a series of plans): answered, and nothing is kept of the request.
        const estimate = studio && body.estimate === true;
        if (typeof body.conversationId === 'string' && body.project !== undefined && !estimate)
          namedProjects.set(body.conversationId, projectOf(body.project));
        const allowed = studio ? STUDIO_VERBS : ['upscale', 'interpolate'];
        if (!allowed.includes(body.name)) throw problem('Action inconnue.');
        if (body.styles !== undefined && !studio) throw problem('Action invalide.');
        if (!body.arguments || typeof body.arguments !== 'object' || Array.isArray(body.arguments))
          throw problem('Action invalide.');
        const call = {
          id: 'action' + randomUUID().replaceAll('-', '').slice(0, 24),
          type: 'function',
          function: { name: body.name, arguments: JSON.stringify(body.arguments) },
        };
        const proposed = await runtime.request([call], {
          conversationId: body.conversationId,
          turnId: randomUUID(),
          messages: [],
          ...(body.styles !== undefined ? { styles: body.styles } : {}),
          // The user's own hand (0.6.94): a workflow not offered to Moodix AI stays theirs.
          byHand: true,
          // (0.6.624) The versions asked together in the Studio (« − 1 + »): their request, the same for each, which
          // piles them in the Archives.
          ...(studio && typeof body.versions === 'string' ? { versions: body.versions } : {}),
        });
        // (0.6.144) `size`: a plan of a montage, made at the size of its film (ToolRuntime.sized).
        const sized = studio && body.size !== undefined ? await runtime.sized(proposed, body.size) : proposed;
        return send(200, estimate ? await runtime.foreseen(sized) : sized);
      }
      // (0.6.612) « Refaire » and « Animer » of the window of a take (public/media-window.mjs): proposed here, made
      // at once by the page in the conversation of the take, as a creation of the Studio
      // (claude_design/fenetre-media-plan.md, § 4 and § 5). Never under an answer or another generation.
      if (path === '/api/tools/remake' || path === '/api/tools/animate') {
        if (clearingHistory || savingGeneration || savingSettings || pickingFile)
          throw problem('Une opération est en cours.', 409);
        if (chat.busy) throw problem('Moodix AI répond : attendez la fin de sa réponse.', 409);
        if (runtime.active) throw problem('Attendez la fin de la génération en cours.', 409);
        const taken = {
          conversationId: typeof body.conversationId === 'string' ? body.conversationId : '',
          id: typeof body.id === 'string' ? body.id : '',
          index: Number.isInteger(body.index) && body.index >= 0 && body.index < 64 ? body.index : 0,
        };
        const identifier = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
        if (!identifier.test(taken.conversationId) || !identifier.test(taken.id)) throw problem('Prise invalide.');
        // Its takes are numbered in its project (« PRISE n »).
        if (body.project !== undefined) namedProjects.set(taken.conversationId, projectOf(body.project));
        if (path === '/api/tools/remake') return send(200, await runtime.remake(taken));
        // « Animer »: Moodix AI looks at the image, writes what happens in the video and chooses how long it lasts
        // (lib/plan-prompt.mjs, the request that writes the plans of the Bobine, held as it is); the video is
        // proposed with the image as its start, made by the model the « Animer » of the Studio takes, at the format of
        // the image.
        const target = await runtime.tools.animation();
        if (!target) throw problem('Aucun modèle vidéo ne part d’une image.');
        const record = await gallery.get(taken.conversationId, taken.id, { includeImages: false });
        if (record.mediaType || !record.outputs?.[taken.index] || record.outputs[taken.index].removed)
          throw problem('Seule une image de cette conversation s’anime ici.');
        const source = { output: taken.id, ...(taken.index ? { index: taken.index } : {}) };
        const held = holdChat(res);
        let written;
        try {
          written = await planPrompt(
            {
              start: source,
              seconds: target.seconds,
              lengths: target.lengths,
              verb: 'create_video',
              previous: '',
              preferences: instructions,
            },
            {
              engine: chat,
              resources,
              thumbnails,
              outputFrames,
              original: outputPicture,
              conversationId: taken.conversationId,
              signal: held.signal,
              timeoutMs: enrichTimeoutMs,
            },
          );
        } catch (error) {
          if (error.name === 'TimeoutError') {
            const seconds = Math.round(enrichTimeoutMs / 1000);
            throw problem(`Le modèle de chat n’a pas répondu en ${seconds} secondes. Réessayez dans un moment.`, 504);
          }
          throw error;
        } finally {
          held.release();
        }
        if (!written.prompt) throw problem(written.reason, 502);
        const call = {
          id: 'action' + randomUUID().replaceAll('-', '').slice(0, 24),
          type: 'function',
          function: {
            name: 'create_video',
            arguments: JSON.stringify({
              prompt: written.prompt,
              start_image: source,
              workflow: target.id,
              // (The length it chose, when it wrote one: else the model's own.)
              ...(Number.isFinite(written.seconds) ? { duration: written.seconds } : {}),
              intention: 'Image animée par Moodix AI, depuis sa fenêtre.',
            }),
          },
        };
        return send(
          200,
          await runtime.request([call], {
            conversationId: taken.conversationId,
            turnId: randomUUID(),
            messages: [],
            byHand: true,
          }),
        );
      }
      // A Studio mode is opened: the chat model leaves the GPU before the first generation, whether
      // it is loaded or still loading. Never under an answer, a generation or a change of model, and
      // the image and video models kept between generations stay (unlike /api/stop).
      if (path === '/api/studio/release') {
        const released =
          ['ready', 'loading', 'stopping'].includes(engine.state) && !chat.busy && !runtime.active && !savingSettings;
        if (released) await engine.stop();
        return send(200, { released, status: status() });
      }
      // (0.6.548) The scene of a start image at the size of the take, for its maquette (lib/maquette.mjs).
      if (path === '/api/studio/scene') {
        // (0.6.558, relecture C4) Not during an update or a shutdown, as its guide.
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        return send(200, await maquette.scene(body));
      }
      // A creation leaves the Studio of its conversation (or the former Studio); its file stays in output. (0.6.871) To
      // the bin of the takes, 30 days (Paramètres › Application › Corbeille), under its number: given back from there,
      // or erased for good with its file. Not on the disk (the history off): forgotten, as before.
      if (path === '/api/studio/delete') {
        if (runtime.active || clearingHistory || persistingGallery) throw problem('Une opération est en cours.', 409);
        const owner = body.conversationId ?? STUDIO_ID;
        const binned = await gallery.trashTake(owner, body.id, body.outputIndex, { project: await projectFor(owner) });
        if (!binned) await gallery.remove(owner, body.id, body.outputIndex);
        // Its thumbnail goes with it (it would stay the cover of its conversation). (0.6.463) Its film too, once
        // read if it was being read.
        await filmsDone(`${owner}.${body.id}.`);
        await thumbnails.forget(owner, body.id, body.outputIndex).catch(() => {});
        return send(200, { removed: body.id, binned: Boolean(binned) });
      }
      // « Enregistrer » of the Studio: the settings of a model as the Studio has them, kept apart
      // from its workflow (Paramètres › Modèles is never touched), given back when it is chosen.
      if (req.method === 'POST' && path === '/api/studio/preset')
        return send(200, { workflow: body.workflow, preset: await studioPresets.save(body.workflow, body.preset) });
      // What the user typed in the Studio, rewritten by the chat model as a full prompt.
      if (path === '/api/studio/enrich') {
        // A character put in a video needs no word: its prompt is written from the two pictures.
        const fromPictures = body.verb === 'replace_character' && Boolean(body.source && body.reference);
        if (typeof body.prompt !== 'string' || (!body.prompt.trim() && !fromPictures))
          throw problem('Écrivez d’abord quelques mots à enrichir.');
        const held = holdChat(res);
        try {
          // A character put in a video: the prompt is written from the video and the image handed
          // over (lib/scene-prompt.mjs), what is typed kept as what the user asks for. Words alone
          // would invent a scene the video does not show.
          if (fromPictures) {
            const typed = String(body.prompt ?? '').trim().slice(0, 4000),
              given = { prompt: typed, source: body.source, reference: body.reference },
              // What is typed is what the user asks for, not a draft to tidy up. A draft comes
              // apart: the prompt of Moodix AI for a character it has just made.
              drafted = typeof body.draft === 'string' ? body.draft.trim().slice(0, 4000) : '',
              written = await withScenePrompt(given, {
                resources,
                engine: chat,
                thumbnails,
                outputFrames,
                conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
                asked: typed,
                draft: drafted,
                timeoutMs: enrichTimeoutMs,
                // (0.6.313) Stopped with the page, as the words alone are below.
                signal: held.signal,
              });
            if (written !== given) return send(200, { prompt: written.prompt, seen: true });
            throw problem(
              chat.vision
                ? 'Le prompt n’a pas pu être écrit d’après la vidéo et l’image. Réessayez.'
                : 'Ce modèle de chat ne voit pas les images : écrivez le prompt vous-même, en décrivant ce que la vidéo montre.',
              502,
            );
          }
          // (0.6.589, « Enrichissement intelligent », on unless turned off) The inputs given to the generator (start
          // and end images, subjects, the image to edit, the clip followed), shown to a model that sees images: the
          // prompt agrees with them. A model that does not see them, or pictures not found: the words alone, said.
          const given =
              generation.config.smartEnrich !== false && Array.isArray(body.inputs)
                ? body.inputs
                    .filter(item => INPUT_ROLES.has(item?.role) && item.source && typeof item.source === 'object')
                    .slice(0, 5)
                : [],
            sees = Boolean(chat.vision) && chat.state === 'ready',
            places = {
              resources,
              thumbnails,
              outputFrames,
              original: outputPicture,
              conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
            },
            pictures =
              given.length && sees
                ? (
                    await Promise.all(
                      given.map(async item => ({ role: item.role, url: await pictureOf(item.source, places) })),
                    )
                  ).filter(item => item.url)
                : [];
          held.signal.throwIfAborted();
          const upstream = await chat.request(
            {
              // The global instructions of the user say how he wants his prompts (length, language).
              // (0.6.282) With the family of the model in hand: Qwen-Image-Edit reads an instruction to edit images.
              messages: enrichMessages(body.prompt, {
                verb: body.verb,
                preferences: instructions,
                family: body.family,
                pictures,
              }),
              stream: false,
              max_tokens: 700,
              temperature: 0.7,
              reasoning_format: 'deepseek',
              chat_template_kwargs: { enable_thinking: false },
            },
            { signal: AbortSignal.any([held.signal, AbortSignal.timeout(enrichTimeoutMs)]) },
          );
          if (!upstream.ok)
            throw problem(`Le moteur refuse la requête (${upstream.status}). ${(await upstream.text()).slice(0, 500)}`, 502);
          const prompt = enrichedPrompt((await upstream.json()).choices?.[0]?.message?.content);
          if (!prompt) throw problem('Le modèle n’a rien écrit. Réessayez.', 502);
          // (0.6.589) What the page says when the inputs were not looked at: the model does not see images, or none
          // of them was found.
          const unseen = given.length && !pictures.length ? (chat.vision ? 'lost' : 'blind') : '';
          return send(200, {
            prompt,
            ...(pictures.length ? { seen: pictures.length } : {}),
            ...(unseen ? { unseen } : {}),
          });
        } catch (error) {
          // A model slowed down to a crawl (the graphics card shared with another program) is
          // said as such, not as an unexpected local error.
          if (error.name === 'TimeoutError')
            throw problem(
              chat.local
                ? `Le modèle n’a pas répondu en ${Math.round(enrichTimeoutMs / 1000)} secondes : la carte graphique est peut-être occupée par un autre programme. Réessayez une fois qu’elle est libre.`
                : `Le modèle distant n’a pas répondu en ${Math.round(enrichTimeoutMs / 1000)} secondes. Réessayez dans un moment.`,
              504,
            );
          throw error;
        } finally {
          held.release();
        }
      }
      // (0.6.146) What happens in a plan to make of a montage, written by the chat model from the
      // photos of that plan (lib/plan-prompt.mjs): a request that does nothing else, held as the
      // one that improves a prompt is. Nothing is created by it.
      if (path === '/api/montages/describe') {
        const seconds = Number(body.seconds),
          source = value => value === undefined || (value && typeof value === 'object' && !Array.isArray(value));
        if (!(seconds > 0 && seconds <= 120) || !['create_video', 'extend_video'].includes(body.verb)) throw problem('Demande invalide.');
        // (0.6.190) « image », no longer « photo »: the words of the Bobine.
        if (!source(body.start) || !source(body.end) || (!body.start && !body.end)) throw problem('Ce plan n’a aucune image à regarder.');
        const held = holdChat(res);
        try {
          const written = await planPrompt(
            { start: body.start, end: body.end, seconds, verb: body.verb, previous: typeof body.previous === 'string' ? body.previous : '', preferences: instructions },
            {
              engine: chat,
              resources,
              thumbnails,
              outputFrames,
              original: outputPicture,
              conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
              signal: held.signal,
              timeoutMs: enrichTimeoutMs,
            },
          );
          if (!written.prompt) throw problem(written.reason, 502);
          return send(200, { prompt: written.prompt });
        } catch (error) {
          if (error.name === 'TimeoutError')
            throw problem(`Le modèle de chat n’a pas répondu en ${Math.round(enrichTimeoutMs / 1000)} secondes. Réessayez dans un moment.`, 504);
          throw error;
        } finally {
          held.release();
        }
      }
      // (0.6.162) The plan of a request written in the Bobine (« invente la suite »), asked to the chat
      // model in a request of its own (lib/arrange.mjs), held as the one that writes a take is. It
      // creates nothing and lays nothing: the page lays the plan (public/montage-arrange.mjs).
      if (path === '/api/montages/arrange') {
        const project = projectId(body.project),
          said = value => (typeof value === 'string' ? value.slice(0, 2000) : ''),
          request = said(body.request),
          previous = (Array.isArray(body.previous) ? body.previous : [])
            .filter(item => item && typeof item === 'object' && said(item.request).trim())
            .slice(-3)
            .map(item => ({ request: said(item.request), say: said(item.say) }));
        if (!request.trim()) throw problem('Écrivez ce que vous demandez à Moodix AI.');
        // (The bobine as the page has it, kept or not: checked as one that is kept.)
        const montage = validateMontage(body.montage, { nested: true });
        // (Relecture du 21/11) The takes read first: nothing waited for between « is the model free? » and
        // « it is taken », where a second request (another tab) or a message of the chat went through too.
        const takes = await projectRuns(project, typeof body.conversationId === 'string' ? body.conversationId : null),
          lengthOf = source => {
            const record = takes.find(run => run.id === source?.runId && run.conversationId === source?.conversationId);
            return record ? takeSeconds(record) : null;
          };
        // (0.6.690) The characters and places of the project: the texts it writes name them, their pictures join.
        const cast = (await distribution.read(project).catch(() => ({ members: [] }))).members;
        const held = holdChat(res);
        try {
          const made = await arrangePlan(
            { montage, takes, lengthOf, request, previous, preferences: instructions, cast },
            { engine: chat, signal: held.signal, timeoutMs: enrichTimeoutMs },
          );
          if (!made.arrangement) throw problem(made.reason, 502);
          return send(200, { arrangement: made.arrangement, problems: made.problems });
        } catch (error) {
          if (error.name === 'TimeoutError')
            throw problem(`Le modèle de chat n’a pas répondu en ${Math.round(enrichTimeoutMs / 1000)} secondes. Réessayez dans un moment.`, 504);
          throw error;
        } finally {
          held.release();
        }
      }
      if (path === '/api/tools/execute') {
        if (clearingHistory || persistingGallery || savingGeneration || savingSettings || pickingFile)
          throw problem('Une opération est en cours.', 409);
        const job = await runtime.execute({ ...body, tab });
        return send(202, job?.record ? { ...job, record: galleryView(job.record) } : job);
      }
      // The tab that started the generation is closed or reloaded (pagehide): another may follow it now.
      if (path === '/api/tools/leave') {
        runtime.left(tab);
        return send(200, { left: true });
      }
      if (path === '/api/gallery/persist') {
        if (!preferences.saveHistory || disablingHistory) throw problem('L’historique est désactivé.', 403);
        if (runtime.active || clearingHistory || persistingGallery)
          throw problem('Attendez la fin de l’opération en cours.', 409);
        persistingGallery = true;
        galleryBatch = (async () => {
          const { runs } = await gallery.list(body.conversationId);
          for (const record of runs) await gallery.put(record, { persist: true });
          return { saved: runs.length };
        })();
        try {
          return send(200, await galleryBatch);
        } finally {
          persistingGallery = false;
        }
      }
      // (0.6.613) The star and the opinion of a take (the foot of its window, public/media-window.mjs): kept with it,
      // never written in its file. Not while the history is being cleared or saved.
      if (path === '/api/gallery/mark') {
        if (clearingHistory || disablingHistory || persistingGallery)
          throw problem('Attendez la fin de l’opération en cours.', 409);
        const index = body.index === undefined ? 0 : body.index;
        const marked = await gallery.mark(body.conversationId, body.id, index, {
          ...(body.favorite !== undefined ? { favorite: body.favorite } : {}),
          ...(body.opinion !== undefined ? { opinion: body.opinion } : {}),
        });
        return send(200, galleryView(marked));
      }
      // (0.6.623) « Télécharger » several takes chosen in the Archives: one ZIP of their files as they are
      // (lib/takes-zip.mjs), at an address of its own the browser downloads (/media/zips/…), kept ZIPS_KEPT minutes. A
      // take without its file here (gone, of ComfyUI) is left out; none: refused.
      if (path === '/api/takes/zip') {
        const asked = Array.isArray(body.takes) ? body.takes.slice(0, ZIP_FILES) : [],
          files = [];
        for (const take of asked) {
          try {
            const index = Number.isInteger(take?.index) ? take.index : 0,
              record = await gallery.get(take?.conversationId, take?.id, { includeImages: false }),
              output = record.outputs[index];
            if (record.provider !== 'native' || !output?.source || output.removed) continue;
            const { path: file } = await generatedFile(outputDir, output.source),
              info = await stat(file);
            if (info.isFile())
              files.push({ name: output.source.filename, path: file, size: info.size, date: new Date(record.createdAt) });
          } catch {
            // Gone, or not a take: left out.
          }
        }
        if (!files.length) throw problem('Aucun fichier à télécharger.', 404);
        zipNames(files.map(file => file.name)).forEach((name, at) => (files[at].name = name));
        if (zipLength(files) > ZIP_LIMIT)
          throw problem('Trop lourd pour une seule archive : choisissez moins de prises.', 413);
        const id = randomUUID();
        zips.set(id, { files, at: Date.now() });
        for (const [kept, { at }] of zips) if (Date.now() - at > ZIPS_KEPT * 60000) zips.delete(kept);
        return send(200, {
          url: `/media/zips/${id}?key=${mediaKey(id, 'zip')}`,
          name: `Moodix · ${files.length} ${files.length > 1 ? 'prises' : 'prise'}.zip`,
        });
      }
      if (path === '/api/gallery/analysis' || path === '/api/gallery/review') {
        if ((runtime.active && !runtime.gpuBlocked) || clearingHistory || disablingHistory || persistingGallery)
          throw problem('Attendez la fin de l’opération en cours.', 409);
        persistingGallery = true;
        try {
          // (0.6.871) A take of the bin read by the model: its copy kept for the session, its record untouched (put).
          const record = await gallery.get(body.conversationId, body.id, { trashed: path === '/api/gallery/analysis' });
          if (path === '/api/gallery/review') {
            if (
              typeof body.text !== 'string' ||
              body.text.length > 200000 ||
              !['reviewed', 'correction_requested'].includes(body.status)
            )
              throw problem('Analyse de galerie invalide.');
            record.analysis = { text: body.text, status: body.status, checkedAt: new Date().toISOString() };
          } else {
            if (!Array.isArray(body.images) || body.images.length !== record.outputs.length)
              throw problem('Copies d’analyse invalides.');
            if (
              body.dimensions !== undefined &&
              (!Array.isArray(body.dimensions) ||
                body.dimensions.length !== record.outputs.length ||
                body.dimensions.some(
                  size =>
                    size !== null &&
                    (!size ||
                      ![size.width, size.height].every(
                        value => Number.isInteger(value) && value > 0 && value <= 131072,
                      )),
                ))
            )
              throw problem('Résolutions de sortie invalides.');
            if (
              body.frames !== undefined &&
              (!Array.isArray(body.frames) || body.frames.length !== record.outputs.length)
            )
              throw problem('Images vidéo invalides.');
            record.outputs = record.outputs.map((output, i) =>
              body.images[i] === null
                ? output
                : {
                    ...output,
                    analysisDataUrl: body.images[i],
                    // (0.6.401) Its width and its height, nothing else of what the request wrote there.
                    ...(body.dimensions?.[i]
                      ? { width: body.dimensions[i].width, height: body.dimensions[i].height }
                      : {}),
                    ...(body.frames?.[i] ? { analysisFrames: body.frames[i] } : {}),
                  },
            );
          }
          // (0.6.871) The takes of the bin among them: their copies kept for the session only, nothing written of them.
          const binned = record.outputs.map(output =>
            output.trashed ? { analysisDataUrl: output.analysisDataUrl, analysisFrames: output.analysisFrames } : null,
          );
          if (!binned.some(Boolean)) return send(200, await gallery.put(record, { persist: preferences.saveHistory }));
          const live = record.outputs.some(output => !output.trashed && !output.removed);
          record.outputs = record.outputs.map(output => (output.trashed ? { removed: true } : output));
          const saved = live ? await gallery.put(record, { persist: preferences.saveHistory }) : null;
          gallery.keepCopies(body.conversationId, body.id, binned);
          return send(200, saved ?? (await gallery.get(body.conversationId, body.id, { trashed: true })));
        } finally {
          persistingGallery = false;
        }
      }
      // (0.6.598) The colours of a thumbnail kept before them (lib/thumbnails.mjs), for the gradient shown while a take
      // loads: what the page sends for a take that has its thumbnail and no colours yet, the take checked as for its
      // thumbnail (/api/gallery/thumbnail).
      if (path === '/api/gallery/thumbnail-colors') {
        if (applyingUpdate || closing || relaunching) throw problem('L’application est occupée.', 409);
        if (clearingHistory) throw problem('Suppression de l’historique en cours.', 409);
        const index = body?.index,
          colors = thumbnailColors(body?.colors);
        if (!Number.isInteger(index) || index < 0) throw problem('Index de sortie invalide.');
        if (!colors) throw problem('Couleurs de vignette invalides.');
        const record = await gallery.get(body.conversationId, body.runId, { includeImages: false });
        if (record.provider !== 'native' || !record.outputs[index]?.source) throw problem('Sortie introuvable.', 404);
        thumbnails.paint(Thumbnails.key(body.conversationId, body.runId, index), colors);
        return send(201, {});
      }
      if (path === '/api/gallery/read')
        return send(
          200,
          await readOutput(gallery, body.conversationId, { run_id: body.runId, output_index: body.outputIndex }),
        );
      if (path === '/api/preferences') {
        if (
          !body ||
          typeof body !== 'object' ||
          Array.isArray(body) ||
          !Object.keys(body).length ||
          Object.keys(body).some(key => !['saveHistory', 'room', 'watermark', 'setup', 'gpus'].includes(key))
        )
          throw problem('Préférences invalides.');
        // (Cartes graphiques) What is valid of the choices, the rest in Automatique. Kept during a creation too: the
        // block is never locked (the prompt of 11/12, §9); each engine takes it at its next start (applyGpuChoices).
        if ('gpus' in body) {
          if (!body.gpus || typeof body.gpus !== 'object' || Array.isArray(body.gpus))
            throw problem('Choix des cartes graphiques invalides.');
          body.gpus = gpuChoices(body.gpus);
        }
        if ('saveHistory' in body && typeof body.saveHistory !== 'boolean')
          throw problem('Choix d’historique invalide.');
        // Fond, éclairage, grain (Paramètres › Interface): what is valid of it, the rest by default.
        if ('room' in body) {
          if (!body.room || typeof body.room !== 'object' || Array.isArray(body.room)) throw problem('Réglages de l’interface invalides.');
          body.room = roomSettings(body.room);
        }
        if ('watermark' in body && !WATERMARKS.includes(body.watermark)) throw problem('Watermark invalide.');
        if ('setup' in body && !SETUP_STATES.includes(body.setup)) throw problem('État du premier lancement invalide.');
        if ((runtime.active || persistingGallery || clearingHistory) && 'saveHistory' in body)
          throw problem('Attendez la fin de la génération.', 409);
        if (savingPreferences) throw problem('Préférences en cours d’enregistrement.', 409);
        const next = { ...preferences, ...body };
        savingPreferences = true;
        disablingHistory = body.saveHistory === false;
        try {
          if (disablingHistory) {
            await historySaves;
            await history.flush();
          }
          await atomicFile(preferencesPath, JSON.stringify(next, null, 2));
          preferences = next;
        } finally {
          savingPreferences = false;
          disablingHistory = false;
        }
        if ('gpus' in body) void applyGpuChoices();
        return send(200, { preferences });
      }
      if (path === '/api/history/delete') {
        if (body?.confirm !== true) throw problem('Confirmez la suppression de la conversation.');
        if (
          persistingGallery ||
          runtime.active ||
          clearingHistory ||
          disablingHistory ||
          savingPreferences ||
          chat.busy ||
          ['loading', 'stopping'].includes(engine.state)
        )
          throw problem('Attendez la fin de l’opération en cours avant de supprimer la conversation.', 409);
        // Why it leaves (0.6.103): the bin of a line of the fil, or the page by itself (a creation of the
        // Studio that made nothing, `studio-empty`; the same found after a reload, `recovery-empty`).
        // Asked by the page, it goes only when the disk says there is nothing of its own in it: never a
        // message of the user, words of Moodix or a take (the page's memory decided alone before).
        const reason = AUTOMATIC_REASONS.has(body.reason) ? body.reason : 'user';
        clearingHistory = true;
        try {
          await historySaves;
          await gallery.pending;
          if (AUTOMATIC_REASONS.has(reason)) {
            const held = await history.contentOf(body.id),
              { runs, skipped } = await gallery.list(body.id, { includeImages: false });
            if (held.exists && (!held.readable || held.own || runs.length || skipped)) {
              await history.note('suppression refusée', {
                id: body.id,
                title: held.title ?? '',
                messages: held.messages ?? 0,
                takes: runs.length + skipped,
                reason,
                tab,
              });
              throw problem('Cette conversation a des messages ou des prises : elle reste dans l’historique.', 409);
            }
          }
          // To the bin (0.6.103), 30 days: its thumbnails stay with it, until it is erased.
          const removed = await history.remove(body.id, { reason, tab });
          gallery.forgetConversation(body.id);
          runtime.forgetConversation(body.id);
          return send(200, { deleted: body.id, trashed: removed.trashed === true });
        } finally {
          clearingHistory = false;
        }
      }
      // Paramètres › Application, the bin (0.6.103): a conversation given back, or erased for good now.
      if (path === '/api/history/restore')
        return await inBin(async () => {
          await historySaves;
          const restored = await history.restore(body?.id, { tab });
          return send(200, { restored: body.id, conversation: restored && historyView(restored) });
        });
      if (path === '/api/history/erase') {
        if (body?.confirm !== true) throw problem('Confirmez l’effacement définitif de la conversation.');
        return await inBin(async () => {
          // (0.6.871) With its media and all that was kept of them (eraseConversation).
          const erased = await eraseConversation(body.id, { tab });
          return send(200, { erased: erased.erased === true });
        });
      }
      // (0.6.871) A take of the bin of the takes: given back in its run, or erased for good with its file.
      if (path === '/api/takes/restore' || path === '/api/takes/erase') {
        if (path === '/api/takes/erase' && body?.confirm !== true) throw problem('Confirmez l’effacement définitif de la prise.');
        return await inBin(
          async () => {
            if (path === '/api/takes/erase') return send(200, await eraseTake(body?.conversationId, body?.id));
            const entry = await gallery.trashedTake(body?.conversationId, body?.id),
              project = await projectFor(entry.conversationId);
            // Its conversation went to another project meanwhile: the numbers that follow there, as a move gives them.
            const numbers = project === entry.project ? null : await takes.next(project, entry.indices.length);
            const restored = await gallery.restoreTake(entry.conversationId, entry.id, { numbers });
            return send(200, { restored: entry.id, record: galleryView(restored) });
          },
          () => persistingGallery,
        );
      }
      if (path === '/api/history/clear') {
        if (body?.confirm !== true) throw problem('Confirmez la suppression de l’historique.');
        if (
          persistingGallery ||
          runtime.active ||
          clearingHistory ||
          disablingHistory ||
          savingPreferences ||
          chat.busy ||
          ['loading', 'stopping'].includes(engine.state)
        )
          throw problem('Attendez la fin de l’opération en cours avant de supprimer l’historique.', 409);
        clearingHistory = true;
        try {
          await historySaves;
          await gallery.pending;
          // Every conversation to the bin, each for 30 days (0.6.103); their thumbnails go when they do.
          const trashed = await history.clear({ tab });
          runtime.clear();
          // The text conditioning kept for recent prompts is derived from them: it goes too.
          await rm(join(dataDir, 'generation-cache', 'conditioning'), { recursive: true, force: true });
          return send(200, { cleared: true, trashed: trashed ?? 0 });
        } finally {
          clearingHistory = false;
        }
      }
      if (path === '/api/projects/save') return send(200, { project: await projects.save(body) });
      if (path === '/api/projects/delete') {
        if (body?.confirm !== true) throw problem('Confirmez la suppression du projet.');
        projectId(body.id);
        if (body.id === 'inbox') throw problem('« Sans projet » ne peut pas être supprimé.');
        if (clearingHistory || disablingHistory || savingPreferences || runtime.active || chat.busy)
          throw problem('Attendez la fin de l’opération en cours.', 409);
        clearingHistory = true;
        try {
          await historySaves;
          await projects.require(body.id);
          // Nothing is erased: the project's conversations go back to Conversations. Their takes
          // take the numbers that follow in « Sans projet », in their order of creation: first, so
          // that a deletion stopped there is made whole when asked again.
          // (One whose file cannot be read stays as it is: listed in « Sans projet » all the same, 0.6.103.)
          const leaving = (await history.list()).conversations.filter(item => item.projectId === body.id && !item.unreadable);
          await renumber(
            leaving.map(item => item.id),
            'inbox',
          );
          const moved = [];
          for (const item of leaving) {
            const conversation = await history.read(item.id);
            // Moved, not changed: the pages that hold it go on saving on the revision they read (0.6.103).
            moved.push(historyView(await history.save({ ...conversation, projectId: 'inbox' }, { keepRevision: true, tab })));
            // (0.6.596) Each in the journal, as a move by « Changer de projet ».
            await history.note('déplacée', {
              id: item.id,
              title: conversation.title ?? '',
              from: body.id,
              to: 'inbox',
              reason: 'projet supprimé',
              tab,
            });
          }
          // Its references follow its conversations.
          await resources.moveProject(body.id, 'inbox');
          // (0.6.289) And its bobines their takes: left in the folder of a project gone, nothing listed them any more.
          await montages.moveProject(body.id, 'inbox');
          // (0.6.690) And its Distribution its takes.
          await distribution.moveProject(body.id, 'inbox');
          await projects.remove(body.id);
          return send(200, { deleted: body.id, moved });
        } finally {
          clearingHistory = false;
        }
      }
      if (path === '/api/projects/move') {
        if (!preferences.saveHistory) throw problem('L’historique est désactivé.', 403);
        if (clearingHistory || disablingHistory || savingPreferences || runtime.active || chat.busy)
          throw problem('Attendez la fin de l’opération en cours.', 409);
        clearingHistory = true;
        try {
          await historySaves;
          await projects.require(body.projectId);
          const conversation = await history.read(body.id);
          // Its takes take the numbers that follow in the project it joins: first, so that a move
          // stopped there is still to be made (asked again, it is made whole; saved first, it was
          // « already there » and its takes kept numbers the project had given to others).
          const from = conversation.projectId || 'inbox',
            renumbered = from !== body.projectId ? await renumber([body.id], body.projectId) : 0;
          // Moved, not changed: its revision stays (0.6.103), the page that shows it saves on.
          const moved = historyView(await history.save({ ...conversation, projectId: body.projectId }, { keepRevision: true, tab }));
          // (0.6.596) Written in the journal, with how many takes took new numbers: a move was said nowhere, and
          // the numbers of a project that climbed could not be dated (report of 3/12).
          if (from !== body.projectId)
            await history.note('déplacée', {
              id: body.id,
              title: moved.title ?? '',
              from,
              to: body.projectId,
              takes: renumbered,
              tab,
            });
          return send(200, { conversation: moved });
        } finally {
          clearingHistory = false;
        }
      }
      // The pencil of the fil (0.6.0): a name the user gives, kept by the saves that follow.
      if (path === '/api/history/rename') {
        if (!preferences.saveHistory) throw problem('L’historique est désactivé.', 403);
        if (clearingHistory || disablingHistory) throw problem('Attendez la fin de l’opération en cours.', 409);
        const renamed = historySaves.then(() => history.rename(body?.id, body?.title));
        historySaves = renamed.catch(() => {});
        return send(200, { conversation: historyView(await renamed) });
      }
      // The name of a conversation in four words at most, asked to the chat model once it has
      // answered (lib/conversation-title.mjs). `later`: the model is not free now (a reply, a
      // creation, a model loading), there is nothing to name it from yet, or its first answer was
      // no name: the page asks again at the end of a next turn. `named: false`: not to be asked again.
      if (path === '/api/history/title') {
        if (!preferences.saveHistory) throw problem('L’historique est désactivé.', 403);
        if (clearingHistory || disablingHistory || runtime.active || chat.state !== 'ready' || chat.busy)
          return send(200, { later: true });
        if (await history.named(body?.id)) return send(200, { named: true });
        // The local model is asked when it runs on the card (`localTitles`, measured there): on a
        // processor alone, a prompt read again would cost far more than a name is worth.
        const localNamed = localTitles === true || (localTitles === 'gpu' && config.gpuLayers !== 0);
        if (wordingOf(chat.connection) !== CAPABLE && !localNamed) return send(200, { named: false });
        // Named after the first of its messages that gives something to name it from, among the
        // first three (`contents`, as the page sends them; `content`: the first alone). A message
        // without words (pictures alone for a model that sees none, a creation of the Studio made
        // without a prompt) answered « nothing to name » for good, whatever was written next.
        const given = Array.isArray(body?.contents) ? body.contents.slice(0, 3) : [body?.content];
        let asked = null;
        for (const content of given) if ((asked = titleRequest(content, { vision: chat.vision }))) break;
        // Nothing yet: a next message may have words.
        if (!asked) return send(200, { later: true });
        // Asked twice already, for no name (an empty answer, a refusal, a failure of the service):
        // the name made of its first message stays, and the model is not asked a third time.
        const tries = titleTries.get(body?.id) || 0;
        if (tries >= 2) return send(200, { named: false });
        titleTries.delete(body?.id);
        titleTries.set(body?.id, tries + 1);
        if (titleTries.size > 256) titleTries.delete(titleTries.keys().next().value);
        let said = '';
        try {
          // Its own request, beside the conversation's: no tool, no reflection, a few words. A
          // remote service is told it is one (`brief`): a short answer at its lowest effort is all
          // it may cost (lib/chat-model.mjs), where the conversation's requests have no limit.
          const upstream = await chat.request(
            {
              messages: asked,
              stream: false,
              max_tokens: 40,
              temperature: 0.2,
              reasoning_format: 'deepseek',
              chat_template_kwargs: { enable_thinking: false },
            },
            { signal: AbortSignal.timeout(30000), brief: true },
          );
          if (upstream.ok) said = (await upstream.json()).choices?.[0]?.message?.content;
        } catch {
          // Unanswered (a remote service, a model stopped for a creation): asked again later, once.
        }
        const title = shortTitle(said);
        if (!title) return send(200, tries ? { named: false } : { later: true });
        // The application is closing (an update, « Quitter »): its history is already written.
        if (closing || relaunching) return send(200, { later: true });
        const renamed = historySaves.then(() => history.rename(body.id, title, { auto: true }));
        historySaves = renamed.catch(() => {});
        return send(200, { conversation: historyView(await renamed) });
      }
      if (path === '/api/history/save') {
        // The conversation whose take is being made waits for its end; any other is saved meanwhile
        // (0.6.86: every conversation was refused during a generation, any page being open then).
        if (runtime.writes(body.id)) throw problem('Attendez la fin de la génération.', 409);
        if (clearingHistory) throw problem('Suppression de l’historique en cours.', 409);
        if (!preferences.saveHistory) throw problem('L’historique est désactivé.', 403);
        if (disablingHistory) throw problem('Désactivation de l’historique en cours.', 409);
        // `body.revision`: the one the page read; another written since is refused (409, `stale`, 0.6.103).
        // (0.6.596) Its project is read only at its first save: a conversation kept stays where the disk has it
        // (lib/history.mjs), only « Changer de projet » moves it (a stale page put it back, report of 3/12).
        const save = historySaves.then(() => history.save(body, { tab, requireProject: id => projects.require(id) }));
        historySaves = save.catch(() => {});
        return send(200, { conversation: historyView(await save) });
      }
      if (path === '/api/config') {
        if (
          pickingFile ||
          runtime.active ||
          saving ||
          engine.child ||
          engine.state === 'loading' ||
          engine.state === 'stopping'
        )
          throw problem('Arrêtez le moteur avant de modifier sa configuration.', 409);
        const next = normalizeConfig(body);
        saving = true;
        try {
          // (0.6.656) What the LLM given gets is kept as its own, as /api/settings does.
          if (next.modelPath)
            await models
              .remember({ [modelId(next.modelPath, next.projectorPath)]: memoryOf(next) }, config)
              .catch(() => {});
          await atomicFile(configPath, JSON.stringify(next, null, 2));
          config = next;
          configWarning = '';
        } finally {
          saving = false;
        }
        return send(200, { config });
      }
      if (path === '/api/start') {
        if (runtime.active && !(await startsApart())) throw problem('La génération utilise le GPU. Attendez sa fin.', 409);
        if (saving || savingGeneration || pickingFile)
          throw problem('Choix de fichier ou enregistrement en cours.', 409);
        // The chat model takes the card: what the Studio left loaded in the generator leaves first.
        // A remote one takes nothing of it. (Cartes graphiques) Nor one started on other cards during a creation: the
        // generator is never told to let go of its models while it makes one.
        if (chat.local && !runtime.active) await runtime.yieldGpu();
        await chat.start(config);
        return send(202, chat.status());
      }
      if (path === '/api/stop') {
        if (savingSettings) throw problem('Changement de modèle en cours.', 409);
        if (runtime.active) throw problem('Annule la génération avec le bouton d’interruption.', 409);
        await releaseMemory();
        return send(200, status());
      }
      // (0.6.802) « Libérer la mémoire » (Paramètres › Application › Ordinateur et moteurs): everything Moodix holds
      // in memory and on the card given back, by what « Arrêter » already does. Never under a work: a creation, an
      // answer, a film being assembled, a change of model are said, and nothing is touched.
      if (path === '/api/memory/free') {
        const held = memoryHeld();
        if (held) throw problem(held, 409);
        // A remote model of the chat holds nothing here: it stays chosen and ready.
        const freed = await releaseMemory({ stopChat: chat.local });
        return send(200, { ...status(), freed });
      }
      if (path === '/api/context') {
        const payload = chatPayload(
          !chat.local && !chat.seesImages(config) ? withoutImages(body) : body,
          chat.seesImages(config),
          config.maxOutputTokens,
          true,
        );
        const limits = chat.limits(config);
        if (chat.state !== 'ready' || chat.busy || runtime.active)
          return send(200, { ...limits, used: null, precision: 'unavailable' });
        const controller = new AbortController();
        const abort = () => controller.abort();
        res.once('close', abort);
        try {
          await includeTools(payload, body);
          // A remote service has no route to count: the length of what is sent, then its own usage.
          const result = chat.local
            ? await countContext({
                base: engine.base,
                apiKey: engine.apiKey,
                // (0.6.530) Counted as it is sent (lib/chat-model.mjs, request).
                payload: localRequest(engine.profile, payload),
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
              })
            : estimateContext(payload);
          return send(200, { ...limits, ...result });
        } catch {
          if (!res.destroyed) return send(200, { ...limits, used: null, precision: 'unavailable' });
        } finally {
          res.off('close', abort);
        }
        return;
      }
      if (path !== '/api/chat') throw problem('Route introuvable.', 404);
      if (savingSettings || savingGeneration || pickingFile)
        throw problem('Enregistrement des réglages en cours.', 409);
      if (runtime.active) throw problem('La génération utilise le GPU.', 409);
      if (clearingHistory) throw problem('Suppression de l’historique en cours.', 409);
      if (chat.state !== 'ready') throw problem('Le moteur n’est pas prêt. Configure-le puis démarre-le.', 503);
      if (chat.busy) throw problem('Une réponse est déjà en cours.', 409);
      // A remote model that does not see images: those of the conversation said in words.
      const payload = chatPayload(!chat.local && !chat.vision ? withoutImages(body) : body, chat.vision, config.maxOutputTokens);
      const controller = new AbortController();
      chat.activeRequest = controller;
      chat.busy = true;
      const onClose = () => controller.abort();
      res.once('close', onClose);
      let streamHeartbeat;
      try {
        const definitions = await includeTools(payload, body, {
          // Said to the page before the answer (its first bytes), which tells the user.
          prune: removed =>
            res.setHeader(
              'X-References-Removed',
              encodeURIComponent(JSON.stringify(removed.map(({ label, name }) => ({ label, name })))),
            ),
        });
        // (0.6.945) Takes of the bobine asked with the local model: handed over by the application, whose words are all
        // the tool takes; the model is asked for the shots alone (/api/montages/arrange), not for this call.
        if (
          wordingOf(chat.connection) !== CAPABLE &&
          asksForReel(body.messages) &&
          definitions.some(item => item.function.name === FILM_TOOL)
        ) {
          const id = 'call_' + randomUUID().replaceAll('-', '').slice(0, 24),
            args = JSON.stringify({ request: lastAsked(body.messages).slice(0, FILM_REQUEST) }),
            call = { id, type: 'function', function: { name: FILM_TOOL, arguments: args } };
          res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' });
          res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ local_tool_request: filmRequest(call, body.messages) })}\n\n`);
          res.write('data: [DONE]\n\n');
          return res.end();
        }
        // The model that answers, here or remote (lib/chat-model.mjs): a remote refusal is thrown in
        // the user's words; the local engine's is said below.
        const upstream = await chat.request(payload, { signal: controller.signal });
        if (!upstream.ok) {
          const detail = (await upstream.text()).slice(0, 3000);
          throw problem(`Le moteur refuse la requête (${upstream.status}). ${detail}`, 502);
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' });
        streamHeartbeat = setInterval(() => {
          if (!res.destroyed && !res.writableEnded) res.write(': keepalive\n\n');
        }, chatHeartbeatMs);
        streamHeartbeat.unref();
        const calls = [];
        let terminalReason = '';
        const emit = async event => {
          if (res.destroyed) return;
          if (!res.write(`data: ${JSON.stringify(event)}\n\n`))
            await new Promise(done => {
              const finish = () => {
                res.off('drain', finish);
                res.off('close', finish);
                done();
              };
              res.once('drain', finish);
              res.once('close', finish);
            });
        };
        // (0.6.111) An answer llama.cpp could not read again once written (lib/tool-runtime.mjs,
        // unreadAnswer): its words were shown as they came, « Failed to parse input at pos 693 »,
        // and the turn was lost. The call it had read before that is made, as below.
        let unread = null;
        try {
          await readSSE(upstream.body, async event => {
            collectToolCalls(calls, event.choices?.[0]?.delta || {});
            if (event.choices?.[0]?.finish_reason) terminalReason = event.choices[0].finish_reason;
            await emit(event);
          });
        } catch (error) {
          if (!unreadAnswer(error)) throw error;
          unread = error;
        }
        if (unread) {
          if (!firstWholeCall(calls)) {
            // (0.6.513) A call whole and right that the engine refused for the order of its parameters: read here
            // from what the engine says it stopped on (lib/refused-call.mjs), and made as if it had read it.
            const begun = calls[0]?.function?.name ?? '',
              read = calls.length <= 1 ? refusedCall(unread.message, definitions, begun) : null;
            if (!read) {
              console.error('Réponse du modèle que le moteur n’a pas su lire :', unread.message.slice(0, 600));
              throw problem('Le moteur n’a pas su lire la réponse du modèle. Renvoyez votre message.', 502);
            }
            calls.length = 0;
            const id = 'call_' + randomUUID().replaceAll('-', '').slice(0, 24);
            calls.push({ id, type: 'function', function: read });
          }
          terminalReason = 'tool_calls';
        }
        if (calls.length) {
          if (terminalReason !== 'tool_calls')
            throw problem('L’appel d’outil du modèle est incomplet ou tronqué. Aucune génération lancée.', 502);
          // One tool a message (the request says so; a model may ask for several all the same): the
          // first is made, and the model asks for the others once it has its result. Refused whole,
          // « Le moteur a demandé un outil indisponible. » said nothing of what had happened.
          if (calls.length > 1 && firstWholeCall(calls)) calls.length = 1;
          if (calls.length !== 1 || !definitions.some(item => item.function.name === calls[0].function?.name))
            throw problem('Le moteur a demandé un outil indisponible.', 502);
          // Arguments the model got wrong are answered as a tool error so it can correct the call
          // or reply without a tool; operational failures (busy GPU, closing app, unexpected
          // errors) still end the turn.
          const rejectCall = async (call, error) => {
            if (!error.status || error.status === 409 || error.status === 503) throw error;
            await emit({ local_tool_request: { kind: 'invalid', call, message: error.message } });
          };
          if (calls[0].function.name === 'local_read_output') {
            const call = nativeFields({ role: 'assistant', tool_calls: calls }).tool_calls[0];
            let args;
            try {
              args = JSON.parse(call.function.arguments);
            } catch {
              throw problem('Paramètres de sortie invalides.', 502);
            }
            if (!body.turnId || !/^[0-9a-f-]{36}$/.test(body.turnId) || readsOf(body.turnId) >= READS_PER_TURN)
              throw problem('La limite de huit lectures pour ce tour est atteinte.', 502);
            // (0.6.112) Takes named by their numbers (lib/output-tools.mjs): one is read as a result
            // always was; several are read by the page together, and shown to the model on one
            // picture (`outputs`). One read of the turn either way.
            let metadata,
              several = null,
              // (0.6.944) The conversation of a take of the project that is not of this one.
              from;
            try {
              if (args?.takes !== undefined) {
                const project = await projectFor(body.conversationId),
                  named = takesToRead(
                    args,
                    (await gallery.list(body.conversationId, { includeImages: false, trashed: true })).runs,
                    { erased: await takes.erased(project), takes: await projectTakes(body.conversationId, project) },
                  );
                if (named.length > 1) several = named;
                else {
                  args = { run_id: named[0].runId, output_index: named[0].outputIndex };
                  from = named[0].conversationId;
                }
              }
              if (!several)
                ({ metadata } = await readOutput(gallery, from ?? body.conversationId, args, { includeImages: false }));
            } catch (error) {
              await rejectCall(call, error);
            }
            if (metadata || several) {
              countReads(body.turnId, 1);
              await emit({
                local_tool_request: several
                  ? {
                      kind: 'outputs',
                      call,
                      takes: several.map(({ take, runId, outputIndex, conversationId }) => ({
                        take,
                        runId,
                        outputIndex,
                        ...(conversationId ? { conversationId } : {}),
                      })),
                      workflowName: several.map(item => 'PRISE ' + item.take).join(', '),
                    }
                  : {
                      kind: 'output',
                      call,
                      runId: metadata.run_id,
                      outputIndex: metadata.output_index,
                      ...(from ? { conversationId: from } : {}),
                      workflowName: metadata.workflow,
                    },
              });
            }
          } else if (calls[0].function.name === 'local_read_resource') {
            // References named by their number (a capable model, « refs »): their ids in the project.
            let refError = null;
            try {
              calls[0].function.arguments = refsToIds(calls[0].function.arguments, await resources.catalog(projectOf(body.project)));
            } catch (error) {
              refError = error;
            }
            const call = nativeFields({ role: 'assistant', tool_calls: calls }).tool_calls[0];
            let args;
            try {
              args = JSON.parse(call.function.arguments);
            } catch {
              throw problem('Paramètres de ressource invalides.', 502);
            }
            // A number that is none: said to the model, which can read another or answer.
            if (refError) {
              await rejectCall(call, refError);
              res.write('data: [DONE]\n\n');
              return res.end();
            }
            if (!body.turnId || !/^[0-9a-f-]{36}$/.test(body.turnId))
              throw problem('La limite de huit lectures pour ce tour est atteinte.', 502);
            // (0.6.308) What the model got wrong in its reading is said to it, as its other wrong arguments
            // are: an id that is none, a reference turned off since, the same one twice, more of them than
            // the turn has readings left (a capable model is not held by its schema: three after six). Read
            // outside any `try`, these ended the answer of the user in red, the stream already begun.
            let ids, selected;
            try {
              ids = resourceReadIds(args);
              const left = READS_PER_TURN - readsOf(body.turnId);
              if (ids.length > left)
                throw problem(
                  `Il reste ${left} lecture${left > 1 ? 's' : ''} pour ce tour : lis-en moins, ou réponds sans lire.`,
                  400,
                );
              selected = await Promise.all(ids.map(id => resources.activeRecord(id)));
            } catch (error) {
              await rejectCall(call, error);
              res.write('data: [DONE]\n\n');
              return res.end();
            }
            countReads(body.turnId, ids.length);
            await emit({
              local_tool_request: {
                kind: 'resource',
                call,
                resourceId: selected[0].id,
                resourceIds: ids,
                workflowName: selected.map(item => item.label + ' · ' + item.name).join(', '),
              },
            });
          } else if ([REMARKS_TOOL, CHOICE_TOOL].includes(calls[0].function.name)) {
            // (0.6.603) Nothing is made: the page asks the user in a block « Compris », the answer is the result.
            const call = nativeFields({ role: 'assistant', tool_calls: calls }).tool_calls[0];
            try {
              await emit({ local_tool_request: takeToolRequest(call, body.messages) });
            } catch (error) {
              await rejectCall(call, error);
            }
          } else if (calls[0].function.name === MARK_TOOL) {
            // (0.6.944) Its takes found in the project, the page sets their mark and the result is the answer.
            const call = nativeFields({ role: 'assistant', tool_calls: calls }).tool_calls[0],
              project = projectOf(body.project);
            try {
              const request = markRequest(call, await projectTakes(body.conversationId, project), await takes.erased(project));
              await emit({ local_tool_request: request });
            } catch (error) {
              await rejectCall(call, error);
            }
          } else if (calls[0].function.name === FILM_TOOL) {
            // (0.6.510) A film handed over to the Bobine: nothing is made here, the page shows its card.
            const call = nativeFields({ role: 'assistant', tool_calls: calls }).tool_calls[0];
            try {
              await emit({ local_tool_request: filmRequest(call, body.messages) });
            } catch (error) {
              await rejectCall(call, error);
            }
          } else {
            // (0.6.947) As many images as the user asked for, never one more.
            if (calls[0].function.name === 'create_image')
              calls[0].function.arguments = withoutExtraImages(calls[0].function.arguments, imagesAsked(body.messages));
            // « Anime la prise 12 » : a take named by its number is found in the project, before anything.
            let takeError = null;
            try {
              calls[0].function.arguments = await withTakes(calls[0].function.arguments, body.conversationId, projectOf(body.project));
              // « Anime #ref2 » : a reference named by its number (a capable model), its id in the project.
              calls[0].function.arguments = refsToIds(calls[0].function.arguments, await resources.catalog(projectOf(body.project)));
              // (0.6.512) In the Chat, the model of a video is named by the user or chosen by the application (LTX 2.5,
              // the list of its card): one the chat model names on its own is left out (lib/unnamed-workflow.mjs).
              if (body.inStudio !== true && /"workflow"/.test(calls[0].function.arguments))
                calls[0].function.arguments = withoutUnnamedWorkflow(
                  calls[0].function.arguments,
                  calls[0].function.name,
                  body.messages,
                  await runtime.tools.videoModels(),
                );
              // (0.6.765) For every verb, one the user did not name when the usage of the call has a default the user
              // chose (Paramètres › Modèles): that default is made, as ModelDirector.steer takes it.
              if (
                body.inStudio !== true &&
                /"workflow"/.test(calls[0].function.arguments) &&
                Object.keys((await director.choices.read()).defaults).length
              )
                calls[0].function.arguments = withChosenDefault(
                  calls[0].function.arguments,
                  calls[0].function.name,
                  body.messages,
                  await director.state({ wait: false }),
                );
            } catch (error) {
              takeError = error;
            }
            const call = nativeFields({ role: 'assistant', tool_calls: calls }).tool_calls[0];
            let request;
            // Images passed to the generator and never looked at: the model sees them first. (0.6.460) Those
            // the user joined to their message are under the eyes of a capable model already (`joined`,
            // lib/seen-resources.mjs); the local one keeps its second look at them, a step of its own.
            const unseen =
              chat.vision && body.resources !== false && /^[0-9a-f-]{36}$/.test(body.turnId || '')
                ? unseenResources(body.messages, await resources.catalog(projectOf(body.project)), call, {
                    joined:
                      wordingOf(chat.connection) === CAPABLE
                        ? await resources.joined(projectOf(body.project), joinedDigests(body.messages))
                        : [],
                  })
                : [];
            // (0.6.100) The other prompts of a series are looked at for a large model only: the local
            // one, sent back for them, wrote them in its answer and made no call (lib/thin-prompt.mjs).
            let thin = fullPrompts ? thinNote(body.messages, call, { series: wordingOf(chat.connection) === CAPABLE }) : '';
            // (0.6.943) Never an instruction to the model that edits the images given, short as its guide asks.
            if (thin && (await runtime.readsInstruction(call, body.conversationId))) thin = '';
            if (unseen.length && readsOf(body.turnId) + unseen.length <= READS_PER_TURN) {
              countReads(body.turnId, unseen.length);
              // The model makes its call again once it has seen them: a video not talked over yet
              // is then proposed with its words (below).
              await emit({
                local_tool_request: {
                  kind: 'resource',
                  call,
                  resourceId: unseen[0].id,
                  resourceIds: unseen.map(item => item.id),
                  workflowName: unseen.map(item => item.label + ' · ' + item.name).join(', '),
                  note: SEEN_NOTE,
                },
              });
            }
            // A prompt of two lines: sent back once, with the images it is about shown again. For a
            // series, each of its prompts: the answer names those to write again (thinNote).
            else if (thin) {
              const images =
                chat.vision && body.resources !== false
                  ? passedImages(await resources.catalog(projectOf(body.project)), call)
                  : [];
              const room =
                /^[0-9a-f-]{36}$/.test(body.turnId || '') && readsOf(body.turnId) + images.length <= READS_PER_TURN;
              if (images.length && room) {
                countReads(body.turnId, images.length);
                await emit({
                  local_tool_request: {
                    kind: 'resource',
                    call,
                    resourceId: images[0].id,
                    resourceIds: images.map(item => item.id),
                    workflowName: images.map(item => item.label + ' · ' + item.name).join(', '),
                    note: thin,
                  },
                });
              } else await emit({ local_tool_request: { kind: 'retry', call, message: thin } });
            } else
              try {
                if (takeError) throw takeError;
                // An image the user named by its label and the model left out: said once. (0.6.460) As the
                // wording of the model that answers allows (citedAsked: not an image to a capable model), with
                // the roles of its verb and, for a video, how to keep the image out (`told`).
                const wording = wordingOf(chat.connection),
                  active = await resources.catalog(projectOf(body.project)),
                  unused = citedUnused(body.messages, active, call, { wording }),
                  told = { verb: call.function.name };
                if (unused.length) throw problem(citedMessage(unused, null, told), 400);
                // A character put in a video: its prompt is written here from the frames of the
                // video and the character, which the model no longer has under its eyes.
                const replacing = call.function.name === 'replace_character';
                let given = null,
                  skipped = '';
                if (replacing)
                  try {
                    given = JSON.parse(calls[0].function.arguments);
                  } catch {
                    given = null;
                  }
                // A change asked for a replacement already made (the same video, no character): its
                // character stays, the image the user kept (lib/scene-prompt.mjs, lastReplacement).
                const again =
                  replacing && given && given.reference == null && !String(given.character ?? '').trim()
                    ? lastReplacement(body.messages, given.source)
                    : null;
                if (again) {
                  given = { ...given, source: again.source, reference: again.reference };
                  calls[0].function.arguments = JSON.stringify(given);
                }
                const described =
                  replacing && given && given.reference == null
                    ? String(given.character || '').trim() || characterOf(given.prompt)
                    : '';
                const places = {
                  resources,
                  engine: chat,
                  asked: askedSince(body.messages),
                  messages: body.messages,
                  thumbnails,
                  outputFrames,
                  conversationId: body.conversationId,
                  onSkip: why => (skipped = why),
                  // (0.6.313) Stopped with the answer (« Interrompre la réponse », the page gone).
                  signal: controller.signal,
                };
                if (replacing && given && given.reference == null) {
                  // No image of the character: the page makes it, the user keeps it or has another
                  // made, then the replacement runs with it. Its prompt is written in the Studio
                  // once the image is kept, from the video and that image (the chat model comes
                  // back for it): written here from words, the person of the video lent the
                  // character their clothes (a headscarf and a tote bag on a volleyball player).
                  if (described.length < 3 || !given.source || typeof given.source !== 'object')
                    throw problem(
                      'Donne la vidéo à suivre (source) et le personnage : son image (reference), ou sa description (character).',
                      400,
                    );
                  const { character, ...rest } = given;
                  // Its workflow lacks a file (53): said first, before an image is made for it.
                  const lacking = await runtime.lackingFile(calls, {
                    conversationId: body.conversationId,
                    turnId: body.turnId,
                    messages: body.messages,
                  });
                  if (lacking) request = lacking;
                  else await emit({
                    local_tool_request: {
                      kind: 'character',
                      call,
                      character: described.slice(0, 600),
                      imagePrompt: characterPrompt(described),
                      sourceSize: await sourceSize(given.source, body.conversationId),
                      replace: { ...rest, prompt: String(rest.prompt || described).trim() },
                      // What the user asked, for the prompt written once the image is kept.
                      asked: places.asked,
                    },
                  });
                } else {
                  let seen = false;
                  if (replacing && given)
                    try {
                      const { character, ...rest } = given,
                        written = await withScenePrompt(rest, places);
                      seen = written !== rest;
                      calls[0].function.arguments = JSON.stringify(written);
                    } catch (error) {
                      // Stopped by the user: no proposal is made for nobody. Else the call keeps the prompt
                      // it came with.
                      if (controller.signal.aborted) throw error;
                    }
                  const made = await runtime.request(calls, {
                    conversationId: body.conversationId,
                    turnId: body.turnId,
                    messages: body.messages,
                    // The images the user names: one the proposal leaves out is said on it.
                    cited: citedImages(body.messages, active),
                    // Asked in the Chat: with the LoRAs saved for the model. In the Studio those it
                    // shows go with « Générer » (`inStudio`, said by the page).
                    saved: body.inStudio !== true,
                  });
                  // Left out though the workflow that serves has a place for it, and the model not
                  // told yet (a continuation is not asked before its routing: the workflow that
                  // continues the clip decides whether an image can go with it): told once.
                  // (0.6.460) Not an image to a capable model either (citedAsked): its card says what is left out.
                  if (
                    made?.cited?.roles?.length &&
                    citedAsked(call.function.name, wording) &&
                    !citedSaid(body.messages)
                  ) {
                    runtime.cancel({ requestId: made.requestId });
                    throw problem(citedMessage(made.cited.left, made.cited.roles, told), 400);
                  }
                  request = made;
                  // A video the user has not had under their eyes yet (lib/video-brief.mjs): proposed
                  // with what Moodix is to say of it (`brief`), and it waits for the user. Its words come
                  // over the card of the proposal in the Chat (`cardBrief`), before the Studio is set
                  // in the Studio (`studioBrief`). The page knows where it is.
                  // (0.6.114) By the call the conversation keeps (`request.call`): a continuation
                  // nobody asked for is kept as the new video it was made (lib/unasked-suite.mjs),
                  // and the model's own call never matched it once the user had answered.
                  const capable = wordingOf(chat.connection) === CAPABLE;
                  if (request && !request.missing && briefMissing(body.messages, request.call ?? call, { talked: !capable })) {
                    request.brief = true;
                    request.cardBrief = capable ? CAPABLE_CARD : cardBrief();
                    request.studioBrief = capable ? CAPABLE_STUDIO : studioBrief();
                    // (0.6.538) It waits for the user whatever the settings: the server holds it (execute).
                    request.autoAllow = runtime.hold(request.requestId);
                  }
                  // (0.6.428) Spared its words because the local model had talked (`talked`), not
                  // because the user had seen this proposal: it does not start by itself either.
                  else if (request && !request.missing && !capable && !seenBefore(body.messages, request.call ?? call))
                    request.autoAllow = runtime.hold(request.requestId);
                  // (0.6.552) A question of Moodix AI (lib/proposal-question.mjs): asked over « Générer », and nothing
                  // starts before its answer, whatever the settings. One per proposal.
                  const question = request && !request.missing ? questionFor(body.messages, call) : '';
                  if (question) {
                    request.question = question;
                    request.autoAllow = runtime.hold(request.requestId);
                  }
                  // Said where the user confirms: what the prompt was written from.
                  // (0.6.547) Kept as Moodix AI wrote it: a few words, why in the bubble under the pointer
                  // (`noteTips`, by the words of the note) — « trop de texte, c'est chiant ».
                  const kept = 'Prompt de Moodix AI : à relire.',
                    why = skipped || 'raison inconnue';
                  if (replacing && request) {
                    request.notes = [
                      ...(request.notes ?? []),
                      seen ? 'Prompt écrit par l’application d’après la vidéo et l’image du personnage.' : kept,
                    ];
                    if (!seen)
                      request.noteTips = {
                        ...request.noteTips,
                        [kept]: `Gardé tel que Moodix AI l’a écrit (${why}) : il doit décrire ce que la vidéo montre.`,
                      };
                  }
                  // (0.6.510) A new video asked much longer than one clip (FILM_NOTE, 0.6.461) though the model did not
                  // hand it over to the Bobine (the local one follows its instructions badly): the application does,
                  // with the words of the user. Its proposal of one clip is let go. (0.6.710) In the Studio too.
                  if (
                    request &&
                    !request.missing &&
                    call.function.name === 'create_video' &&
                    request.notes?.includes(FILM_NOTE)
                  ) {
                    runtime.cancel({ requestId: request.requestId });
                    request = filmRequest(call, body.messages, { own: true });
                  }
                }
              } catch (error) {
                await rejectCall(call, error);
              }
            if (request) await emit({ local_tool_request: request });
          }
        }
        res.write('data: [DONE]\n\n');
        res.end();
      } finally {
        clearInterval(streamHeartbeat);
        res.off('close', onClose);
        if (chat.activeRequest === controller) {
          chat.activeRequest = null;
          chat.busy = false;
        }
      }
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) {
        // (0.6.309) An error nobody worded, the answer begun: it left as it was (« terminated » when the
        // local model is lost in the middle of its answer, the words of a fault of the code), and this
        // way out came before the line that writes it in the terminal: nothing there to understand it.
        // What the code or the model worded itself (an `Error` of its own) is said as before.
        const unexpected = !error.status && error.name !== 'AbortError',
          fault = unexpected && error.constructor !== Error,
          said = !fault
            ? error.message
            : error.message === 'terminated' || error.cause?.code
              ? 'La connexion au modèle de chat a été coupée pendant la réponse. La réponse reçue est conservée.'
              : 'La réponse s’est arrêtée sur une erreur inattendue. Le détail est dans le terminal de Moodix.';
        if (unexpected) console.error(error);
        res.end(`data: ${JSON.stringify({ error: said })}\n\ndata: [DONE]\n\n`);
        return;
      }
      send(error.status || 500, {
        error: error.status ? error.message : 'Erreur locale inattendue. Consultez le terminal de l’application.',
        ...(error.busy ? { busy: true } : {}),
        // A save on a copy older than the disk's (0.6.103): the page reads the conversation again.
        ...(error.stale ? { stale: true } : {}),
        // (0.6.554) A proposal held for « Générer », a setting changed since it was made (ToolRuntime.execute).
        ...(error.held ? { held: true } : {}),
      });
      if (!error.status && error.name !== 'AbortError') console.error(error);
    }
  });
  // (0.6.427) The time a request has to arrive whole, its body with it: ten minutes. At thirty seconds a
  // video of 512 MB sent as a reference was cut when the disk wrote less than 17 MB a second, or when another
  // upload was being written before it. The server listens to this computer alone: nothing to guard against.
  server.requestTimeout = 10 * 60 * 1000;
  server.headersTimeout = 15000;
  await new Promise((yes, no) => {
    server.once('error', no);
    server.listen(port, '127.0.0.1', yes);
  });
  url = `http://127.0.0.1:${server.address().port}`;
  // A replacement process reads requirements only after all updated sources have been installed.
  void generation.prepareOnLaunch().catch(() => {});
  // (« Exporter tout seul ») What a stop left of the files of the bobines goes; a moment later each bobine whose folder
  // says what its files are made of is checked, in the background, never waited for (lib/reel-export.mjs).
  reels.start();
  if (updateChecker)
    updates = Promise.resolve()
      .then(() => updateChecker({ signal: updateController.signal }))
      .catch(() => ({ available: false }));
  // Launched as the application (not as a test server): the registered LLM starts by itself.
  if (managed && chat.state === 'stopped' && (!chat.local || (config.enginePath && config.modelPath)))
    void chat.start(config).catch(error => console.error('Démarrage automatique du modèle :', error.message));
  let closing,
    relaunching = false,
    // (0.6.389) Asked to stop, before `closing`: what is waited for first must know it (useLlama).
    leaving = false;
  if (managed) {
    controlTimer = setTimeout(() => {
      void stopApplication().catch(console.error);
    }, controlTimeoutMs);
    controlTimer.unref();
  }
  // (0.6.871) The bins looked at every six hours while Moodix stays open, not only at its launch; never under a creation,
  // an answer or another operation on the history: ten minutes later then.
  let binsTimer = null;
  const binsPass = () => {
    binsTimer = null;
    if (closing || leaving) return;
    const busy = generating() || chat.busy || clearingHistory || disablingHistory || persistingGallery;
    if (busy) return void (binsTimer = setTimeout(binsPass, 10 * 60 * 1000).unref());
    clearingHistory = true;
    void purgeBins()
      .catch(error => console.error('Corbeille :', error.message))
      .finally(() => {
        clearingHistory = false;
        if (!closing && !leaving) binsTimer = setTimeout(binsPass, BINS_EVERY_MS).unref();
      });
  };
  binsTimer = setTimeout(binsPass, BINS_EVERY_MS).unref();
  function closeApplication() {
    return (closing ||= (async () => {
      clearTimeout(controlTimer);
      clearTimeout(binsTimer);
      const serverClosed = new Promise(done => server.close(done));
      updateController.abort();
      // (0.6.391) Each step, whatever the one before did: the first that failed left the rest undone, the
      // model of the chat still loaded, the history not written, and the launcher told « running » for good
      // behind a port already closed. What failed first is thrown once everything is closed.
      let failure;
      for (const step of [
        // (« Exporter tout seul ») The file of a bobine being written stops first, its temporary files with it: what
        // was left to make is made at the next launch (lib/reel-export.mjs).
        () => reels.close(),
        () => updates,
        // (0.6.463) The film being read, if one is: those waiting their turn are refused (filmOf).
        () => filmTurn,
        () => resources.close(),
        () => modelOperation,
        () => models.pending,
        () => runtime.close(),
        // (0.6.678, cloud-moteur) Les choix des modèles en cours d'écriture.
        () => modelChoices.pending,
        () => generation.close(),
        () => dictation.close(),
        () => systemLive.stop(),
        () => voice.close(),
        () => chatgpt.close?.(),
        () => openrouter.close(),
        () => chat.stop(),
        () => engine.stop(),
        () => projects.pending,
        () => historySaves,
        () => history.flush(),
        () => galleryBatch.catch(() => {}),
        () => gallery.pending,
        // (0.6.598) The indexes at rest (no folder read any more), the colours of the thumbnails written.
        () => history.whenIdle(),
        () => gallery.whenIdle(),
        () => thumbnails.flush(),
      ])
        try {
          await step();
        } catch (error) {
          failure ??= error;
        }
      // A closing that failed is no restart: the update is given up (/api/updates/install), and the launcher,
      // told « stopped », ends: told « restarting », it waited three minutes for an instance that never came.
      const said = applyingUpdate && !failure ? 'restarting' : 'stopped';
      if (controlResponse && !controlResponse.destroyed) controlResponse.end(JSON.stringify({ state: said }) + '\n');
      server.closeAllConnections();
      await serverClosed;
      if (failure) throw failure;
    })());
  }
  async function stopApplication() {
    // (0.6.389) Said before anything is waited for: the build of llama.cpp just installed waited for the model
    // to be free without knowing of the stop, a creation long (15 minutes at most), the port still held while
    // the page said « Application arrêtée ».
    leaving = true;
    installController.abort();
    llamaBuilds.cancel();
    dictation.cancel();
    llmAdvice.cancel();
    systemLive.stop();
    voice.cancel();
    await installTask;
    await llamaInstalling;
    return closeApplication();
  }
  return { url, close: stopApplication };
}

/**
 * Starts the launcher of this folder again, as a double click on it would: in a console window
 * of its own on Windows, in the background elsewhere. It finds the running instance, stops it
 * and starts the new one; if it cannot, the running instance simply stays. `restart`: the
 * instance is replaced even when the files of the folder have not changed.
 */
export function startLauncher({ root, port, restart = false }, { platform = process.platform, spawnProcess = spawn } = {}) {
  const script = [
    process.execPath,
    join(root, 'scripts', 'launch.mjs'),
    `--port=${port}`,
    '--wait-idle',
    ...(restart ? ['--restart'] : []),
  ];
  const options = { cwd: root, stdio: 'ignore', detached: true, windowsHide: true },
    quoted = value => `"${value}"`,
    // (0.6.386) The line cmd.exe reads, written here with every path in quotes: given as separate arguments,
    // Node quoted only those with a space, and cmd.exe cut a folder named « R&D » at its « & » (« ^ » was
    // lost): « Redémarrer » did nothing, without a word.
    [program, launcher, ...flags] = script,
    line = ['start', quoted('Moodix'), '/D', quoted(root), quoted(program), quoted(launcher), ...flags],
    child =
      platform === 'win32'
        ? spawnProcess('cmd.exe', ['/d', '/s', '/c', quoted(line.join(' '))], {
            ...options,
            windowsVerbatimArguments: true,
          })
        : spawnProcess(script[0], script.slice(1), options);
  child.once('error', () => {});
  child.unref();
}
export function openBrowser(url, { platform = process.platform, spawnProcess = spawn, report = console.log } = {}) {
  const command = platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawnProcess(command, args, { stdio: 'ignore', detached: true, windowsHide: true, shell: false });
  let reported = false;
  const fallback = () => {
    if (!reported) {
      reported = true;
      report(`Ouvrez cette adresse dans votre navigateur : ${url}`);
    }
  };
  child.once('error', fallback);
  child.once('exit', code => {
    if (code !== 0) fallback();
  });
  child.unref();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (Number(process.versions.node.split('.')[0]) < 22) {
    console.error('Moodix nécessite Node.js 22 ou ultérieur.');
    process.exitCode = 1;
  } else {
    let port = 8787;
    try {
      const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
      const portArg = process.argv.find(arg => arg.startsWith('--port=') || arg.startsWith('--update-port='));
      port = portArg ? Number(portArg.split('=')[1]) : 8787;
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port invalide.');
      const app = await createApplication({
        port,
        managed: process.env.ATELIER_MANAGED_LAUNCH === '1',
        updateChecker: ({ signal }) => checkForUpdates({ currentVersion: version, signal }),
        updateInstaller: {
          prepare: args => prepareUpdate({ ...args, root, currentVersion: version }),
          launch: launchInstaller,
        },
      });
      console.log(`\nMoodix — ${app.url}\nLes conversations restent sur cet ordinateur. Ctrl+C pour arrêter.\n`);
      let closing = false;
      const close = async () => {
        if (closing) return;
        closing = true;
        await app.close();
        process.exitCode = 0;
      };
      process.on('SIGINT', close);
      process.on('SIGTERM', close);
      process.on('SIGHUP', close);
      if (process.argv.includes('--open')) openBrowser(app.url);
    } catch (error) {
      console.error(
        error.code === 'EADDRINUSE'
          ? `Le port ${port} est déjà utilisé. Relancez l’application avec son lanceur pour retrouver l’instance existante.`
          : error.message,
      );
      process.exitCode = 1;
    }
  }
}
