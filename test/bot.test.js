import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {assertNotRoot} from '../src/account.js';
import {createAllKeyShop, parseAksPayload, pickAksProduct} from '../src/allkeyshop.js';
import {handleCommand} from '../src/commands.js';
import {pickLowest, shouldAnnounce, currenciesAlign, isSteamGift, isSharedAccount, isSteamNaOrGlobal, cheapestOf, isStandardEdition} from '../src/compare.js';
import {parseProductPageOffers} from '../src/allkeyshop.js';
import {findStoreLink, parseStoreUrl, resolveWatch} from '../src/parse.js';
import {priceMessageIds, replacePricePost} from '../src/deliver.js';
import {formatDuration, parseDuration, resolveScanInterval} from '../src/interval.js';
import {pickSearch} from '../src/itad.js';
import {buildQuote} from '../src/quote.js';
import {scanOnce} from '../src/scan.js';
import {assertDataWritable, createStore} from '../src/store.js';

const URLS = {
  steam: 'https://store.steampowered.com/app/1091500/Cyberpunk_2077/',
  epic: 'https://store.epicgames.com/en-US/p/fortnite',
  ubisoft: 'https://store.ubisoft.com/us/assassin-s-creed-mirage',
  ea: 'https://www.ea.com/games/apex-legends',
  battlenet: 'https://us.shop.battle.net/en-us/product/overwatch',
  gog: 'https://www.gog.com/en/game/the_witcher_3_wild_hunt',
  microsoft: 'https://apps.microsoft.com/detail/9nblggh4t8n4',
  playstation: 'https://store.playstation.com/en-us/product/UP0001-CUSA00001_00-GAME',
  xbox: 'https://www.xbox.com/en-US/games/store/hi-fi-rush/9N123',
  nintendo: 'https://www.nintendo.com/us/store/products/zelda-switch/',
};

test('official storefront URLs identify the host store', () => {
  assert.equal(parseStoreUrl(URLS.steam).id, 'steam');
  assert.equal(parseStoreUrl(URLS.steam).appId, 1091500);
  assert.equal(parseStoreUrl(URLS.epic).shopId, 16);
  assert.equal(parseStoreUrl(URLS.ubisoft).id, 'ubisoft');
  assert.equal(parseStoreUrl(URLS.ea).titleGuess, 'apex legends');
  assert.equal(parseStoreUrl(URLS.battlenet).shopId, 4);
  assert.equal(parseStoreUrl(URLS.gog).titleGuess, 'the witcher 3 wild hunt');
  assert.equal(parseStoreUrl(URLS.microsoft).side, 'pc');
  assert.equal(parseStoreUrl(URLS.playstation).platform, 'playstation');
  assert.equal(parseStoreUrl(URLS.xbox).side, 'console');
  assert.equal(parseStoreUrl(URLS.nintendo).platform, 'nintendo');
});

test('an Xbox slug with extra words stays on that game', () => {
  const url = 'https://www.xbox.com/en-US/games/store/minecraft-for-windows/9nblggh2jhxj';
  const link = parseStoreUrl(url);
  assert.equal(link.id, 'xbox');
  assert.equal(link.titleGuess, 'minecraft for windows');
  assert.equal(link.productId, '9nblggh2jhxj');
  assert.equal(link.shopId, 48);
  const products = [
    {id: '213060', title: 'Call of Duty Modern Warfare 4', type: 'game'},
    {id: '190422', title: '007 First Light', type: 'game'},
    {id: '216', title: 'Minecraft', type: 'game'},
    {id: '29199', title: 'Minecraft Dungeons', type: 'game'},
  ];
  const picked = pickAksProduct(products, link.titleGuess, {pickFirst: true});
  assert.equal(picked.product.title, 'Minecraft');
  assert.equal(picked.ambiguous, false);
  const unrelated = pickAksProduct(products.slice(0, 2), link.titleGuess, {pickFirst: true});
  assert.equal(unrelated.product, null);
  const itad = pickSearch([
    {id: 'cod', title: 'Call of Duty', type: 'game'},
    {id: 'mc', title: 'Minecraft', type: 'game'},
  ], link.titleGuess);
  assert.equal(itad.title, 'Minecraft');
  assert.equal(itad.ambiguous, false);
});

