/** Store links that identify a game, and which messages can start a watch. */

export const PC_STORES = [
  {id: 'steam', shopId: 61, label: 'Steam'},
  {id: 'epic', shopId: 16, label: 'Epic Games Store'},
  {id: 'ubisoft', shopId: 62, label: 'Ubisoft Store'},
  {id: 'ea', shopId: 52, label: 'EA App'},
  {id: 'battlenet', shopId: 4, label: 'Battle.net'},
  {id: 'gog', shopId: 35, label: 'GOG'},
  {id: 'microsoft', shopId: 48, label: 'Microsoft Store'},
];

export const CONSOLE_STORES = [
  {id: 'playstation', label: 'PlayStation Store', platform: 'playstation'},
  {id: 'xbox', label: 'Xbox Store', platform: 'xbox'},
  {id: 'nintendo', label: 'Nintendo eShop', platform: 'nintendo'},
];

export const PLATFORMS = ['pc', 'playstation', 'xbox', 'nintendo'];

const THREAD_STARTER = 21;

export function titleFromSlug(slug) {
  return decodeURIComponent(String(slug || ''))
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeGameTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Catalog rows whose names agree with the query.
 * "Hades PS5" agrees with "Hades". "minecraft for windows" agrees with "Minecraft".
 * Unrelated rows are left out, even when the search list leads with a more popular game.
 */
export function bestTitleMatch(items, query) {
  const list = items || [];
  const wanted = normalizeGameTitle(query);
  if (!wanted) return [];
  const nameOf = (item) => normalizeGameTitle(item?.title);
  const exact = list.filter((item) => {
    const name = nameOf(item);
    return name === wanted || name.startsWith(`${wanted} `) || name.startsWith(`${wanted}:`);
  });
  if (exact.length) return exact;
  const extended = list.filter((item) => {
    const name = nameOf(item);
    return name.length >= 3 && (wanted.startsWith(`${name} `) || wanted.startsWith(`${name}:`));
  });
  if (!extended.length) return [];
  const longest = Math.max(...extended.map((item) => nameOf(item).length));
  return extended.filter((item) => nameOf(item).length === longest);
}

function cleanUrl(raw) {
  return String(raw || '').replace(/[),.]+$/g, '');
}

