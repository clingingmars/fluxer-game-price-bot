/** Prefix commands for Game Price Bot. */

import {formatFree, formatHistory, formatPlatforms, formatQuote, helpText} from './format.js';
import {formatDuration, parseDuration, resolveScanInterval, SCAN_INTERVAL_DEFAULT_MS} from './interval.js';
import {kindFromType} from './parse.js';
import {buildQuote} from './quote.js';

export async function handleCommand(ctx) {
  const name = String(ctx.name || '').toLowerCase();
  const args = ctx.args || [];
  if (name === 'pricehelp') return helpText(ctx.prefix);
  if (name === 'platforms') return formatPlatforms(ctx.store.hiddenShops(ctx.guildId));
  if (name === 'stores') return stores(ctx, args);
  if (name === 'watch') return watch(ctx, args);
  if (name === 'scaninterval') return scanInterval(ctx, args);
  if (name === 'wishlist') return wishlist(ctx, args);
  if (!ctx.itad) return 'Set ITAD_API_KEY before price lookups.';
  if (name === 'price') return price(ctx, args.join(' '));
  if (name === 'pricehistory') return priceHistory(ctx, args.join(' '));
  if (name === 'freegames') return freeGames(ctx);
  return null;
}

async function price(ctx, text) {
  if (!text) return `Usage: \`${ctx.prefix}price <title or store url>\``;
  const quote = await quoteFor(ctx, text, false);
  return formatQuote(quote);
}

async function priceHistory(ctx, text) {
  if (!text) return `Usage: \`${ctx.prefix}pricehistory <title or store url>\``;
  const quote = await quoteFor(ctx, text, false);
  if (quote.ambiguous || !quote.title) return formatQuote(quote);
  const log = ctx.itad && quote.itadId ? await ctx.itad.history(quote.itadId).catch(() => []) : [];
  const lows = ['pc', 'playstation', 'xbox', 'nintendo'].map((platform) => ({
    platform,
    offer: quote.lines?.[platform]?.historicalLow || null,
  }));
  return formatHistory(quote.title, {log, lows});
}

async function freeGames(ctx) {
  const rows = [];
  if (ctx.itad) rows.push(...await ctx.itad.freeDeals().catch(() => []));
  if (ctx.aks?.freeDeals) rows.push(...await ctx.aks.freeDeals().catch(() => []));
  if (!rows.length) return 'No free games were returned.';
  return formatFree(rows);
}

async function wishlist(ctx, args) {
  const action = String(args[0] || 'list').toLowerCase();
  const rest = args.slice(action === 'list' ? 0 : 1).join(' ').trim();
  if (action === 'add') {
    if (!ctx.itad) return 'Set ITAD_API_KEY before adding a wishlist game.';
    if (!rest) return `Usage: \`${ctx.prefix}wishlist add <title or store url>\``;
    const quote = await quoteFor(ctx, rest, false);
    if (quote.ambiguous) return formatQuote(quote);
    if (!quote.title || !Object.keys(quote.lines).length) return `No current price for ${rest}.`;
    const saved = await ctx.store.addWishlist(ctx.userId, {
      title: quote.title,
      itadId: quote.itadId,
      query: rest,
    });
    if (!saved.ok && saved.reason === 'full') return 'Your wishlist is full (10 games).';
    if (!saved.ok && saved.reason === 'duplicate') return `${quote.title} is already on your wishlist.`;
    return `Added ${quote.title}. ${saved.list.length}/10.`;
  }
  if (action === 'remove') {
    if (!rest) return `Usage: \`${ctx.prefix}wishlist remove <title>\``;
    const saved = await ctx.store.removeWishlist(ctx.userId, rest);
    return saved.ok ? `Removed ${rest}.` : `${rest} is not on your wishlist.`;
  }
  const list = ctx.store.wishlist(ctx.userId);
  if (!list.length) return 'Your wishlist is empty.';
  if (!ctx.itad) return list.map((game) => `- ${game.title}`).join('\n');
  const lines = [`**Wishlist** (${list.length}/10)`];
  for (const game of list) {
    const quote = await quoteFor(ctx, game.query || game.title, true);
    const cheap = cheapestLine(quote);
    lines.push(cheap ? `- ${game.title}: ${cheap.merchant} ${Number(cheap.amount).toFixed(2)} ${String(cheap.currency).toUpperCase()}` : `- ${game.title}: no current price`);
  }
  return lines.join('\n');
}