test('a stored AllKeyShop id is dropped when its title no longer matches the watch', () => {
  const mismatch = pickAksProduct(
    [{id: '103689', title: 'Payday 3 PS5', type: 'game'}],
    'Call of Duty Modern Warfare 4',
    {byId: true},
  );
  assert.equal(mismatch.product, null);
  assert.equal(mismatch.idTitleMismatch, true);
  const ok = pickAksProduct(
    [{id: '213061', title: 'Call of Duty Modern Warfare 4 Xbox', type: 'game'}],
    'Call of Duty Modern Warfare 4',
    {byId: true},
  );
  assert.equal(ok.product.id, '213061');
});

test('the bot refuses to run as root', () => {
  assert.throws(() => assertNotRoot(0), /Refusing to run as root/);
  assert.doesNotThrow(() => assertNotRoot(1000));
  assert.doesNotThrow(() => assertNotRoot(null));
});

test('the bot refuses a data directory it cannot write', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'price-data-'));
  const nested = path.join(dir, 'nested');
  try {
    await assertDataWritable(nested);
    const entries = await fs.readdir(nested);
    assert.equal(entries.length, 0);
    // Root bypasses directory mode bits, so the denial case only applies to other users.
    if (typeof process.getuid === 'function' && process.getuid() === 0) return;
    await fs.chmod(nested, 0o555);
    await assert.rejects(() => assertDataWritable(nested), /Cannot write/);
  } finally {
    await fs.chmod(nested, 0o755).catch(() => {});
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('help is pricehelp, and the shared help command is ignored', async () => {
  const text = await handleCommand({name: 'pricehelp', args: [], prefix: '!'});
  assert.match(text, /Game Price Bot/);
  assert.match(text, /!pricehelp/);
  assert.match(text, /!scaninterval/);
  assert.equal(await handleCommand({name: 'help', args: [], prefix: '!', itad: {}}), null);
});

test('scan interval durations parse and clamp', () => {
  assert.equal(parseDuration('6h'), 6 * 3_600_000);
  assert.equal(parseDuration('30m'), 30 * 60_000);
  assert.equal(parseDuration('1 day'), 86_400_000);
  assert.equal(parseDuration('12'), 12 * 3_600_000);
  assert.equal(parseDuration('0'), null);
  assert.equal(parseDuration('nope'), null);
  assert.equal(parseDuration('10s'), null);
  assert.equal(resolveScanInterval(null, 86_400_000), 86_400_000);
  assert.equal(resolveScanInterval(30_000, 86_400_000), 60_000);
  assert.equal(formatDuration(6 * 3_600_000), '6 hours');
});

test('managers can set and reset the scan interval', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gpb-scan-'));
  const store = createStore(path.join(dir, 'state.json'));
  await store.load();
  let armed = 0;
  const ctx = {
    name: 'scaninterval',
    args: [],
    prefix: '!',
    isManager: true,
    store,
    defaultScanIntervalMs: 86_400_000,
    onScanIntervalChange: () => {
      armed += 1;
    },
  };
  assert.match(await handleCommand(ctx), /every 1 day/);
  assert.match(await handleCommand(ctx), /shared by every server/);
  assert.match(await handleCommand({...ctx, args: ['6h']}), /every 6 hours/);
  assert.equal(store.scanIntervalMs(), 6 * 3_600_000);
  assert.equal(armed, 1);
  assert.match(await handleCommand({...ctx, args: [], isManager: false}), /every 6 hours/);
  assert.equal(
    await handleCommand({...ctx, args: ['30m'], isManager: false}),
    'Managers change the price-check interval for this bot.',
  );
  assert.match(await handleCommand({...ctx, args: ['reset']}), /reset to every 1 day/);
  assert.equal(store.scanIntervalMs(), null);
  assert.equal(armed, 2);
  await fs.rm(dir, {recursive: true, force: true});
});

test('a bare title or AllKeyShop link does not start a watch', () => {
  const watched = [{id: 'forum-1', kind: 'forum'}, {id: 'text-1', kind: 'text'}];
  const forum = resolveWatch({
    guildId: 'g',
    channelId: 'post-1',
    parentId: 'forum-1',
    messageId: 'post-1',
    content: 'Hades',
    threadName: 'Hades',
    watched,
  });
  assert.equal(forum, null);
  const shop = resolveWatch({
    guildId: 'g',
    channelId: 'text-1',
    messageId: 'm',
    content: 'https://www.allkeyshop.com/blog/buy-hades-cd-key-compare-prices/',
    watched,
  });
  assert.equal(shop, null);
  assert.equal(findStoreLink('https://www.allkeyshop.com/blog/buy-hades-cd-key-compare-prices/'), null);
});

