/** AllKeyShop client: affiliate Search API when a token is set, else public CatalogV2. */

import {isKeyShop, pickLowest} from './compare.js';
import {bestTitleMatch} from './parse.js';

const DEFAULT_AFFILIATE_BASE = 'https://api.allkeyshop.com/affiliate/v1';
const DEFAULT_CATALOG_URL = 'https://www.allkeyshop.com/api/v2-1-250304/vakrs_catalogv2.php';

/** Catalog region codes → display labels for Steam key filters. */
const REGION_LABEL = {
  2: 'Steam Global',
  steamna: 'Steam NA',
  25: 'Steam Gift Global',
  2571: 'Steam Gift NA',
  8: 'Steam US',
  412: 'Steam Account',
};

const PLATFORM_QUERY = {
  pc: 'pc',
  playstation: 'playstation',
  xbox: 'xbox',
  nintendo: 'nintendo',
};

/** CatalogV2 operating_systems values for each bot platform. */
const CATALOG_OS = {
  pc: ['pc'],
  playstation: ['playstation-5', 'playstation-4'],
  xbox: ['xbox-series-x', 'xbox-one'],
  nintendo: ['switch'],
};

const CATALOG_FIELDS = [
  'id',
  'name',
  'link',
  'type',
  'operating_system.name',
  'offers.price',
  'offers.merchant.name',
  'offers.stock_status',
  'offers.edition.name',
  'offers.region.name',
  'historical_low_offers.price',
  'historical_low_offers.merchant.name',
].join(',');

/**
 * @param {{
 *   token?: string|null,
 *   currency?: string,
 *   country?: string,
 *   fetchImpl?: typeof fetch,
 *   base?: string,
 *   catalogUrl?: string,
 *   enableCatalog?: boolean,
 *   minIntervalMs?: number,
 * }} [options]
 */
export function createAllKeyShop({
  token,
  currency = 'usd',
  country = 'US',
  fetchImpl = fetch,
  base = DEFAULT_AFFILIATE_BASE,
  catalogUrl = DEFAULT_CATALOG_URL,
  enableCatalog = true,
  minIntervalMs = 1100,
} = {}) {
  if (token) {
    return createAffiliateClient({token, currency, country, fetchImpl, base, minIntervalMs});
  }
  if (enableCatalog) {
    return createCatalogClient({currency, fetchImpl, catalogUrl, minIntervalMs});
  }
  return null;
}

