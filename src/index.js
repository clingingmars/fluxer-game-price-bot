/** Game Price Bot. Forum posts and text-channel store links get PC and console prices. */

import fs from 'node:fs';
import path from 'node:path';
import {Client, Events, MessageFlags, parsePrefixCommand} from '@fluxerjs/core';
import {assertNotRoot} from './account.js';
import {createAllKeyShop} from './allkeyshop.js';
import {handleCommand} from './commands.js';
import {currenciesAlign, expectedCurrency} from './compare.js';
import {replacePricePost} from './deliver.js';
import {formatAskLink, formatQuote} from './format.js';
import {createItad} from './itad.js';
import {findStoreLink, resolveWatch} from './parse.js';
import {memberHasManagerRole} from './permissions.js';
import {buildQuote, storedLine} from './quote.js';
import {scanOnce} from './scan.js';
import {assertDataWritable, createStore} from './store.js';

try {
  assertNotRoot();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

loadEnv(path.resolve('.env'));

const INSTANCE = process.env.FLUXER_INSTANCE_URL;
const TOKEN = process.env.FLUXER_BOT_TOKEN;
const PREFIX = process.env.BOT_PREFIX || '!';
const COUNTRY = (process.env.PRICE_COUNTRY || 'US').toUpperCase();
const CURRENCY = (process.env.PRICE_CURRENCY || expectedCurrency(COUNTRY)).toLowerCase();
const DATA_DIR = process.env.DATA_DIR || './data';
const SCAN_INTERVAL_MS = Math.max(60_000, Number(process.env.SCAN_INTERVAL_MS) || 86_400_000);
const FREE_CHANNEL = process.env.FREE_GAMES_CHANNEL_ID || '';

if (!INSTANCE) {
  console.error('FLUXER_INSTANCE_URL is required');
  process.exit(1);
}
if (!TOKEN) {
  console.error('FLUXER_BOT_TOKEN is required');
  process.exit(1);
}
if (!currenciesAlign(COUNTRY, CURRENCY)) {
  console.error(`PRICE_CURRENCY ${CURRENCY} does not match PRICE_COUNTRY ${COUNTRY} (${expectedCurrency(COUNTRY)})`);
  process.exit(1);
}
if (!process.env.ITAD_API_KEY) {
  console.error('ITAD_API_KEY is required');
  process.exit(1);
}

try {
  await assertDataWritable(DATA_DIR);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const itad = createItad({key: process.env.ITAD_API_KEY, country: COUNTRY});
const aks = createAllKeyShop({
  token: process.env.AKS_API_TOKEN,
  currency: CURRENCY,
  country: COUNTRY,
  base: process.env.AKS_API_BASE,
  catalogUrl: process.env.AKS_CATALOG_URL,
  enableCatalog: process.env.AKS_ENABLE_CATALOG !== '0',
});
const store = createStore(path.join(DATA_DIR, 'state.json'));
await store.load();

const NO_PING = {parse: []};
const SEND_FLAGS = MessageFlags.SuppressEmbeds;
let scanning = false;

const client = await Client.fromDiscovery(INSTANCE);
client.on('error', (error) => {
  console.error('client error', error?.message || error);
});

client.on(Events.MessageCreate, async (message) => {
  try {
    if (message.author?.bot) return;
    const parsed = parsePrefixCommand(message.content || '', PREFIX);
    if (parsed) {
      const content = await handleCommand({
        name: parsed.command,
        args: parsed.args,
        prefix: PREFIX,
        guildId: message.guildId || null,
        userId: message.author.id,
        isManager: await memberHasManagerRole(message.guild, message.author.id),
        store,
        itad,
        aks,
        currency: CURRENCY,
        findStoreLink,
        resolveChannel: (id) => client.channels.fetch(id),
      });
      if (content) {
        await ensureThreadOpen(message.channel);
        await message.reply({content, flags: SEND_FLAGS}, {ping: false});
      }
      return;
    }
    await watchMessage(message);
  } catch (error) {
    console.error('message failed', error?.message || error);
  }
});

function profileBio() {
  return `Compares PC and console game prices. Try \`${PREFIX}pricehelp\``;
}

/** Server profile line, same shape as the link and meeting bots' bio. */
async function publishProfileBio() {
  const bio = profileBio();
  let guilds = client.guilds?.cache ? [...client.guilds.cache.values()] : [];
  if (!guilds.length && client.guilds?.fetch) {
    const fetched = await client.guilds.fetch().catch(() => null);
    if (fetched?.values) guilds = [...fetched.values()];
    else if (Array.isArray(fetched)) guilds = fetched;
  }
  for (const guild of guilds) {
    try {
      const me = await guild.members.fetchMe();
      if (me?.bio === bio) continue;
      await me.edit({bio});
      console.log('set member bio', guild.id);
    } catch (err) {
      console.error('member bio failed', guild?.id, err?.message || err);
    }
  }
}

client.on(Events.Ready, () => {
  console.log(`Game Price Bot logged in as ${client.user?.username}`);
  console.log('IsThereAnyDeal on');
  if (!aks) console.log('AllKeyShop off; PC prices only');
  else if (aks.mode === 'catalog') console.log('AllKeyShop catalog on (no token); key shops and consoles');
  else console.log('AllKeyShop affiliate API on');
  try {
    client.user?.setPresence?.({
      status: 'online',
      activities: [{name: `${PREFIX}pricehelp`, type: 0}],
    });
  } catch (err) {
    console.error('presence failed', err);
  }
  publishProfileBio().catch((err) => console.error('profile bio failed', err));
});

await client.login(TOKEN);
armScan();

async function watchMessage(message) {
  const decision = resolveWatch({
    guildId: message.guildId || null,
    channelId: message.channelId,
    parentId: message.channel?.parentId || null,
    messageId: message.id,
    authorBot: Boolean(message.author?.bot),
    content: message.content,
    threadName: message.channel?.name || '',
    messageType: message.type,
    watched: store.channels(message.guildId),
    prefix: PREFIX,
  });
  if (!decision) return;
  await ensureThreadOpen(message.channel);
  if (decision.action === 'unsupported') {
    await message.reply({content: `${decision.store} is not tracked.`, flags: SEND_FLAGS}, {ping: false});
    return;
  }
  if (decision.action === 'ask-link') {
    const match = await suggest(decision.title);
    await message.reply({content: formatAskLink(match), flags: SEND_FLAGS}, {ping: false});
    return;
  }
  const links = decision.links?.length ? decision.links : [decision.link];
  for (let i = 0; i < links.length; i += 1) {
    const suffix = links.length > 1 ? `:${i}` : '';
    const watchId = `${message.guildId}:${message.id}${suffix}`;
    // Gateway reconnects can replay MessageCreate for an already-tracked post.
    if (store.watches().some((watch) => watch.id === watchId)) continue;

    const quote = await buildQuote({
      link: links[i],
      allowFuzzy: true,
      itad,
      aks,
      hidden: store.hiddenShops(message.guildId),
      currency: CURRENCY,
    });
    const sent = await message.reply({content: formatQuote(quote), flags: SEND_FLAGS}, {ping: false});
    if (quote.ambiguous || !Object.keys(quote.lines).length) continue;
    const lines = {};
    for (const [platform, line] of Object.entries(quote.lines)) lines[platform] = storedLine(line);
    const botMessageId = sent?.id != null ? String(sent.id) : null;
    await store.saveWatch({
      id: watchId,
      guildId: message.guildId,
      channelId: decision.channelId,
      messageId: decision.messageId,
      botMessageId,
      botMessageIds: botMessageId ? [botMessageId] : [],
      replyMode: decision.replyMode,
      title: quote.title,
      lines,
    });
  }
}

async function suggest(title) {
  if (!title) return null;
  if (itad) {
    const found = await itad.resolve({title}).catch(() => null);
    if (found?.title && !found.ambiguous) return found.title;
    return null;
  }
  if (!aks) return null;
  const found = await aks.lowest({title, platform: 'pc', currency: CURRENCY, pickFirst: false}).catch(() => null);
  if (found && !found.ambiguous && found.title) return found.title;
  return null;
}

function armScan() {
  const last = store.lastScanAt() || 0;
  const wait = last ? Math.max(0, last + SCAN_INTERVAL_MS - Date.now()) : SCAN_INTERVAL_MS;
  setTimeout(async () => {
    await runScan();
    armScan();
  }, wait);
}

async function runScan() {
  if (scanning) return;
  scanning = true;
  try {
    await scanOnce({
      store,
      itad,
      aks,
      currency: CURRENCY,
      deliver,
      postFree: FREE_CHANNEL ? postFree : null,
    });
  } catch (error) {
    console.error('scan failed', error?.message || error);
  } finally {
    scanning = false;
  }
}

async function deliver(watch, content) {
  try {
    const channel = await client.channels.fetch(watch.channelId);
    await ensureThreadOpen(channel);
    return await replacePricePost(channel, watch, () => channel.send({
      content,
      flags: SEND_FLAGS,
      allowedMentions: NO_PING,
      ping: false,
      replyTo: watch.replyMode === 'reply'
        ? {channelId: watch.channelId, messageId: watch.messageId, guildId: watch.guildId}
        : undefined,
    }), {botUserId: client.user?.id});
  } catch (error) {
    console.error('price reply failed', watch.channelId, error?.message || error);
    return false;
  }
}

/** Unlock and unarchive a closed forum post / thread before sending. */
async function ensureThreadOpen(channel) {
  if (!channel) return;
  const isThread = typeof channel.isThread === 'function' ? channel.isThread() : Boolean(channel.archived != null || channel.locked != null);
  if (!isThread) return;
  try {
    if (channel.locked && typeof channel.setLocked === 'function') {
      await channel.setLocked(false, 'Reopen for price update');
    }
    if (channel.archived && typeof channel.setArchived === 'function') {
      await channel.setArchived(false, 'Reopen for price update');
    }
  } catch (error) {
    console.error('thread reopen failed', channel.id, error?.message || error);
  }
}

async function postFree(content) {
  const channel = await client.channels.fetch(FREE_CHANNEL);
  await channel.send({content, flags: SEND_FLAGS, allowedMentions: NO_PING, ping: false});
}

function loadEnv(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] == null || process.env[key] === '') {
      process.env[key] = trimmed.slice(eq + 1).trim();
    }
  }
}