test('a PC link and a console link both start a full watch', () => {
  const watched = [{id: 'forum-1', kind: 'forum'}];
  const pc = resolveWatch({
    guildId: 'g',
    channelId: 'post-1',
    parentId: 'forum-1',
    messageId: 'post-1',
    content: URLS.steam,
    watched,
  });
  assert.equal(pc.action, 'watch');
  assert.equal(pc.link.side, 'pc');
  assert.equal(pc.replyMode, 'thread');
  const consoleLink = resolveWatch({
    guildId: 'g',
    channelId: 'post-2',
    parentId: 'forum-1',
    messageId: 'post-2',
    content: URLS.playstation,
    watched,
  });
  assert.equal(consoleLink.action, 'watch');
  assert.equal(consoleLink.link.side, 'console');
});

test('several store links in one thread are each tracked', () => {
  const watched = [{id: 'forum-1', kind: 'forum'}, {id: 'text-1', kind: 'text'}];
  const thread = resolveWatch({
    guildId: 'g',
    channelId: 'post-1',
    parentId: 'forum-1',
    messageId: 'post-1',
    content: `${URLS.steam}\n${URLS.epic}\n${URLS.steam}\n${URLS.playstation}`,
    threadName: 'Jump Space and Void Crew',
    watched,
  });
  assert.equal(thread.action, 'watch');
  assert.deepEqual(thread.links.map((link) => link.id), ['steam', 'epic', 'playstation']);
  const text = resolveWatch({
    guildId: 'g',
    channelId: 'text-1',
    messageId: 'm1',
    content: `${URLS.gog} ${URLS.xbox}`,
    watched,
  });
  assert.equal(text.replyMode, 'reply');
  assert.deepEqual(text.links.map((link) => link.id), ['gog', 'xbox']);
});

test('a reply or later post in a thread tracks store links only', () => {
  const watched = [{id: 'forum-1', kind: 'forum'}, {id: 'text-1', kind: 'text'}];
  const reply = resolveWatch({
    guildId: 'g',
    channelId: 'post-1',
    parentId: 'forum-1',
    messageId: 'reply-1',
    content: `also ${URLS.epic}`,
    threadName: 'Jump Space and Void Crew',
    watched,
  });
  assert.equal(reply.action, 'watch');
  assert.equal(reply.replyMode, 'thread');
  assert.equal(reply.channelId, 'post-1');
  assert.equal(reply.messageId, 'reply-1');
  assert.deepEqual(reply.links.map((link) => link.id), ['epic']);
  const several = resolveWatch({
    guildId: 'g',
    channelId: 'post-1',
    parentId: 'forum-1',
    messageId: 'reply-2',
    content: `${URLS.gog}\n${URLS.nintendo}`,
    threadName: URLS.steam,
    watched,
  });
  assert.deepEqual(several.links.map((link) => link.id), ['gog', 'nintendo']);
  assert.equal(resolveWatch({
    guildId: 'g',
    channelId: 'post-1',
    parentId: 'forum-1',
    messageId: 'reply-3',
    content: 'sounds good',
    threadName: URLS.steam,
    watched,
  }), null);
  const textThread = resolveWatch({
    guildId: 'g',
    channelId: 'thread-9',
    parentId: 'text-1',
    messageId: 'm9',
    content: URLS.xbox,
    watched,
  });
  assert.equal(textThread.action, 'watch');
  assert.equal(textThread.replyMode, 'thread');
  assert.equal(textThread.links[0].id, 'xbox');
});

test('a watched text channel replies to the source message and other channels are ignored', () => {
  const watched = [{id: 'text-1', kind: 'text'}];
  const hit = resolveWatch({
    guildId: 'g',
    channelId: 'text-1',
    messageId: 'm1',
    content: `playing ${URLS.gog}`,
    watched,
  });
  assert.equal(hit.replyMode, 'reply');
  assert.equal(hit.messageId, 'm1');
  assert.equal(resolveWatch({
    guildId: 'g',
    channelId: 'other',
    messageId: 'm2',
    content: URLS.gog,
    watched,
  }), null);
  assert.equal(resolveWatch({
    guildId: 'g',
    channelId: 'text-1',
    messageId: 'm3',
    content: '!price hades',
    watched,
  }), null);
});