function createAffiliateClient({token, currency, country, fetchImpl, base, minIntervalMs}) {
  const schedule = makeScheduler(minIntervalMs);

  async function request(path, query) {
    const url = new URL(path, base.endsWith('/') ? base : `${base}/`);
    url.searchParams.set('token', token);
    url.searchParams.set('currency', String(currency).toLowerCase());
    url.searchParams.set('country', String(country).toUpperCase());
    url.searchParams.set('locale', 'en');
    url.searchParams.set('price_mode', 'best');
    url.searchParams.set('offers', '10');
    url.searchParams.set('accounts', '0');
    for (const [name, value] of Object.entries(query)) {
      if (value != null && value !== '') url.searchParams.set(name, String(value));
    }
    const response = await fetchImpl(url, {
      headers: {
        authorization: `Bearer ${token}`,
        'x-api-token': token,
        accept: 'application/json',
      },
    });
    if (!response.ok) {
      const error = new Error(`AllKeyShop ${response.status} ${path}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  async function search(options) {
    return schedule(async () => {
      const result = await searchOnce(options);
      if (result.idTitleMismatch && options.productId && options.title) {
        return searchOnce({...options, productId: undefined});
      }
      return result;
    });
  }

  async function searchOnce(options) {
    const platform = PLATFORM_QUERY[options.platform] || options.platform || 'pc';
    const query = {
      platform,
      operating_system: platform,
      q: options.productId ? undefined : options.title,
      product_id: options.productId,
    };
    const body = await request(options.productId ? `products/${encodeURIComponent(options.productId)}` : 'search', query);
    const parsed = parseAksPayload(body, currency);
    const picked = pickAksProduct(parsed.products, options.title, {
      byId: Boolean(options.productId),
      pickFirst: Boolean(options.pickFirst),
    });
    if (picked.idTitleMismatch) {
      return {ambiguous: false, matches: [], offer: null, productId: null, historicalLow: null, idTitleMismatch: true};
    }
    if (picked.ambiguous) return {ambiguous: true, matches: picked.matches, offer: null, productId: null, historicalLow: null};
    const product = picked.product;
    const offer = pickLowest(product?.offers || [], {hidden: options.hidden, currency});
    return {
      ambiguous: false,
      matches: [],
      offer,
      productId: product?.id || null,
      title: product?.title || options.title || null,
      historicalLow: product?.historicalLow || null,
      mode: 'affiliate',
    };
  }

  return {
    mode: 'affiliate',
    search,
    async lowest(options) {
      return search(options);
    },
    async freeDeals() {
      return schedule(async () => {
        const body = await request('search', {platform: 'pc', operating_system: 'pc', free: 1, max_price: 0, limit: 15});
        return parseAksPayload(body, currency).products.flatMap((product) => {
          const offer = pickLowest(product.offers, {currency});
          if (!offer || Number(offer.amount) !== 0) return [];
          return [{...offer, title: product.title}];
        });
      });
    },
  };
}

function createCatalogClient({currency, fetchImpl, catalogUrl, minIntervalMs}) {
  const schedule = makeScheduler(minIntervalMs);
  const aksCurrency = String(currency || 'usd').toUpperCase();

  async function catalog(query) {
    const url = new URL(catalogUrl);
    url.searchParams.set('action', 'CatalogV2');
    url.searchParams.set('locale', 'en');
    url.searchParams.set('currency', aksCurrency);
    url.searchParams.set('price_mode', 'price_card');
    url.searchParams.set('type', 'game');
    url.searchParams.set('sort_field', 'popularity');
    url.searchParams.set('sort_order', 'desc');
    url.searchParams.set('pagenum', '1');
    url.searchParams.set('per_page', '10');
    url.searchParams.set('fields', CATALOG_FIELDS);
    for (const [name, value] of Object.entries(query)) {
      if (value != null && value !== '') url.searchParams.set(name, String(value));
    }
    const response = await fetchImpl(url, {
      headers: {
        accept: 'application/json',
        referer: 'https://www.allkeyshop.com/',
        'user-agent': 'GamePriceBot/1.0 (+https://github.com/)',
      },
    });
    if (!response.ok) {
      const error = new Error(`AllKeyShop catalog ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  async function fetchProductOffers(product) {
    const link = product?.link;
    if (!link) return product?.offers || [];
    const response = await fetchImpl(link, {
      headers: {
        accept: 'text/html',
        referer: 'https://www.allkeyshop.com/',
        'user-agent': 'GamePriceBot/1.0 (+https://github.com/)',
      },
    });
    if (!response.ok) return product?.offers || [];
    const html = await response.text();
    const pageOffers = parseProductPageOffers(html, currency, link);
    return pageOffers.length ? pageOffers : (product?.offers || []);
  }

  async function search(options) {
    return schedule(async () => {
      const result = await searchOnce(options);
      if (result.idTitleMismatch && options.productId && options.title) {
        return searchOnce({...options, productId: undefined});
      }
      return result;
    });
  }

  async function searchOnce(options) {
    const platform = options.platform || 'pc';
    const osList = CATALOG_OS[platform] || CATALOG_OS.pc;
    const query = options.productId
      ? {id: options.productId, operating_systems: osList.join(',')}
      : {
          search_name: options.title,
          operating_systems: osList.join(','),
        };
    const body = await catalog(query);
    const parsed = parseAksPayload(body, currency);
    const picked = pickAksProduct(parsed.products, options.title, {
      byId: Boolean(options.productId),
      pickFirst: Boolean(options.pickFirst),
    });
    if (picked.idTitleMismatch) {
      return {
        ambiguous: false,
        matches: [],
        offer: null,
        productId: null,
        historicalLow: null,
        mode: 'catalog',
        idTitleMismatch: true,
      };
    }
    if (picked.ambiguous) {
      return {ambiguous: true, matches: picked.matches, offer: null, productId: null, historicalLow: null, mode: 'catalog'};
    }
    const product = picked.product;
    // CatalogV2 returns one "best" card (often a Steam Gift). Product pages list all keys.
    const offers = platform === 'pc'
      ? await fetchProductOffers(product)
      : (product?.offers || []);
    const offer = pickLowest(offers, {hidden: options.hidden, currency});
    if (offer && !offer.url && product?.link) offer.url = product.link;
    return {
      ambiguous: false,
      matches: [],
      offer,
      productId: product?.id || null,
      title: product?.title || options.title || null,
      historicalLow: product?.historicalLow || null,
      mode: 'catalog',
    };
  }

  return {
    mode: 'catalog',
    search,
    async lowest(options) {
      return search(options);
    },
    async freeDeals() {
      // CatalogV2 does not expose a reliable free-only filter; ITAD covers freegames.
      return [];
    },
  };
}

export function parseAksPayload(body, fallbackCurrency = 'usd') {
  const rows = productRows(body);
  return {
    products: rows.map((row) => normalizeProduct(row, fallbackCurrency)).filter((row) => row.title || row.id),
  };
}

/** Parse the offer objects embedded in an AllKeyShop product HTML page. */
export function parseProductPageOffers(html, fallbackCurrency = 'usd', productUrl = null) {
  const regions = parseRegionLabels(html);
  const raw = String(html || '').match(/\{"id":\d+,"originalPrice":.*?"activationPlatform":"[^"]*"\}/g) || [];
  const offers = [];
  for (const chunk of raw) {
    let row;
    try {
      row = JSON.parse(chunk);
    } catch {
      continue;
    }
    if (row.dispo === 0 || row.dispo === false) continue;
    const regionKey = row.region != null ? String(row.region) : '';
    const regionLabel = regions[regionKey]
      || REGION_LABEL[regionKey]
      || REGION_LABEL[regionKey.toLowerCase()]
      || regionKey
      || null;
    const amount = row.priceCard ?? row.price ?? null;
    if (amount == null || Number.isNaN(Number(amount))) continue;
    const built = {
      source: 'allkeyshop',
      merchant: String(row.merchantName || row.merchant || 'Unknown'),
      amount: Number(amount),
      currency: fallbackCurrency,
      url: productUrl,
      edition: row.edition === '1' || row.edition === 1 ? 'Standard' : (row.edition != null ? String(row.edition) : null),
      region: regionLabel,
      account: row.account === true,
      activationPlatform: row.activationPlatform || null,
      stock: true,
      keyshop: false,
    };
    built.keyshop = isKeyShop(built);
    offers.push(built);
  }
  return offers;
}

function parseRegionLabels(html) {
  const labels = {...REGION_LABEL};
  const match = String(html || '').match(/"regions"\s*:\s*\{/);
  if (!match) return labels;
  const start = match.index + match[0].lastIndexOf('{');
  let depth = 0;
  for (let i = start; i < html.length; i += 1) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const obj = JSON.parse(html.slice(start, i + 1));
          for (const [key, value] of Object.entries(obj)) {
            const name = value?.filter_name || value?.name;
            if (name) labels[key] = titleCaseRegion(String(name));
          }
        } catch {
          // keep defaults
        }
        break;
      }
    }
  }
  for (const m of String(html || '').matchAll(/value="([^"]+)" data-display-name="([^"]+)"/g)) {
    labels[m[1]] = titleCaseRegion(m[2]);
  }
  return labels;
}

function titleCaseRegion(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .replace(/\bNa\b/g, 'NA')
    .replace(/\bUs\b/g, 'US');
}

export function pickAksProduct(products, title, {byId = false, pickFirst = false} = {}) {
  const list = products || [];
  if (!list.length) return {product: null, ambiguous: false, matches: []};
  if (byId) {
    const product = list[0];
    // A stored product id can drift (or was saved under the wrong game). Refuse it when
    // the catalog title no longer agrees with the watch title; the caller should search by name.
    if (title && product && bestTitleMatch([product], title).length === 0) {
      return {product: null, ambiguous: false, matches: [], idTitleMismatch: true};
    }
    return {product, ambiguous: false, matches: []};
  }
  const games = list.filter((row) => !row.type || row.type === 'game');
  const pool = games.length ? games : list;
  const matched = title ? bestTitleMatch(pool, title) : [];
  if (matched.length === 1) return {product: matched[0], ambiguous: false, matches: []};
  if (matched.length > 1) {
    if (pickFirst) return {product: matched[0], ambiguous: false, matches: []};
    return {
      product: null,
      ambiguous: true,
      matches: matched.slice(0, 5).map((row) => ({id: row.id, title: row.title})),
    };
  }
  if (!title && pool.length === 1) return {product: pool[0], ambiguous: false, matches: []};
  if (pickFirst || pool.length <= 1) return {product: null, ambiguous: false, matches: []};
  return {
    product: null,
    ambiguous: true,
    matches: pool.slice(0, 5).map((row) => ({id: row.id, title: row.title})),
  };
}

function productRows(body) {
  if (!body) return [];
  if (Array.isArray(body)) return body;
  for (const key of ['products', 'results', 'items', 'games', 'data']) {
    if (Array.isArray(body[key])) return body[key];
  }
  if (body.offers || body.id || body.name || body.title) return [body];
  return [];
}

function normalizeProduct(row, fallbackCurrency) {
  const productLink = row.link || row.url || null;
  const offers = asOffers(row.offers || row.offer || []).map((offer) => {
    const normalized = normalizeOffer(offer, fallbackCurrency);
    if (!normalized.url && productLink) normalized.url = productLink;
    return normalized;
  });
  return {
    id: row.id != null ? String(row.id) : null,
    title: row.title || row.name || null,
    type: row.type || null,
    link: productLink,
    offers,
    historicalLow: normalizeHistory(row, fallbackCurrency),
  };
}

function asOffers(value) {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function normalizeOffer(offer, fallbackCurrency) {
  const price = offer.price ?? offer.minDiscountPrice ?? offer.min_discount_price ?? offer.best_price ?? offer.amount;
  const amount = typeof price === 'number' ? price : price?.amount ?? price?.value ?? null;
  const merchant = offer.merchant?.name || offer.merchant || offer.shop?.name || offer.shop || offer.seller || 'Unknown';
  const stock = offer.stock ?? offer.stock_status ?? offer.in_stock ?? offer.inStock;
  const built = {
    source: 'allkeyshop',
    merchant: String(merchant),
    amount: amount == null ? null : Number(amount),
    currency: (typeof price === 'object' && price?.currency) || offer.currency || fallbackCurrency,
    url: offer.url || offer.link || offer.affiliate_url || offer.affiliateUrl || null,
    edition: offer.edition?.name || offer.edition || null,
    region: offer.region?.name || offer.region || null,
    account: offer.account === true || offer.is_account === true || offer.allow_account === true,
    stock,
    keyshop: false,
  };
  built.keyshop = isKeyShop(built);
  return built;
}

function normalizeHistory(row, fallbackCurrency) {
  const raw = row.historicalLows || row.historical_lows || row.historicalLow || row.historical_low
    || row.historical_low_offers || row.historicalLowOffers;
  if (!raw) return null;
  const candidates = [];
  if (Array.isArray(raw)) {
    for (const item of raw) candidates.push(item);
  } else {
    if (raw.official) candidates.push({...raw.official, keyshop: false});
    if (raw.keyshops) candidates.push({...raw.keyshops, keyshop: true});
    if (raw.price != null || raw.amount != null) candidates.push(raw);
  }
  let best = null;
  for (const item of candidates) {
    const amount = item.price ?? item.amount ?? item.minDiscountPrice;
    if (amount == null || Number.isNaN(Number(amount))) continue;
    const offer = {
      source: 'allkeyshop',
      merchant: item.merchant?.name || item.merchant || 'AllKeyShop',
      amount: Number(amount),
      currency: item.currency || fallbackCurrency,
      url: item.url || null,
      keyshop: item.keyshop !== false,
      edition: null,
      region: null,
      stock: true,
    };
    if (!best || offer.amount < best.amount) best = offer;
  }
  return best;
}

function makeScheduler(minIntervalMs) {
  let tail = Promise.resolve();
  let lastAt = 0;
  return function schedule(fn) {
    const run = tail.then(async () => {
      const wait = Math.max(0, lastAt + minIntervalMs - Date.now());
      if (wait) await delay(wait);
      lastAt = Date.now();
      return fn();
    });
    tail = run.then(() => {}, () => {});
    return run;
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