async function stores(ctx, args) {
  if (!ctx.guildId) return 'Shop filters are set inside a server.';
  if (!ctx.isManager) return 'Managers change the shop filter.';
  const action = String(args[0] || 'list').toLowerCase();
  if (action === 'all' && args.length === 1) {
    await ctx.store.resetShops(ctx.guildId);
    return 'This server shows every shop again.';
  }
  if (action === 'off' || action === 'on') {
    const name = args.slice(1).join(' ').trim();
    if (!name) return `Usage: \`${ctx.prefix}stores ${action} <shop>\``;
    if (action === 'off') await ctx.store.hideShop(ctx.guildId, name);
    else await ctx.store.showShop(ctx.guildId, name);
  }
  return formatPlatforms(ctx.store.hiddenShops(ctx.guildId));
}

async function watch(ctx, args) {
  if (!ctx.guildId) return 'Channel watches are set inside a server.';
  const action = String(args[0] || 'list').toLowerCase();
  if (action === 'list') return formatWatch(ctx);
  if (!ctx.isManager) return 'Managers change watched channels.';
  const id = channelId(args.slice(1).join(' '));
  if (!id) return `Usage: \`${ctx.prefix}watch ${action} #channel\``;
  if (action === 'remove') {
    await ctx.store.removeChannel(ctx.guildId, id);
    return formatWatch(ctx);
  }
  if (action !== 'add') return formatWatch(ctx);
  const channel = await ctx.resolveChannel(id);
  const kind = kindFromType(channel?.type);
  if (!channel || channel.guildId !== ctx.guildId || !kind) {
    return 'Choose a forum or a text channel in this server.';
  }
  await ctx.store.setChannel(ctx.guildId, {id, kind});
  return formatWatch(ctx);
}

async function scanInterval(ctx, args) {
  const fallback = ctx.defaultScanIntervalMs ?? SCAN_INTERVAL_DEFAULT_MS;
  const current = () => resolveScanInterval(ctx.store.scanIntervalMs(), fallback);
  if (!args.length) {
    const source = ctx.store.scanIntervalMs() == null ? ' (from SCAN_INTERVAL_MS)' : '';
    return `This bot checks prices every ${formatDuration(current())}${source}. That cadence is shared by every server. Managers set it with \`${ctx.prefix}scaninterval <duration>\` (for example \`6h\` or \`30m\`), or \`${ctx.prefix}scaninterval reset\`.`;
  }
  if (!ctx.isManager) return 'Managers change the price-check interval for this bot.';
  const text = args.join(' ').trim();
  if (/^reset$/i.test(text)) {
    await ctx.store.setScanIntervalMs(null);
    ctx.onScanIntervalChange?.();
    return `Price checks for this bot reset to every ${formatDuration(current())} (from SCAN_INTERVAL_MS).`;
  }
  const ms = parseDuration(text);
  if (ms == null) {
    return `Usage: \`${ctx.prefix}scaninterval <duration>\` — try \`6h\`, \`30m\`, \`1d\`, or \`reset\`. Minimum 1 minute, maximum 7 days. Applies to the whole bot.`;
  }
  await ctx.store.setScanIntervalMs(ms);
  ctx.onScanIntervalChange?.();
  return `This bot now checks prices every ${formatDuration(ms)}. That cadence is shared by every server.`;
}

function formatWatch(ctx) {
  const channels = ctx.store.channels(ctx.guildId);
  if (!channels.length) return `No channels are watched. Managers use \`${ctx.prefix}watch add #channel\`.`;
  return ['**Watched channels**', ...channels.map((channel) => `- <#${channel.id}> (${channel.kind})`)].join('\n');
}

function channelId(text) {
  return String(text || '').match(/(\d{16,22})/)?.[1] || null;
}

async function quoteFor(ctx, text, allowFuzzy) {
  const link = ctx.findStoreLink?.(text) || null;
  return buildQuote({
    link,
    title: link?.titleGuess || text,
    allowFuzzy,
    itad: ctx.itad,
    aks: ctx.aks,
    hidden: ctx.store.hiddenShops(ctx.guildId),
    currency: ctx.currency,
  });
}

function cheapestLine(quote) {
  if (quote.ambiguous) return null;
  const lines = Object.values(quote.lines || {}).filter((line) => line?.amount != null);
  lines.sort((a, b) => Number(a.amount) - Number(b.amount));
  return lines[0] || null;
}