test('announce only when the price is lower and a missing source is not a drop', () => {
  const prev = {amount: 20, sources: ['itad', 'allkeyshop']};
  const cheaper = {amount: 9, currency: 'usd', merchant: 'Fanatical', source: 'allkeyshop'};
  assert.equal(shouldAnnounce(prev, {
    statuses: {itad: 'ok', allkeyshop: 'ok'},
    cheapest: cheaper,
  }), true);
  assert.equal(shouldAnnounce(prev, {
    statuses: {itad: 'ok', allkeyshop: 'ok'},
    cheapest: {amount: 20, source: 'itad'},
  }), false);
  assert.equal(shouldAnnounce(prev, {
    statuses: {itad: 'failed', allkeyshop: 'ok'},
    cheapest: cheaper,
  }), false);
  assert.equal(shouldAnnounce({amount: 20, sources: ['allkeyshop']}, {
    statuses: {itad: 'skipped', allkeyshop: 'ok'},
    cheapest: cheaper,
  }), true);
});

test('announce when the cheapest store or source changes, even at the same or a higher price', () => {
  const prev = {amount: 12.95, merchant: 'CJS CDKeys', source: 'allkeyshop', sources: ['itad', 'allkeyshop']};
  const ok = {itad: 'ok', allkeyshop: 'ok'};
  assert.equal(shouldAnnounce(prev, {
    statuses: ok,
    cheapest: {amount: 12.95, merchant: 'CJS CDKeys', source: 'allkeyshop'},
  }), false);
  assert.equal(shouldAnnounce(prev, {
    statuses: ok,
    cheapest: {amount: 12.95, merchant: 'K4G', source: 'allkeyshop'},
  }), true);
  assert.equal(shouldAnnounce(prev, {
    statuses: ok,
    cheapest: {amount: 14.5, merchant: 'K4G', source: 'allkeyshop'},
  }), true);
  assert.equal(shouldAnnounce(prev, {
    statuses: ok,
    cheapest: {amount: 12.95, merchant: 'CJS CDKeys', source: 'itad'},
  }), true);
  assert.equal(shouldAnnounce(prev, {
    statuses: {itad: 'failed', allkeyshop: 'ok'},
    cheapest: {amount: 12.95, merchant: 'K4G', source: 'allkeyshop'},
  }), false);
  assert.equal(shouldAnnounce(prev, {
    statuses: ok,
    cheapest: {amount: 15, merchant: 'CJS CDKeys', source: 'allkeyshop'},
  }), false);
});

test('a server shop filter removes that shop, and standard editions win', () => {
  const offers = [
    {source: 'allkeyshop', merchant: 'Fanatical', amount: 4, currency: 'usd', edition: 'Deluxe', stock: true},
    {source: 'itad', merchant: 'Steam', amount: 8, currency: 'usd', edition: 'Standard', stock: true},
    {source: 'allkeyshop', merchant: 'Shared Account Seller', amount: 1, currency: 'usd', edition: 'Standard', account: true, stock: true},
    {source: 'allkeyshop', merchant: 'K4G', amount: 2, currency: 'usd', edition: 'Standard', region: 'Steam Gift', stock: true},
  ];
  assert.equal(isSharedAccount(offers[2]), true);
  assert.equal(isSteamGift(offers[3]), true);
  assert.equal(pickLowest(offers, {currency: 'usd'}).merchant, 'Steam');
  assert.equal(pickLowest(offers, {currency: 'usd', hidden: ['Steam']}).merchant, 'Fanatical');
  assert.equal(pickLowest(offers, {currency: 'usd', hidden: ['AllKeyShop']}).merchant, 'Steam');
  assert.equal(
    pickLowest([
      {source: 'allkeyshop', merchant: 'K4G', amount: 2, currency: 'usd', region: 'Steam Gift', stock: true, activationPlatform: 'steam'},
      {source: 'allkeyshop', merchant: 'Gamivo', amount: 9, currency: 'usd', region: 'Steam Global', stock: true, activationPlatform: 'steam'},
      {source: 'allkeyshop', merchant: 'K4G', amount: 7.09, currency: 'usd', region: 'Steam NA', stock: true, activationPlatform: 'steam'},
    ], {currency: 'usd'}).merchant,
    'K4G',
  );
  assert.equal(isSteamNaOrGlobal({region: 'Steam Global'}), true);
  assert.equal(isSteamNaOrGlobal({region: 'steamna'}), true);
  assert.equal(isSteamNaOrGlobal({region: 'Steam US'}), false);
});

