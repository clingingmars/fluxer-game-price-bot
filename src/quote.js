/** Build a PC-plus-console price quote from the configured sources. */

import {cheapestOf, lineSources, pickLowest, shouldAnnounce} from './compare.js';
import {PLATFORMS} from './parse.js';

export async function buildQuote({
  link = null,
  title = null,
  allowFuzzy = false,
  itad = null,
  aks = null,
  hidden = [],
  currency,
}) {
  const guess = link?.titleGuess || title || '';
  let itadGame = null;
  let itadLookup = itad ? 'failed' : 'skipped';
  if (itad) {
    try {
      itadGame = await itad.resolve({
        appId: link?.appId,
        shopId: link?.shopId,
        productId: link?.productId,
        title: guess,
      });
      itadLookup = 'ok';
    } catch {
      itadLookup = 'failed';
    }
  }

  if (!link && itadGame?.ambiguous) {
    return {
      ambiguous: true,
      matches: itadGame.matches,
      title: guess,
      lines: {},
      itadEnabled: true,
      aksEnabled: Boolean(aks),
    };
  }

  const resolvedTitle = itadGame?.title || guess;
  const lines = {};
  let aksMatches = null;
  const platforms = aks ? PLATFORMS : ['pc'];

  for (const platform of platforms) {
    const line = await platformLine({
      platform,
      title: resolvedTitle,
      itad,
      itadGame: itadLookup === 'ok' ? itadGame : null,
      itadLookup,
      aks,
      hidden,
      currency,
      pickFirst: allowFuzzy || Boolean(link),
    });
    if (line?.ambiguous) aksMatches = line.matches;
    else if (line) lines[platform] = line;
  }

  if (!link && aksMatches && !Object.keys(lines).length) {
    return {
      ambiguous: true,
      matches: aksMatches,
      title: resolvedTitle,
      lines: {},
      itadEnabled: Boolean(itad),
      aksEnabled: Boolean(aks),
    };
  }

  return {
    ambiguous: false,
    matches: [],
    title: lines.pc?.matchedTitle || resolvedTitle || guess,
    itadId: itadGame?.id || null,
    itadEnabled: Boolean(itad),
    aksEnabled: Boolean(aks),
    lines,
  };
}

export function storedLine(line) {
  return {
    itadId: line.itadId,
    aksProductId: line.aksProductId,
    amount: line.amount,
    currency: line.currency,
    merchant: line.merchant,
    url: line.url,
    source: line.source,
    sources: line.sources,
    keyshop: line.keyshop,
    region: line.region,
  };
}

export function announceDrop(prev, {itadStatus, aksStatus, itadOffer, aksOffer}) {
  const cheapest = cheapestOf([
    itadStatus === 'ok' ? itadOffer : null,
    aksStatus === 'ok' ? aksOffer : null,
  ]);
  return {
    announce: shouldAnnounce(prev, {
      statuses: {itad: itadStatus, allkeyshop: aksStatus},
      cheapest,
    }),
    cheapest,
  };
}

async function platformLine({platform, title, itad, itadGame, itadLookup, aks, hidden, currency, pickFirst}) {
  let aksStatus = aks ? 'failed' : 'skipped';
  let aksOffer = null;
  let aksProductId = null;
  let matchedTitle = title;
  let historicalLow = null;
  if (aks && title) {
    try {
      const found = await aks.lowest({title, platform, hidden, currency, pickFirst});
      aksStatus = 'ok';
      if (found.ambiguous) return {ambiguous: true, matches: found.matches};
      aksOffer = found.offer;
      aksProductId = found.productId;
      matchedTitle = found.title || title;
      historicalLow = found.historicalLow;
    } catch {
      aksStatus = 'failed';
    }
  }

  let itadStatus = platform === 'pc' ? itadLookup : 'skipped';
  let itadOffer = null;
  if (platform === 'pc' && itad && itadGame?.id && itadLookup === 'ok') {
    try {
      const book = await itad.pricesFor([itadGame.id]);
      itadOffer = pickLowest(book.get(itadGame.id) || [], {hidden, currency});
      itadStatus = 'ok';
    } catch {
      itadStatus = 'failed';
    }
  }

  const cheapest = cheapestOf([itadOffer, aksOffer]);
  if (!cheapest) return null;
  return {
    matchedTitle,
    itadId: platform === 'pc' ? itadGame?.id || null : null,
    aksProductId,
    amount: cheapest.amount,
    currency: cheapest.currency,
    merchant: cheapest.merchant,
    url: cheapest.url,
    source: cheapest.source,
    sources: lineSources(itadStatus, aksStatus, itadOffer, aksOffer),
    keyshop: cheapest.source === 'allkeyshop' && cheapest.keyshop !== false,
    region: cheapest.region || null,
    historicalLow,
    itadOffer,
    aksOffer,
  };
}
