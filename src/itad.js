/** IsThereAnyDeal client. Pass fetchImpl in tests. */

import {bestTitleMatch} from './parse.js';

const BASE = 'https://api.isthereanydeal.com';

export function createItad({key, country = 'US', fetchImpl = fetch, base = BASE} = {}) {
  if (!key) return null;

  async function request(path, {method = 'GET', query = {}, body} = {}) {
    const url = new URL(path, base);
    url.searchParams.set('country', country);
    for (const [name, value] of Object.entries(query)) {
      if (value != null && value !== '') url.searchParams.set(name, String(value));
    }
    const response = await fetchImpl(url, {
      method,
      headers: {
        'ITAD-API-Key': key,
        accept: 'application/json',
        ...(body ? {'content-type': 'application/json'} : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      const error = new Error(`IsThereAnyDeal ${response.status} ${path}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  return {
    async resolve({appId, shopId, productId, title} = {}) {
      if (appId) {
        const body = await request('/games/lookup/v1', {query: {appid: appId}});
        if (body?.found && body.game?.id) return gameHit(body.game);
        return {id: null, title: null, ambiguous: false, matches: []};
      }
      if (shopId && productId) {
        const map = await request(`/lookup/id/shop/${shopId}/v1`, {method: 'POST', body: [productId]});
        const id = map?.[productId];
        if (typeof id === 'string') {
          const info = await request('/games/info/v2', {query: {id}}).catch(() => null);
          return {id, title: info?.title || title || null, ambiguous: false, matches: []};
        }
      }
      if (!title) return {id: null, title: null, ambiguous: false, matches: []};
      const rows = asList(await request('/games/search/v1', {query: {title, results: 5}}));
      return pickSearch(rows, title);
    },

    async pricesFor(ids) {
      const unique = [...new Set(ids.filter(Boolean))];
      if (!unique.length) return new Map();
      const body = await request('/games/prices/v3', {method: 'POST', body: unique});
      const book = new Map();
      for (const row of asList(body)) {
        book.set(row.id, (row.deals || []).map(dealToOffer));
      }
      return book;
    },

    async history(id) {
      const body = await request('/games/history/v2', {query: {id}});
      return asList(body).map((row) => ({
        timestamp: row.timestamp,
        merchant: row.shop?.name || 'Unknown',
        amount: row.deal?.price?.amount ?? row.price?.amount ?? null,
        currency: row.deal?.price?.currency || row.price?.currency || null,
        url: row.deal?.url || row.url || null,
      })).filter((row) => row.amount != null);
    },

    async freeDeals() {
      const [deals, giveaways] = await Promise.all([
        request('/deals/v2', {query: {limit: 40, sort: 'price'}}).catch(() => []),
        request('/giveaways/v1', {query: {limit: 20, expired: false}}).catch(() => []),
      ]);
      const rows = [];
      for (const row of asList(deals)) {
        const price = row.deal?.price || row.price || {};
        const amount = price.amount;
        if (Number(amount) !== 0) continue;
        rows.push({
          title: row.title || row.game?.title,
          merchant: row.deal?.shop?.name || row.shop?.name || 'IsThereAnyDeal',
          amount: 0,
          currency: price.currency || null,
          url: row.deal?.url || row.url || null,
          source: 'itad',
        });
      }
      for (const row of asList(giveaways)) {
        rows.push({
          title: row.title || row.game?.title,
          merchant: row.shop?.name || 'Giveaway',
          amount: 0,
          currency: null,
          url: row.url || row.urls?.[0] || null,
          source: 'itad',
        });
      }
      return rows.filter((row) => row.title);
    },
  };
}

function gameHit(game) {
  return {id: game.id, title: game.title, ambiguous: false, matches: []};
}

export function pickSearch(rows, title) {
  const games = rows.filter((row) => !row.type || row.type === 'game');
  const pool = games.length ? games : rows;
  const equal = pool.filter((row) => row.title?.toLowerCase() === String(title || '').toLowerCase());
  if (equal.length === 1) return gameHit(equal[0]);
  const matched = bestTitleMatch(pool, title);
  if (matched.length === 1) return gameHit(matched[0]);
  if (!pool.length) return {id: null, title: null, ambiguous: false, matches: []};
  const choices = matched.length > 1 ? matched : pool;
  return {
    id: null,
    title: null,
    ambiguous: true,
    matches: choices.slice(0, 5).map((row) => ({id: row.id, title: row.title})),
  };
}

function dealToOffer(deal) {
  return {
    source: 'itad',
    merchant: deal.shop?.name || 'Unknown',
    shopId: deal.shop?.id ?? null,
    amount: deal.price?.amount ?? null,
    currency: deal.price?.currency || null,
    url: deal.url || null,
    edition: null,
    region: null,
    keyshop: false,
    stock: true,
  };
}

function asList(body) {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.list)) return body.list;
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.items)) return body.items;
  return [];
}