test('product page offers keep Steam NA and drop gifts', () => {
  const html = `
    <input value="2" data-display-name="Steam Global">
    <input value="steamna" data-display-name="Steam Na">
    <input value="25" data-display-name="Steam Gift Global">
    {"id":1,"originalPrice":10,"merchant":1,"merchantName":"K4G","edition":"1","region":"25","price":1,"priceCard":7.08,"dispo":1,"account":false,"activationPlatform":"steam"}
    {"id":2,"originalPrice":10,"merchant":1,"merchantName":"K4G","edition":"1","region":"steamna","price":1,"priceCard":7.09,"dispo":1,"account":false,"activationPlatform":"steam"}
    {"id":3,"originalPrice":10,"merchant":1,"merchantName":"G2A","edition":"1","region":"2","price":1,"priceCard":7.20,"dispo":1,"account":false,"activationPlatform":"steam"}
    {"id":4,"originalPrice":10,"merchant":1,"merchantName":"Bad","edition":"1","region":"412","price":1,"priceCard":1.00,"dispo":1,"account":true,"activationPlatform":"steam"}
  `;
  const offers = parseProductPageOffers(html, 'usd', 'https://www.allkeyshop.com/blog/buy-drg/');
  assert.equal(offers.length, 4);
  const best = pickLowest(offers, {currency: 'usd'});
  assert.equal(best.amount, 7.09);
  assert.equal(best.region, 'Steam NA');
  assert.equal(isSteamGift(offers.find((o) => o.amount === 7.08)), true);
  assert.equal(isSharedAccount(offers.find((o) => o.amount === 1)), true);
});

test('AllKeyShop numeric editions still beat a higher Steam price', () => {
  assert.equal(isStandardEdition('5'), true);
  assert.equal(isStandardEdition('Deluxe'), false);
  const cheapest = cheapestOf([
    {source: 'itad', merchant: 'Steam', amount: 19.99, currency: 'usd', edition: 'Standard', stock: true},
    {
      source: 'allkeyshop',
      merchant: 'CJS CDKeys',
      amount: 12.95,
      currency: 'usd',
      edition: '5',
      region: 'Steam Global',
      activationPlatform: 'steam',
      stock: true,
      keyshop: true,
    },
  ]);
  assert.equal(cheapest.merchant, 'CJS CDKeys');
  assert.equal(cheapest.amount, 12.95);
});

test('currencies stay paired with the country', () => {
  assert.equal(currenciesAlign('US', 'usd'), true);
  assert.equal(currenciesAlign('DE', 'eur'), true);
  assert.equal(currenciesAlign('DE', 'usd'), false);
});

test('the wishlist stops at 10', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gpb-'));
  const store = createStore(path.join(dir, 'state.json'));
  await store.load();
  for (let i = 0; i < 10; i += 1) {
    const saved = await store.addWishlist('user', {title: `Game ${i}`, query: `Game ${i}`});
    assert.equal(saved.ok, true);
  }
  const full = await store.addWishlist('user', {title: 'Game 11', query: 'Game 11'});
  assert.equal(full.reason, 'full');
  assert.equal(store.wishlist('user').length, 10);
});

test('AllKeyShop payload keeps the coupon price and skips a closed account offer', () => {
  const parsed = parseAksPayload({
    products: [{
      id: '9',
      name: 'Hades',
      type: 'game',
      offers: [
        {merchant: 'Fanatical', minDiscountPrice: 7.5, currency: 'usd', edition: 'Standard Edition', region: 'GLOBAL', url: 'https://shop.example/hades', stock_status: 'InStock'},
        {merchant: 'Account Share', amount: 1, edition: 'Standard', account: true, stock: 'InStock'},
      ],
      historicalLows: {keyshops: {merchant: 'Fanatical', price: 2.5, currency: 'usd'}},
    }],
  });
  assert.equal(parsed.products[0].offers[0].amount, 7.5);
  assert.equal(parsed.products[0].historicalLow.amount, 2.5);
  assert.equal(pickLowest(parsed.products[0].offers, {currency: 'usd'}).merchant, 'Fanatical');
});

