/** JSON file for watches, channel lists, shop filters, and wishlists. */

import fs from 'node:fs/promises';
import path from 'node:path';
import {WISHLIST_MAX} from './compare.js';

export {WISHLIST_MAX};

function empty() {
  return {guilds: {}, watches: [], wishlists: {}, lastScanAt: null, scanIntervalMs: null};
}

/** Throw when the process cannot create a file in the state directory. */
export async function assertDataWritable(dir) {
  const probe = path.join(dir, `.write-probe-${process.pid}`);
  try {
    await fs.mkdir(dir, {recursive: true});
    await fs.writeFile(probe, 'ok');
  } catch (error) {
    const denied = new Error(
      `Cannot write ${dir} (${error.code || error.message}). The data directory has to be owned by the user running the bot.`,
    );
    denied.code = error.code || 'EACCES';
    throw denied;
  } finally {
    await fs.unlink(probe).catch(() => {});
  }
}

export function createStore(file) {
  let state = empty();
  let chain = Promise.resolve();

  function update(mutator) {
    const run = chain.then(async () => {
      const next = mutator(state);
      if (next) state = next;
      await fs.mkdir(path.dirname(file), {recursive: true});
      const tmp = `${file}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(state, null, 2));
      await fs.rename(tmp, file);
      return state;
    });
    chain = run.then(() => {}, () => {});
    return run;
  }

  function guild(id) {
    return state.guilds[id] || {channels: [], hiddenShops: []};
  }

  return {
    async load() {
      try {
        const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
        state = {...empty(), ...parsed, guilds: parsed.guilds || {}, wishlists: parsed.wishlists || {}};
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      return state;
    },
    snapshot() {
      return state;
    },
    channels(guildId) {
      return guild(guildId).channels;
    },
    hiddenShops(guildId) {
      return guild(guildId).hiddenShops;
    },
    watches() {
      return state.watches;
    },
    wishlist(userId) {
      return state.wishlists[userId] || [];
    },
    lastScanAt() {
      return state.lastScanAt;
    },
    scanIntervalMs() {
      return state.scanIntervalMs;
    },
    setScanIntervalMs(ms) {
      return update((current) => ({...current, scanIntervalMs: ms == null ? null : ms}));
    },
    setChannel(guildId, channel) {
      return update((current) => {
        const row = current.guilds[guildId] || {channels: [], hiddenShops: []};
        const channels = row.channels.filter((item) => item.id !== channel.id);
        channels.push({id: channel.id, kind: channel.kind});
        return {...current, guilds: {...current.guilds, [guildId]: {...row, channels}}};
      });
    },
    removeChannel(guildId, channelId) {
      return update((current) => {
        const row = current.guilds[guildId] || {channels: [], hiddenShops: []};
        return {
          ...current,
          guilds: {
            ...current.guilds,
            [guildId]: {...row, channels: row.channels.filter((item) => item.id !== channelId)},
          },
        };
      });
    },
    hideShop(guildId, name) {
      return update((current) => {
        const row = current.guilds[guildId] || {channels: [], hiddenShops: []};
        const hidden = row.hiddenShops.filter((item) => item.toLowerCase() !== name.toLowerCase());
        hidden.push(name.trim());
        return {...current, guilds: {...current.guilds, [guildId]: {...row, hiddenShops: hidden}}};
      });
    },
    showShop(guildId, name) {
      return update((current) => {
        const row = current.guilds[guildId] || {channels: [], hiddenShops: []};
        return {
          ...current,
          guilds: {
            ...current.guilds,
            [guildId]: {
              ...row,
              hiddenShops: row.hiddenShops.filter((item) => item.toLowerCase() !== name.toLowerCase()),
            },
          },
        };
      });
    },
    resetShops(guildId) {
      return update((current) => {
        const row = current.guilds[guildId] || {channels: [], hiddenShops: []};
        return {...current, guilds: {...current.guilds, [guildId]: {...row, hiddenShops: []}}};
      });
    },
    addWishlist(userId, item) {
      let result;
      return update((current) => {
        const list = current.wishlists[userId] || [];
        if (list.some((game) => game.title.toLowerCase() === item.title.toLowerCase())) {
          result = {ok: false, reason: 'duplicate', list};
          return current;
        }
        if (list.length >= WISHLIST_MAX) {
          result = {ok: false, reason: 'full', list};
          return current;
        }
        const next = [...list, item];
        result = {ok: true, list: next};
        return {...current, wishlists: {...current.wishlists, [userId]: next}};
      }).then(() => result);
    },
    removeWishlist(userId, title) {
      let result;
      return update((current) => {
        const list = current.wishlists[userId] || [];
        const next = list.filter((game) => game.title.toLowerCase() !== title.toLowerCase());
        result = {ok: next.length !== list.length, list: next};
        return {...current, wishlists: {...current.wishlists, [userId]: next}};
      }).then(() => result);
    },
    saveWatch(watch) {
      return update((current) => {
        const watches = current.watches.filter((item) => item.id !== watch.id);
        watches.push(watch);
        return {...current, watches};
      });
    },
    setLastScan(at) {
      return update((current) => ({...current, lastScanAt: at}));
    },
  };
}
