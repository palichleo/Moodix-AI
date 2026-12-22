import { layoutCount, layoutRecord, layoutWords } from './layout-boxes.mjs';

/**
 * For a character put in a video: { source, reference } as replace_character takes them again
 * (the video followed and the character, from the inputs the result was made with), else null.
 */
export function replacedAgain(request, record) {
  if ((request?.tool || request?.call?.function?.name) !== 'replace_character') return null;
  const as = { driving_video: 'source', reference_image: 'reference' },
    found = {};
  for (const ref of record?.parameters?.references ?? []) {
    const role = ref.as ?? as[ref.role];
    if (!role || found[role]) continue;
    // (0.6.596) With its place in its run: the second face of a batch was taken again as the first.
    if (ref.output_id)
      found[role] = {
        output: ref.output_id,
        ...(ref.output_conversation ? { conversation: ref.output_conversation } : {}),
        ...(Number.isInteger(ref.output_index) && ref.output_index > 0 ? { index: ref.output_index } : {}),
      };
    else if (ref.resource_id) found[role] = { resource: ref.resource_id };
    else if (Number.isInteger(ref.image)) found[role] = { image: ref.image };
  }
  return found.source && found.reference ? found : null;
}

/**
 * The result of a creation for the model, from its record (a take of the gallery), as the server writes it: what a take put
 * back in its conversation is given (detached-takes.mjs: `request` is then its call alone).
 * `error`: what went wrong after the take was made.
 * (0.6.943) Never that its copy is joined: when the user has the model look at what it makes, its copy comes after, and
 * the note of this result is settled then (transcript.mjs, lookNote and shownResult).
 */
export function takeContent(record, { request = null, studio = false, error = '' } = {}) {
  // A character put in a video: what to call again to change it (the video followed, not
  // the result; the same character), said with the result for the next request.
  const again = replacedAgain(request, record);
  // (0.6.477, his decision N11 of 21/11) A take made with boxes (MOSS Image) is told by its prompt and how many
  // boxes it had, never the JSON the model of images read: the chat model would copy it, and it is long.
  const boxed = layoutCount(record.prompt);
  record = layoutRecord(record);
  return JSON.stringify({
    status: error ? 'generated' : 'success',
    run_id: record.id,
    // Their numbers in the project, as the user sees them (« PRISE 14 »): the model names them so.
    ...(record.outputs.some(output => Number.isInteger(output.take))
      ? {
          takes: record.outputs.map(output => output.take ?? null),
          takes_note:
            'Pour l’utilisateur, ces prises s’appellent « PRISE n » (takes, une par sortie) : nomme-les par ce numéro, jamais par run_id. Pour en reprendre une, {"take": n} suffit.',
        }
      : {}),
    // Made in the Studio: the conversation shows it as a card.
    ...(studio ? { studio: true } : {}),
    use_as_source: { output: record.id },
    workflow: record.workflowName,
    prompt: record.prompt,
    ...(boxed ? { boxes: layoutWords(boxed) } : {}),
    workflow_id: record.workflowId,
    workflow_digest: record.parameters.workflow_digest,
    media_type: record.mediaType || 'image',
    parameters: Object.fromEntries(
      Object.entries(record.parameters).filter(([key]) =>
        [
          'workflow_id',
          'seed',
          'width',
          'height',
          'frames',
          'fps',
          'seconds',
          'language',
          'negative_prompt',
          'references',
          'reference_image',
          'reference_resource',
          'reference_frame',
          'routing_notes',
          'user_overrides',
        ].includes(key),
      ),
    ),
    reference_default_count: record.parameters.reference_default_count ?? 0,
    reference_defaults: record.parameters.reference_defaults || [],
    ...(record.mediaType === 'video' ? { stage: record.parameters.stage } : {}),
    ...(again ? { replace_again: again } : {}),
    reference_count: record.parameters?.reference_count ?? null,
    reference_capacity: record.parameters?.reference_capacity ?? null,
    reference_mode: record.parameters?.reference_mode || 'unknown',
    outputs: record.outputs.map(o => o.source),
    ...(error ? { warning: error } : {}),
    note: again
      ? 'Personnage remplacé dans la vidéo, affichée à l’utilisateur. Tu ne l’as pas vue : n’écris ni commentaire ni description. ' +
        'Pour la changer ensuite (ce qui se voit, un détail, le personnage), rappelle replace_character avec replace_again et le changement dans prompt ; pour un autre personnage sans image, character à la place de reference. ' +
        'extend_video ne fait que la prolonger dans le temps. La taille et la place du personnage sont celles de ce qu’il remplace : un prompt ne les change pas, dis-le si on te le demande.'
      : record.mediaType === 'audio'
        ? 'Son généré et proposé à l’écoute de l’utilisateur. Tu ne peux pas l’entendre : n’écris ni commentaire ni description, ton texte ne serait pas affiché. Si la demande exige encore une génération, appelle l’outil ; chaque son demande la confirmation de l’utilisateur. Sinon termine sans texte.'
        : record.mediaType === 'video'
          ? 'Vidéo générée et affichée à l’utilisateur. Tu ne l’as pas vue : n’écris ni commentaire ni description, ton texte ne serait pas affiché. Si la demande exige encore une génération, appelle l’outil ; chaque vidéo demande la confirmation de l’utilisateur. Si l’utilisateur demande une vérification, consulte sa planche d’images avec local_read_output, par son numéro. Sinon termine sans texte.'
          : 'Image générée et affichée à l’utilisateur. Tu ne l’as pas vue : n’écris ni commentaire ni description, ton texte ne serait pas affiché. Si la demande exige encore une génération, appelle l’outil. Si l’utilisateur a demandé une vérification, consulte la copie compressée avec local_read_output, par son numéro. Sinon termine sans texte.',
    // (0.6.528) An object in 3D, shown to the user: its own words, never those of an image.
    ...(record.mediaType === 'object'
      ? {
          note:
            'Objet 3D généré et affiché à l’utilisateur. Tu ne peux pas le voir : n’écris ni commentaire ni ' +
            'description. Ce n’est pas une image : il ne s’agrandit pas, ne s’anime pas et ne sert pas d’image ' +
            'de départ. Sinon termine sans texte.',
        }
      : {}),
  });
}
