/** Plain-text replies. */

import {isKeyShop} from './compare.js';
import {CONSOLE_STORES, PC_STORES, PLATFORMS} from './parse.js';

const PLATFORM_LABEL = {
  pc: 'PC',
  playstation: 'PlayStation',
  xbox: 'Xbox',
  nintendo: 'Nintendo',
};

export function money(amount, currency) {
  if (amount == null || Number.isNaN(Number(amount))) return 'unknown';
  return `${Number(amount).toFixed(2)} ${String(currency || 'usd').toUpperCase()}`;
}

export function formatQuote(quote) {
  if (quote.ambiguous) {
    const names = (quote.matches || []).map((match) => `- ${match.title}`).join('\n');
    return `More than one game matches. Post the store link for the one you mean:\n${names}`;
  }
  const blocks = [`**${quote.title || 'Game'}**`];
  for (const platform of PLATFORMS) {
    const line = quote.lines?.[platform];
    if (!line) continue;
    blocks.push(formatPlatform(platform, line));
  }
  if (blocks.length === 1) return `No current price for ${quote.title || 'that game'}.`;
  if (!quote.aksEnabled) {
    blocks.push('Console and key-shop prices need AllKeyShop (catalog or AKS_API_TOKEN).');
  }
  return blocks.join('\n\n');
}

/**
 * A price update always lists every tracked platform, so replacing the old
 * post does not drop the platform prices that did not change this scan.
 */
export function formatDrops(title, drops, lines = {}) {
  const changed = new Map((drops || []).map((drop) => [drop.platform, drop]));
  const platforms = PLATFORMS.filter((platform) => changed.has(platform) || lines[platform]);
  for (const drop of drops || []) {
    if (!platforms.includes(drop.platform)) platforms.push(drop.platform);
  }
  const blocks = [`**${title}**`];
  for (const platform of platforms) {
    const drop = changed.get(platform);
    if (drop) blocks.push(formatDrop(drop));
    else if (lines[platform]) blocks.push(formatPlatform(platform, lines[platform]));
  }
  return blocks.join('\n\n');
}

function formatDrop(drop) {
  const shop = shopName(drop.cheapest);
  const link = drop.cheapest.url ? `\n${drop.cheapest.url}` : '';
  const label = PLATFORM_LABEL[drop.platform] || drop.platform;
  if (drop.added) {
    return `${label} is now available at ${money(drop.cheapest.amount, drop.cheapest.currency)} at ${shop}.${link}`;
  }
  const was = drop.previousMerchant
    ? `${money(drop.previous, drop.previousCurrency || drop.cheapest.currency)} at ${drop.previousMerchant}`
    : money(drop.previous, drop.previousCurrency || drop.cheapest.currency);
  const lower = Number(drop.cheapest.amount) < Number(drop.previous);
  const headline = lower
    ? `${label} is now ${money(drop.cheapest.amount, drop.cheapest.currency)} at ${shop}.`
    : `${label} cheapest moved to ${shop} at ${money(drop.cheapest.amount, drop.cheapest.currency)}.`;
  return [headline, `Was ${was}.${link}`].join('\n');
}

export function formatHistory(title, {log = [], lows = []} = {}) {
  const lines = [`**${title}**`];
  if (log.length) {
    const amounts = log.map((row) => Number(row.amount));
    const low = Math.min(...amounts);
    const lowRow = log.find((row) => Number(row.amount) === low);
    lines.push(`IsThereAnyDeal low in this window: ${money(low, lowRow?.currency)} at ${lowRow?.merchant}.`);
    for (const row of log.slice(-6)) {
      const when = row.timestamp ? String(row.timestamp).slice(0, 10) : 'unknown date';
      lines.push(`- ${when} ${row.merchant} ${money(row.amount, row.currency)}`);
    }
  }
  for (const low of lows) {
    if (!low?.offer) continue;
    lines.push(`${PLATFORM_LABEL[low.platform] || low.platform} AllKeyShop historical low: ${money(low.offer.amount, low.offer.currency)} at ${shopName(low.offer)}.`);
  }
  if (lines.length === 1) lines.push('No price history was returned.');
  return lines.join('\n');
}

