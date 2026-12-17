# Game Price Bot

Fluxer bot that prices a game on PC and, when AllKeyShop has them, on PlayStation, Xbox, and Nintendo.

A server chooses the forums and text channels to watch. A new forum post with official store links gets a price reply for each game, and each game is tracked on its own. A later reply in that thread is tracked the same way when it contains a store link. A store link in a watched text channel gets a reply on that message. Several links in one message are each tracked. On the scan interval, the bot replies again only when that platform's lowest price drops, or when the cheapest offer moves to a different store or price source (an IsThereAnyDeal or AllKeyShop shop), even at the same or a higher price. It deletes its earlier price posts for that game first, and the replacement lists every platform the watch tracks, so console prices stay visible when only the PC price changes. A console version that goes on sale after the watch starts is picked up on a later scan. Closed forum threads are reopened before a price update when the bot has **Manage Threads**.

## Commands

Fluxer has no slash commands. The prefix defaults to `!`.

- `!price <title or store url>`
- `!freegames`
- `!pricehistory <title or store url>`
- `!platforms`
- `!stores`, `!stores off <shop>`, `!stores on <shop>`, `!stores all`
- `!watch`, `!watch add #channel`, `!watch remove #channel`
- `!scaninterval`, `!scaninterval <duration>`, `!scaninterval reset`
- `!wishlist`, `!wishlist add <game>`, `!wishlist remove <game>`
- `!pricehelp`

`!stores`, `!watch`, and `!scaninterval` changes are limited to the roles in `MANAGER_ROLE_NAMES`.

Watched channels have to be a forum or a guild text channel. The list is stored per server.

## Price sources

IsThereAnyDeal is required. Register an app at [IsThereAnyDeal](https://isthereanydeal.com/) and set `ITAD_API_KEY`. That covers authorized PC shops and `!pricehistory`.

AllKeyShop is optional. Without a token the bot calls AllKeyShop’s public CatalogV2 JSON (same endpoint the website uses) for key-shop PC prices plus PlayStation, Xbox, and Nintendo, then reads the product page for the full PC offer list. That path is unofficial: the versioned URL can change, links are product pages rather than affiliate URLs, and AllKeyShop may rate-limit or block heavy use.

For tracked affiliate links, create a token in the [AllKeyShop affiliate program](https://affiliate.allkeyshop.com/) and set `AKS_API_TOKEN`. Set `AKS_API_BASE` when the dashboard Search API root differs from the default. Set `AKS_ENABLE_CATALOG=0` to turn off the no-token catalog and keep PC prices on IsThereAnyDeal only.

PC AllKeyShop picks keep **Steam NA** and **Steam Global** keys only. Steam Gift, Steam Account, and other Steam regions are skipped. A key-shop line is labeled as a key reseller.

Official store links that start a watch: Steam, Epic Games Store, Ubisoft Store, EA App, Battle.net, GOG, Microsoft Store, PlayStation Store, Xbox Store, and Nintendo eShop. A title with no store link does not start a watch. Rockstar Launcher links are not tracked.

`PRICE_COUNTRY` chooses the IsThereAnyDeal region and the AllKeyShop activation country. `PRICE_CURRENCY` must match it: `usd` for US, `gbp` for GB, and `eur` otherwise.

## Run

Node.js 22.13 or newer.

```bash
cp .env.example .env
# edit .env — FLUXER_INSTANCE_URL, FLUXER_BOT_TOKEN, ITAD_API_KEY
npm install
npm test
npm start
```

Pull requests and pushes to `main` run `npm test` on GitHub Actions. The tests do not need API keys.

### Docker

```bash
cp .env.example .env
# edit .env
docker compose up -d --build
```

The bot never runs as root: the process exits if it is, and it exits if it cannot write its data directory. Compose runs a one-shot `data-init` step that gives `./data` to `UID:GID` (default 1000, the image's `node` user), including a directory Docker created as root or one left by an older root container. It then starts the bot as that user with a read-only root filesystem, no capabilities, and `no-new-privileges`. If your host user is not 1000, set `UID` and `GID` in `.env` (or the shell) to `id -u` and `id -g`.

Create the Fluxer application on your instance, invite it with **Send Messages**, **Send Messages in Threads**, **Embed Links**, **Manage Threads**, and **Manage Messages** (so an older price reply can be deleted when a lower price is posted), then:

```text
!watch add #activities
!price Hades
```

`SCAN_INTERVAL_MS` defaults to 24 hours and is the fallback when no command override is stored. Managers can change the live interval with `!scaninterval 6h` (or `30m`, `1d`) without restarting; `!scaninterval reset` clears that override. Minimum 1 minute, maximum 7 days. Set `FREE_GAMES_CHANNEL_ID` when the scan pass should also post free games.

## Configuration

Copy `.env.example` to `.env`. Never commit `.env`. Important variables:

| Variable | Required | Purpose |
| --- | --- | --- |
| `FLUXER_INSTANCE_URL` | yes | Fluxer site URL (discovery) |
| `FLUXER_BOT_TOKEN` | yes | Bot token from your Fluxer app |
| `ITAD_API_KEY` | yes | IsThereAnyDeal API key |
| `AKS_API_TOKEN` | no | AllKeyShop affiliate Search API token |
| `AKS_ENABLE_CATALOG` | no | `1` (default) uses CatalogV2 when no token; `0` disables it |
| `PRICE_COUNTRY` / `PRICE_CURRENCY` | no | Default `US` / `usd` |
| `BOT_PREFIX` | no | Default `!` |
| `MANAGER_ROLE_NAMES` | no | Comma-separated; default `Admin,Moderator` |
| `DATA_DIR` | no | Persistent state directory (default `./data`) |
| `SCAN_INTERVAL_MS` | no | Default price-check interval in ms (default `86400000`); overridable with `!scaninterval` |

## Deploy

Use Docker Compose on the host:

```bash
git pull
docker compose up -d --build
docker compose logs -f game-price-bot
```

`data-init` fixes ownership of `./data` before the bot starts. If your host user is not UID/GID 1000, export `UID` and `GID` first (see Docker above). Watches and price history stay in `./data/state.json` across rebuilds.

## License

MIT