export function parseStoreUrl(raw) {
  let url;
  try {
    url = new URL(cleanUrl(raw));
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const path = url.pathname;

  if (host === 'allkeyshop.com' || host.endsWith('.allkeyshop.com')) return null;

  if (host === 'store.rockstargames.com' || host === 'rockstargames.com') {
    return {unsupported: true, label: 'Rockstar Launcher'};
  }

  const steam = path.match(/\/app\/(\d+)/);
  if (host === 'store.steampowered.com' && steam) {
    const slug = path.split('/').filter(Boolean)[2];
    return storeLink('steam', 'pc', `app/${steam[1]}`, titleFromSlug(slug));
  }

  if (host === 'store.epicgames.com') {
    const slug = path.match(/\/p\/([^/]+)/)?.[1];
    if (slug) return storeLink('epic', 'pc', slug, titleFromSlug(slug));
  }

  if (host === 'store.ubisoft.com') {
    const parts = path.split('/').filter(Boolean);
    const slug = parts.at(-1);
    if (slug) return storeLink('ubisoft', 'pc', slug, titleFromSlug(slug));
  }

  if (host === 'ea.com') {
    const parts = path.split('/').filter(Boolean);
    const gamesAt = parts.indexOf('games');
    const slug = gamesAt >= 0 ? parts.at(-1) : null;
    if (slug) return storeLink('ea', 'pc', slug, titleFromSlug(slug));
  }

  if (host === 'shop.battle.net' || host.endsWith('.shop.battle.net')) {
    const slug = path.match(/\/product\/([^/]+)/)?.[1];
    if (slug) return storeLink('battlenet', 'pc', slug, titleFromSlug(slug));
  }

  if (host === 'gog.com') {
    const slug = path.match(/\/game\/([^/]+)/)?.[1];
    if (slug) return storeLink('gog', 'pc', slug, titleFromSlug(slug));
  }

  if (host === 'apps.microsoft.com' || host === 'microsoft.com') {
    const slug = path.match(/\/(?:detail|p)\/(?:[^/]+\/)?([^/]+)/)?.[1];
    if (slug) return storeLink('microsoft', 'pc', slug, titleFromSlug(slug));
  }

  if (host === 'xbox.com') {
    const parts = path.match(/\/games\/store\/([^/]+)(?:\/([^/?#]+))?/i);
    if (parts?.[1]) {
      const slug = parts[1];
      const storeId = parts[2] && /^9[a-z0-9]+$/i.test(parts[2]) ? parts[2].toLowerCase() : null;
      const link = consoleLink('xbox', storeId || slug, titleFromSlug(slug));
      // Xbox storefront ids are Microsoft Store ids; ITAD resolves them under shop 48.
      if (storeId) {
        link.shopId = 48;
        link.productId = storeId;
      }
      return link;
    }
  }

  if (host === 'store.playstation.com') {
    const slug = path.match(/\/(?:product|concept)\/([^/]+)/)?.[1];
    if (slug) return consoleLink('playstation', slug, titleFromSlug(slug));
  }

  if (host === 'nintendo.com' && /\/store\/products\/([^/]+)/.test(path)) {
    const slug = path.match(/\/store\/products\/([^/]+)/)[1];
    return consoleLink('nintendo', slug, titleFromSlug(slug));
  }

  return null;
}

function storeLink(id, platform, productId, titleGuess) {
  const meta = PC_STORES.find((store) => store.id === id);
  return {
    unsupported: false,
    id,
    label: meta.label,
    shopId: meta.shopId,
    platform,
    side: 'pc',
    productId,
    appId: id === 'steam' ? Number(productId.slice(4)) : null,
    titleGuess,
  };
}

function consoleLink(id, productId, titleGuess) {
  const meta = CONSOLE_STORES.find((store) => store.id === id);
  return {
    unsupported: false,
    id,
    label: meta.label,
    shopId: null,
    platform: meta.platform,
    side: 'console',
    productId,
    appId: null,
    titleGuess,
  };
}

export function findStoreLinks(text) {
  const urls = String(text || '').match(/https?:\/\/[^\s<>]+/gi) || [];
  const links = [];
  const seen = new Set();
  let unsupported = null;
  for (const raw of urls) {
    const link = parseStoreUrl(raw);
    if (!link) continue;
    if (link.unsupported) {
      unsupported = unsupported || link;
      continue;
    }
    const key = `${link.id}:${link.productId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(link);
  }
  return {links, unsupported};
}

export function findStoreLink(text) {
  const {links, unsupported} = findStoreLinks(text);
  if (links.length) return links[0];
  return unsupported;
}

export function isCommand(content, prefix = '!') {
  const text = String(content || '').trim();
  if (!prefix || !text.startsWith(prefix)) return false;
  return /^[a-z]/i.test(text.slice(prefix.length));
}

export function kindFromType(type) {
  if (Number(type) === 15) return 'forum';
  if (Number(type) === 0) return 'text';
  return null;
}

export function resolveWatch(input) {
  if (!input?.guildId || input.authorBot) return null;
  const prefix = input.prefix || '!';
  if (isCommand(input.content, prefix)) return null;
  const watched = input.watched || [];
  const forum = watched.find((channel) => channel.kind === 'forum' && channel.id === input.parentId);
  if (forum) {
    const starter = String(input.messageId) === String(input.channelId) || Number(input.messageType) === THREAD_STARTER;
    const text = starter ? `${input.threadName || ''}\n${input.content || ''}` : (input.content || '');
    return finishWatch(input, 'thread', text, starter);
  }
  const text = watched.find((channel) => channel.kind === 'text' && channel.id === input.channelId);
  if (text) return finishWatch(input, 'reply', input.content || '', false);
  const textThread = watched.find((channel) => channel.kind === 'text' && channel.id === input.parentId);
  if (textThread) return finishWatch(input, 'thread', input.content || '', false);
  return null;
}

function finishWatch(input, replyMode, text, askLink) {
  const base = {
    replyMode,
    guildId: input.guildId,
    channelId: input.channelId,
    messageId: input.messageId,
  };
  const {links, unsupported} = findStoreLinks(text);
  if (links.length) return {...base, action: 'watch', link: links[0], links};
  if (unsupported) return {...base, action: 'unsupported', store: unsupported.label};
  if (!askLink) return null;
  const title = String(input.threadName || input.content || '').trim().split('\n')[0];
  return {...base, action: 'ask-link', title};
}
