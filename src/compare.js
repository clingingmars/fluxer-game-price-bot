/** Same-currency comparison and the rule for a later price reply. */

export const WISHLIST_MAX = 10;

const OFFICIAL_MERCHANT = /steam|epic|gog|ubisoft|ea\b|origin|microsoft|playstation|xbox|nintendo|battle\.?net|blizzard/i;

export function expectedCurrency(country) {
  const code = String(country || 'US').trim().toUpperCase();
  if (code === 'US') return 'usd';
  if (code === 'GB') return 'gbp';
  return 'eur';
}

export function currenciesAlign(country, currency) {
  return expectedCurrency(country) === String(currency || '').trim().toLowerCase();
}

/** Known AllKeyShop Steam region codes from product pages. */
const STEAM_REGION = {
  ok: new Set(['2', 'steamna', 'steamglobal']), // Steam Global, Steam NA
  gift: new Set(['25', '2571', 'steamgift', 'steamgiftglobal', 'steamgiftna']),
  account: new Set(['412', 'steamaccount']),
};

export function isSharedAccount(offer) {
  if (!offer || offer.account === true) return true;
  const region = normalizeRegionKey(offer.region);
  if (STEAM_REGION.account.has(region)) return true;
  const blob = `${offer.edition || ''} ${offer.merchant || ''} ${offer.region || ''}`;
  return /\b(shared\s+)?accounts?\b/i.test(blob) || /steam\s*account/i.test(blob);
}

/** Steam Gift listings are transferable gifts, not keys — skip them for AllKeyShop picks. */
export function isSteamGift(offer) {
  if (!offer) return false;
  const region = normalizeRegionKey(offer.region);
  if (STEAM_REGION.gift.has(region)) return true;
  const blob = `${offer.edition || ''} ${offer.merchant || ''} ${offer.region || ''}`;
  return /\bsteam\s*gifts?\b/i.test(blob);
}

/** PC Steam keys we keep: Steam NA or Steam Global only. */
export function isSteamNaOrGlobal(offer) {
  if (!offer) return false;
  const region = normalizeRegionKey(offer.region);
  if (STEAM_REGION.ok.has(region)) return true;
  const label = String(offer.region || '').trim();
  return /^steam\s*na$/i.test(label) || /^steam\s*global$/i.test(label);
}

export function isSteamKeyOffer(offer) {
  if (!offer) return false;
  if (String(offer.activationPlatform || '').toLowerCase() === 'steam') return true;
  const region = normalizeRegionKey(offer.region);
  if (STEAM_REGION.ok.has(region) || STEAM_REGION.gift.has(region) || STEAM_REGION.account.has(region)) return true;
  return /\bsteam\b/i.test(String(offer.region || ''));
}

function normalizeRegionKey(region) {
  return String(region || '').trim().toLowerCase().replace(/\s+/g, '');
}

export function isStandardEdition(edition) {
  if (edition == null || edition === '') return true;
  const text = String(edition).trim();
  // AllKeyShop often uses numeric edition ids ("1", "5"); those are base SKUs, not deluxe packs.
  if (/^\d+$/.test(text)) return true;
  // Only skip clearly expanded editions when a plainer one exists in the same pool.
  if (/deluxe|ultimate|gold|premium|complete|collector|goty|definitive|super\s*edition|game of the year/i.test(text)) {
    return false;
  }
  return true;
}

export function isKeyShop(offer) {
  if (!offer) return false;
  if (offer.source !== 'allkeyshop') return false;
  return !OFFICIAL_MERCHANT.test(offer.merchant || '');
}

function hiddenNames(hidden) {
  return new Set((hidden || []).map((name) => String(name).trim().toLowerCase()).filter(Boolean));
}

export function shopHidden(offer, hidden) {
  const names = hiddenNames(hidden);
  if (!names.size || !offer) return false;
  if (names.has(String(offer.merchant || '').trim().toLowerCase())) return true;
  if (names.has('allkeyshop') && offer.source === 'allkeyshop') return true;
  return false;
}

export function pickLowest(offers, {hidden = [], currency} = {}) {
  const wanted = currency ? String(currency).toLowerCase() : null;
  const usable = (offers || []).filter((offer) => {
    if (offer?.amount == null || Number.isNaN(Number(offer.amount))) return false;
    if (offer.stock === false || /out\s*of\s*stock|outofstock|unavailable/i.test(String(offer.stock || ''))) return false;
    if (isSharedAccount(offer)) return false;
    if (offer.source === 'allkeyshop' && isSteamGift(offer)) return false;
    if (offer.source === 'allkeyshop' && isSteamKeyOffer(offer) && !isSteamNaOrGlobal(offer)) return false;
    if (shopHidden(offer, hidden)) return false;
    if (wanted && offer.currency && String(offer.currency).toLowerCase() !== wanted) return false;
    return true;
  });
  const standard = usable.filter((offer) => isStandardEdition(offer.edition));
  const pool = standard.length ? standard : usable;
  pool.sort((a, b) => Number(a.amount) - Number(b.amount));
  return pool[0] || null;
}

export function cheapestOf(offers) {
  return pickLowest(offers.filter(Boolean), {});
}

function shopKey(offer) {
  if (!offer?.merchant) return '';
  return `${offer.source || ''}:${String(offer.merchant).trim().toLowerCase()}`;
}

/** True when the cheapest offer comes from a different store or price source. */
export function cheapestShopChanged(prev, cheapest) {
  const before = shopKey(prev);
  const after = shopKey(cheapest);
  return Boolean(before && after && before !== after);
}

/**
 * Announce when every source that produced the last price refreshed and the
 * lowest price is strictly lower, or the cheapest offer moved to a different
 * store or source (even if the amount is the same or higher).
 * A skipped source was not configured, so it is not required.
 */
export function shouldAnnounce(prev, next) {
  if (prev?.amount == null || !next?.cheapest || next.cheapest.amount == null) return false;
  for (const source of prev.sources || []) {
    if (next.statuses?.[source] !== 'ok') return false;
  }
  if (Number(next.cheapest.amount) < Number(prev.amount)) return true;
  return cheapestShopChanged(prev, next.cheapest);
}

export function lineSources(itadStatus, aksStatus, itadOffer, aksOffer, previous = []) {
  const sources = [];
  if (itadStatus === 'ok' && (itadOffer || previous.includes('itad'))) sources.push('itad');
  if (aksStatus === 'ok' && (aksOffer || previous.includes('allkeyshop'))) sources.push('allkeyshop');
  return sources;
}
