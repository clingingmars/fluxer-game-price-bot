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
 * delete has to use the id the bot already stored. Also sweeps recent bot
 * posts for the same title, so a reconnect replay cannot leave duplicates.
 */
export async function replacePricePost(channel, watch, send, {botUserId} = {}) {
  const known = priceMessageIds(watch);
  const kept = [];
  const deleted = new Set();

  for (const id of known) {
    if (await deletePriceMessage(channel, id, kept)) deleted.add(id);
  }

  for (const id of await orphanPriceMessageIds(channel, watch, botUserId, deleted)) {
    if (await deletePriceMessage(channel, id, kept)) deleted.add(id);
  }

  const sent = await send();
  const nextId = sent?.id != null ? String(sent.id) : '';
  const botMessageIds = nextId ? [...kept, nextId] : kept;
  return {botMessageId: botMessageIds.at(-1) || null, botMessageIds};
}

async function deletePriceMessage(channel, id, kept) {
  try {
    await channel.bulkDelete([id]);
    return true;
  } catch (error) {
    if (missingMessage(error)) return true;
    kept.push(id);
    console.error('previous price reply delete failed', id, error?.message || error);
    return false;
  }
}

/** Recent bot posts in this channel that look like price replies for the watch title. */
async function orphanPriceMessageIds(channel, watch, botUserId, alreadyDeleted) {
  if (!botUserId || !watch?.title || typeof channel?.messages?.fetch !== 'function') return [];
  const prefix = `**${watch.title}**`;
  try {
    const recent = await channel.messages.fetch({limit: 50});
    const rows = recent?.values ? [...recent.values()] : Array.isArray(recent) ? recent : [];
    const ids = [];
    for (const msg of rows) {
      const id = msg?.id != null ? String(msg.id) : '';
      if (!id || alreadyDeleted.has(id)) continue;
      if (String(msg.author?.id) !== String(botUserId)) continue;
      if (!String(msg.content || '').startsWith(prefix)) continue;
      ids.push(id);
    }
    return ids;
  } catch (error) {
    console.error('price reply sweep failed', error?.message || error);
    return [];
  }
}

function missingMessage(error) {
  const status = error?.statusCode ?? error?.status;
  if (status === 404) return true;
  const code = String(error?.code || '');
  if (code === 'UNKNOWN_MESSAGE' || code === 'MESSAGE_NOT_FOUND') return true;
  return /unknown message|message .+ not found/i.test(String(error?.message || ''));
}
