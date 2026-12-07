/** Replace the previous price posts for one watch. */

/** Ids of this watch's price posts, oldest first. */
export function priceMessageIds(watch) {
  const listed = Array.isArray(watch?.botMessageIds) ? watch.botMessageIds : [];
  const seen = new Set();
  const ids = [];
  for (const id of [...listed, watch?.botMessageId]) {
    const value = id != null ? String(id) : '';
    if (!value || seen.has(value)) continue;
    seen.add(value);
    ids.push(value);
  }
  return ids;
}

/**
 * Delete earlier price posts by id, then send the update.
 * A fetch of the old post fails once it is past the history cutoff, so the
 * delete has to use the id the bot already stored.
 */
export async function replacePricePost(channel, watch, send) {
  const kept = [];
  for (const id of priceMessageIds(watch)) {
    try {
      await channel.bulkDelete([id]);
    } catch (error) {
      if (missingMessage(error)) continue;
      kept.push(id);
      console.error('previous price reply delete failed', id, error?.message || error);
    }
  }
  const sent = await send();
  const nextId = sent?.id != null ? String(sent.id) : '';
  const botMessageIds = nextId ? [...kept, nextId] : kept;
  return {botMessageId: botMessageIds.at(-1) || null, botMessageIds};
}

function missingMessage(error) {
  const status = error?.statusCode ?? error?.status;
  if (status === 404) return true;
  const code = String(error?.code || '');
  if (code === 'UNKNOWN_MESSAGE' || code === 'MESSAGE_NOT_FOUND') return true;
  return /unknown message|message .+ not found/i.test(String(error?.message || ''));
}
