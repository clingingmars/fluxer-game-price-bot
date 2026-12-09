/** Daily price check. A failed source does not count as a drop. */

import {lineSources, pickLowest} from './compare.js';
import {PLATFORMS} from './parse.js';
import {announceDrop} from './quote.js';
import {formatDrops, formatFree} from './format.js';

export async function scanOnce({store, itad, aks, currency, deliver, postFree}) {
  const watches = store.watches();
  let book = new Map();
  let itadFailed = false;
  if (itad) {
    const ids = watches.flatMap((watch) => Object.values(watch.lines).map((line) => line?.itadId).filter(Boolean));
    try {
      book = await itad.pricesFor(ids);
    } catch (error) {
      itadFailed = true;
      console.error('IsThereAnyDeal prices failed', error?.message || error);
    }
  }

  for (const watch of watches) {
    const hidden = store.hiddenShops(watch.guildId);
    const lines = {...watch.lines};
    const drops = [];
    for (const platform of PLATFORMS) {
      const prev = watch.lines[platform];
      if (!prev) {
        // A console version can go on sale after the watch started. Look it up
        // once per scan and add it to the post when a price now exists.
        if (!aks || platform === 'pc') continue;
        try {
          const found = await aks.lowest({
            title: watch.title,
            platform,
            hidden,
            currency,
            pickFirst: true,
          });
          if (!found?.offer) continue;
          lines[platform] = {
            itadId: null,
            aksProductId: found.productId || null,
            amount: found.offer.amount,
            currency: found.offer.currency,
            merchant: found.offer.merchant,
            url: found.offer.url,
            source: found.offer.source,
            keyshop: Boolean(found.offer.keyshop),
            region: found.offer.region || null,
            sources: lineSources('skipped', 'ok', null, found.offer),
          };
          drops.push({platform, cheapest: found.offer, added: true});
        } catch (error) {
          console.error('AllKeyShop console price failed', error?.message || error);
        }
        continue;
      }
      const itadStatus = !itad ? 'skipped' : itadFailed ? 'failed' : 'ok';
      const itadOffer = itadStatus === 'ok' && prev.itadId
        ? pickLowest(book.get(prev.itadId) || [], {hidden, currency})
        : null;
      let aksStatus = aks ? 'failed' : 'skipped';
      let aksOffer = null;
      let aksProductId = prev.aksProductId;
      if (aks) {
        try {
          const found = await aks.lowest({
            title: watch.title,
            productId: prev.aksProductId,
            platform,
            hidden,
            currency,
            pickFirst: true,
          });
          aksStatus = 'ok';
          aksOffer = found.offer;
          if (found.productId) aksProductId = found.productId;
        } catch (error) {
          aksStatus = 'failed';
          console.error('AllKeyShop price failed', error?.message || error);
        }
      }
      const decision = announceDrop(prev, {itadStatus, aksStatus, itadOffer, aksOffer});
      if (!decision.announce) {
        if (aksProductId && aksProductId !== prev.aksProductId && aksStatus === 'ok') {
          lines[platform] = {...prev, aksProductId};
        }
        continue;
      }
      drops.push({
        platform,
        cheapest: decision.cheapest,
        previous: prev.amount,
        previousMerchant: prev.merchant || null,
        previousCurrency: prev.currency || decision.cheapest.currency,
      });
      lines[platform] = {
        ...prev,
        aksProductId,
        amount: decision.cheapest.amount,
        currency: decision.cheapest.currency,
        merchant: decision.cheapest.merchant,
        url: decision.cheapest.url,
        source: decision.cheapest.source,
        keyshop: Boolean(decision.cheapest.keyshop),
        region: decision.cheapest.region || null,
        sources: lineSources(itadStatus, aksStatus, itadOffer, aksOffer, prev.sources),
      };
    }
    if (!drops.length) {
      if (JSON.stringify(lines) !== JSON.stringify(watch.lines)) await store.saveWatch({...watch, lines});
      continue;
    }
    const posted = await deliver(watch, formatDrops(watch.title, drops, lines));
    if (posted?.botMessageIds) {
      await store.saveWatch({
        ...watch,
        lines,
        botMessageId: posted.botMessageId,
        botMessageIds: posted.botMessageIds,
      });
    }
  }

  if (postFree) {
    const rows = [];
    if (itad) rows.push(...await itad.freeDeals().catch(() => []));
    if (aks?.freeDeals) rows.push(...await aks.freeDeals().catch(() => []));
    if (rows.length) await postFree(formatFree(rows));
  }

  await store.setLastScan(Date.now());
}
