# Zoink AI server

A small Cloudflare Worker that answers Zoink's chat messages. It uses Cloudflare's own AI, so there is no API key.

## Commands

Run these in this folder:

- `npm install`: get the tools
- `npm test`: run the tests
- `npm run dev`: run it on your computer (still uses your free AI allowance)
- `npm run deploy`: put it online

After the first deploy, put the address it prints, plus `/chat`, in `AI_URL` in `../src/main.cpp`.

## Limits

Change these in `wrangler.jsonc`, then deploy again:

- `PLAYER_DAILY`: replies per player per day. A player is one internet connection, so people in the same home share it.
- `TOTAL_DAILY`: replies for everyone per day. Set it to `0` to turn the AI off.

Players also have to wait 3 seconds between messages. Days reset at 00:00 UTC.

Cloudflare gives 10,000 free "neurons" a day and one reply uses about 10. On the Workers Free plan the AI stops when they run out. On the Workers Paid plan extra use is billed, so keep `TOTAL_DAILY` low.

## Privacy

The server doesn't save messages. It counts replies using a scrambled version of the player's address, and clears it when the next day's first message arrives.