test('catalog mode needs no AllKeyShop token and covers consoles', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const href = String(url);
    if (href.includes('/blog/')) {
      return {
        ok: true,
        async text() {
          if (href.includes('buy-hades/') && !href.includes('ps5')) {
            return `{"id":9,"originalPrice":12,"merchant":1,"merchantName":"G2A","edition":"1","region":"2","price":10,"priceCard":10.94,"dispo":1,"account":false,"activationPlatform":"steam"}`;
          }
          return '';
        },
      };
    }
    const target = new URL(url);
    const os = target.searchParams.get('operating_systems') || '';
    const name = target.searchParams.get('search_name') || '';
    let products = [];
    if (os.includes('pc') && name.toLowerCase() === 'hades') {
      products = [{
        id: 26712,
        name: 'Hades',
        link: 'https://www.allkeyshop.com/blog/buy-hades/',
        type: 'game',
        offers: [{merchant: {name: 'G2A'}, price: 10.94, region: {name: 'Steam Global'}, stock_status: 'in_stock'}],
        historical_low_offers: [{merchant: {name: 'K4G'}, price: 2.72}],
      }];
    } else if (os.includes('playstation')) {
      products = [{
        id: 85105,
        name: 'Hades PS5',
        link: 'https://www.allkeyshop.com/blog/buy-hades-ps5/',
        type: 'game',
        offers: [{merchant: {name: 'Amazon.com'}, price: 19.99, stock_status: 'in_stock'}],
      }];
    } else if (os.includes('xbox')) {
      products = [{
        id: 1,
        name: 'Hades Xbox Series',
        type: 'game',
        offers: [{merchant: {name: 'CDKeys'}, price: 12.48, stock_status: 'in_stock'}],
      }];
    } else if (os.includes('switch')) {
      products = [{
        id: 2,
        name: 'Hades Nintendo Switch',
        type: 'game',
        offers: [{merchant: {name: 'Amazon.com'}, price: 24.99, stock_status: 'in_stock'}],
      }];
    }
    return {
      ok: true,
      async json() {
        return {products, pagination: {total: products.length}};
      },
      async text() {
        return '';
      },
    };
  };
  const aks = createAllKeyShop({
    token: '',
    currency: 'usd',
    fetchImpl,
    catalogUrl: 'https://www.allkeyshop.com/api/v2-1-250304/vakrs_catalogv2.php',
    minIntervalMs: 0,
  });
  assert.equal(aks.mode, 'catalog');
  const pc = await aks.lowest({title: 'Hades', platform: 'pc', pickFirst: true});
  assert.equal(pc.offer.amount, 10.94);
  assert.equal(pc.offer.merchant, 'G2A');
  assert.match(pc.offer.url, /allkeyshop\.com/);
  const ps = await aks.lowest({title: 'Hades', platform: 'playstation', pickFirst: true});
  assert.equal(ps.offer.amount, 19.99);
  assert.equal(await aks.freeDeals().then((rows) => rows.length), 0);
  assert.ok(calls.some((url) => url.includes('operating_systems=pc')));
  assert.ok(calls.some((url) => url.includes('playstation-5')));
});

test('without an AllKeyShop key the quote uses IsThereAnyDeal for PC only', async () => {
  const itad = {
    async resolve() {
      return {id: 'gid-1', title: 'Hades', ambiguous: false, matches: []};
    },
    async pricesFor() {
      return new Map([['gid-1', [
        {source: 'itad', merchant: 'Steam', amount: 12, currency: 'usd', url: 'https://steam.example', stock: true},
      ]]]);
    },
  };
  const quote = await buildQuote({
    link: parseStoreUrl(URLS.steam),
    allowFuzzy: true,
    itad,
    aks: null,
    hidden: [],
    currency: 'usd',
  });
  assert.equal(quote.itadEnabled, true);
  assert.equal(quote.aksEnabled, false);
  assert.equal(quote.lines.pc.amount, 12);
  assert.equal(quote.lines.pc.sources.includes('itad'), true);
  assert.equal(quote.lines.playstation, undefined);
});