export function formatFree(rows) {
  if (!rows.length) return 'No free games were returned.';
  return ['**Free right now**', ...rows.slice(0, 15).map((row) => {
    const link = row.url ? ` — ${row.url}` : '';
    return `- ${row.title} — ${row.merchant}${link}`;
  })].join('\n');
}

export function formatAskLink(match) {
  const found = match ? `Closest match: ${match}. ` : '';
  return `${found}Post the link from the store that sells the game: Steam, Epic, Ubisoft, EA, Battle.net, GOG, Microsoft, PlayStation, Xbox, or Nintendo.`;
}

export function formatPlatforms(hidden) {
  const hiddenText = hidden.length ? hidden.join(', ') : 'none';
  return [
    '**PC stores**',
    PC_STORES.map((store) => `- ${store.label}`).join('\n'),
    '**Console stores**',
    CONSOLE_STORES.map((store) => `- ${store.label}`).join('\n'),
    `Hidden for this server: ${hiddenText}`,
  ].join('\n');
}

export function helpText(prefix) {
  return [
    '**Game Price Bot**',
    `\`${prefix}pricehelp\` — this list`,
    `\`${prefix}price <title or store url>\` — PC prices, plus PlayStation, Xbox, and Nintendo when AllKeyShop is configured`,
    `\`${prefix}freegames\` — current free games`,
    `\`${prefix}pricehistory <title or store url>\` — recent changes and the historical low`,
    `\`${prefix}platforms\` — stores this bot compares`,
    `\`${prefix}stores\` / \`${prefix}stores off <shop>\` / \`${prefix}stores on <shop>\` / \`${prefix}stores all\` — server shop filter`,
    `\`${prefix}watch\` / \`${prefix}watch add #channel\` / \`${prefix}watch remove #channel\` — forums and text channels`,
    `\`${prefix}wishlist\` / \`${prefix}wishlist add <game>\` / \`${prefix}wishlist remove <game>\` — up to 10 games`,
    'A watched forum prices new posts, and a store link in a later reply is tracked too. Every store link in a message is tracked, so one thread can follow several games. A watched text channel replies to store links. Later drops are checked once a day; the previous price reply is deleted when a lower price is posted.',
    'ITAD_API_KEY is required. AllKeyShop catalog is used without a token; set AKS_API_TOKEN for the affiliate API.',
  ].join('\n');
}

function formatPlatform(platform, line) {
  const label = PLATFORM_LABEL[platform] || platform;
  if (line.itadOffer && line.aksOffer) {
    const cheapest = {
      amount: line.amount,
      currency: line.currency,
      merchant: line.merchant,
      url: line.url,
      source: line.source,
      keyshop: line.keyshop,
      region: line.region,
    };
    return [
      `**${label}**`,
      `IsThereAnyDeal: ${offerText(line.itadOffer)}`,
      `AllKeyShop: ${offerText(line.aksOffer)}`,
      `Cheapest: ${money(cheapest.amount, cheapest.currency)} at ${shopName(cheapest)}`,
    ].join('\n');
  }
  const offer = line.aksOffer || line.itadOffer || line;
  return `**${label}**\n${offerText(offer)}`;
}

function offerText(offer) {
  const link = offer.url ? `\n${offer.url}` : '';
  return `${money(offer.amount, offer.currency)} at ${shopName(offer)}${link}`;
}

function shopName(offer) {
  const name = offer.merchant || 'Unknown';
  if (!isKeyShop(offer) && !offer.keyshop) return name;
  const region = offer.region ? `, ${offer.region}` : '';
  return `${name} (key reseller${region})`;
}