test('store filter is applied by the price command', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gpb-'));
  const store = createStore(path.join(dir, 'state.json'));
  await store.load();
  await store.hideShop('g', 'Fanatical');
  const itad = {
    async resolve() {
      return {id: 'gid-1', title: 'Hades', ambiguous: false, matches: []};
    },
    async pricesFor() {
      return new Map([['gid-1', [
        {source: 'itad', merchant: 'Steam', amount: 12, currency: 'usd', url: 'https://steam.example', stock: true},
        {source: 'itad', merchant: 'Fanatical', amount: 4, currency: 'usd', url: 'https://fan.example', stock: true},
      ]]]);
    },
  };
  const text = await handleCommand({
    name: 'price',
    args: ['Hades'],
    prefix: '!',
    guildId: 'g',
    userId: 'u',
    isManager: true,
    store,
    itad,
    aks: null,
    currency: 'usd',
    findStoreLink,
  });
  assert.match(text, /Steam/);
  assert.doesNotMatch(text, /Fanatical/);
});

test('a price update deletes the earlier post by id before sending the new one', async () => {
  const calls = [];
  const channel = {
    messages: {
      async fetch() {
        calls.push('fetch');
        return new Map();
      },
    },
    async bulkDelete(ids) {
      calls.push(['delete', ...ids]);
    },
    async send() {
      calls.push('send');
      return {id: 'new-id'};
    },
  };
  const posted = await replacePricePost(
    channel,
    {botMessageId: 'old-id', title: 'Hades'},
    () => channel.send(),
    {botUserId: 'bot'},
  );
  assert.deepEqual(calls, [['delete', 'old-id'], 'fetch', 'send']);
  assert.equal(posted.botMessageId, 'new-id');
  assert.deepEqual(posted.botMessageIds, ['new-id']);
});

test('a failed delete is retried on the next price update', async () => {
  const channel = {
    messages: {
      async fetch() {
        return new Map();
      },
    },
    async bulkDelete(ids) {
      if (ids[0] === 'gone') {
        const error = new Error('Unknown Message');
        error.statusCode = 404;
        error.code = 'UNKNOWN_MESSAGE';
        throw error;
      }
      const error = new Error('missing permission');
      error.statusCode = 403;
      throw error;
    },
    async send() {
      return {id: 'new-id'};
    },
  };
  const posted = await replacePricePost(
    channel,
    {botMessageId: 'stuck', botMessageIds: ['gone', 'stuck'], title: 'Hades'},
    () => channel.send(),
    {botUserId: 'bot'},
  );
  assert.deepEqual(priceMessageIds({botMessageId: 'stuck', botMessageIds: ['gone', 'stuck']}), ['gone', 'stuck']);
  assert.deepEqual(posted.botMessageIds, ['stuck', 'new-id']);
});

test('a price update also deletes orphan bot posts for the same title', async () => {
  const deleted = [];
  const channel = {
    messages: {
      async fetch() {
        return new Map([
          ['orphan', {id: 'orphan', author: {id: 'bot'}, content: '**Ready Or Not**\nPC is now 1 USD'}],
          ['other', {id: 'other', author: {id: 'bot'}, content: '**Deep Rock Galactic**\nPC is now 1 USD'}],
          ['human', {id: 'human', author: {id: 'user'}, content: '**Ready Or Not** please'}],
        ]);
      },
    },
    async bulkDelete(ids) {
      deleted.push(...ids);
    },
    async send() {
      return {id: 'new-id'};
    },
  };
  const posted = await replacePricePost(
    channel,
    {botMessageId: 'old-id', title: 'Ready Or Not'},
    () => channel.send(),
    {botUserId: 'bot'},
  );
  assert.deepEqual(deleted, ['old-id', 'orphan']);
  assert.deepEqual(posted.botMessageIds, ['new-id']);
});

test('a price update stores the new post and any post that is still up', async () => {
  const watch = {
    id: 'g:m',
    guildId: 'g',
    channelId: 'c',
    messageId: 'm',
    botMessageId: 'old-id',
    title: 'Hades',
    lines: {
      pc: {
        itadId: 'game',
        amount: 20,
        currency: 'usd',
        merchant: 'Steam',
        source: 'itad',
        sources: ['itad'],
        url: 'https://example.com/old',
      },
    },
  };
  let saved;
  await scanOnce({
    store: {
      watches: () => [watch],
      hiddenShops: () => [],
      saveWatch: async (next) => {
        saved = next;
      },
      setLastScan: async () => {},
    },
    itad: {
      async pricesFor() {
        return new Map([['game', [{
          source: 'itad',
          merchant: 'Steam',
          amount: 5,
          currency: 'usd',
          url: 'https://example.com/new',
          stock: true,
        }]]]);
      },
    },
    aks: null,
    currency: 'usd',
    deliver: async () => ({botMessageId: 'new-id', botMessageIds: ['stuck', 'new-id']}),
  });
  assert.equal(saved.botMessageId, 'new-id');
  assert.deepEqual(saved.botMessageIds, ['stuck', 'new-id']);
  assert.equal(saved.lines.pc.amount, 5);
});

test('a price update lists every tracked platform, not only the changed one', async () => {
  const watch = {
    id: 'g:m',
    guildId: 'g',
    channelId: 'c',
    messageId: 'm',
    botMessageId: 'old-id',
    title: 'Hades',
    lines: {
      pc: {
        itadId: 'game',
        amount: 20,
        currency: 'usd',
        merchant: 'Steam',
        source: 'itad',
        sources: ['itad'],
        url: 'https://example.com/old',
      },
      playstation: {
        amount: 29.99,
        currency: 'usd',
        merchant: 'PlayStation Store',
        source: 'allkeyshop',
        sources: ['allkeyshop'],
        url: 'https://example.com/ps',
      },
    },
  };
  let content;
  await scanOnce({
    store: {
      watches: () => [watch],
      hiddenShops: () => [],
      saveWatch: async () => {},
      setLastScan: async () => {},
    },
    itad: {
      async pricesFor() {
        return new Map([['game', [{
          source: 'itad',
          merchant: 'Steam',
          amount: 5,
          currency: 'usd',
          url: 'https://example.com/new',
          stock: true,
        }]]]);
      },
    },
    aks: null,
    currency: 'usd',
    deliver: async (_, body) => {
      content = body;
      return {botMessageId: 'new-id', botMessageIds: ['new-id']};
    },
  });
  assert.match(content, /PC is now 5\.00 USD at Steam/);
  assert.match(content, /\*\*PlayStation\*\*\n29\.99 USD at PlayStation Store/);
  assert.match(content, /https:\/\/example\.com\/ps/);
  assert.equal((content.match(/\*\*Hades\*\*/g) || []).length, 1);
});

test('a console price that appears after the watch starts is added and posted', async () => {
  const watch = {
    id: 'g:m',
    guildId: 'g',
    channelId: 'c',
    messageId: 'm',
    botMessageId: 'old-id',
    title: 'Hades',
    lines: {
      pc: {
        itadId: 'game',
        amount: 20,
        currency: 'usd',
        merchant: 'Steam',
        source: 'itad',
        sources: ['itad'],
        url: 'https://example.com/pc',
      },
    },
  };
  let saved;
  let content;
  await scanOnce({
    store: {
      watches: () => [watch],
      hiddenShops: () => [],
      saveWatch: async (next) => {
        saved = next;
      },
      setLastScan: async () => {},
    },
    itad: {
      async pricesFor() {
        return new Map([['game', [{
          source: 'itad',
          merchant: 'Steam',
          amount: 20,
          currency: 'usd',
          url: 'https://example.com/pc',
          stock: true,
        }]]]);
      },
    },
    aks: {
      async lowest({platform}) {
        if (platform !== 'playstation') return {offer: null, productId: null};
        return {
          offer: {
            source: 'allkeyshop',
            merchant: 'PlayStation Store',
            amount: 29.99,
            currency: 'usd',
            url: 'https://example.com/ps',
          },
          productId: 'ps-1',
        };
      },
    },
    currency: 'usd',
    deliver: async (_, body) => {
      content = body;
      return {botMessageId: 'new-id', botMessageIds: ['new-id']};
    },
  });
  assert.match(content, /PlayStation is now available at 29\.99 USD at PlayStation Store\./);
  assert.equal(saved.lines.pc.amount, 20);
  assert.equal(saved.lines.playstation.amount, 29.99);
  assert.equal(saved.lines.playstation.aksProductId, 'ps-1');
});
