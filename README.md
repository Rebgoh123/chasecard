# ChaseCard

Track your trading cards, what they cost and what they are worth, saved to your own private Google Sheet. No website account or backend.

<p align="center">
  <img src="https://assets.tcgdex.net/en/sv/sv03.5/199/low.webp" width="150" alt="Charizard ex, 151 #199" title="Charizard ex, 151 #199">
  <img src="https://assets.tcgdex.net/en/neo/neo3/66/low.webp" width="150" alt="Shining Magikarp, Neo Revelation #66" title="Shining Magikarp, Neo Revelation #66">
  <img src="https://assets.tcgdex.net/en/sv/svp/044/low.webp" width="150" alt="Charmander, SVP Black Star Promos #044" title="Charmander, SVP Black Star Promos #044">
  <img src="https://assets.tcgdex.net/en/neo/neo1/9/low.webp" width="150" alt="Lugia, Neo Genesis #9" title="Lugia, Neo Genesis #9">
  <img src="https://assets.tcgdex.net/en/xy/xyp/XY143/low.webp" width="150" alt="Magikarp, XY Black Star Promos #XY143" title="Magikarp, XY Black Star Promos #XY143">
</p>
<p align="center"><sub>Card pictures from <a href="https://tcgdex.dev">TCGdex</a>. © Pokémon / Nintendo / Creatures / GAME FREAK, and not covered by this project's license.</sub></p>

## What it does

- **Costs:** purchase, grading and other costs for each card, with a running total.
- **Value:** market prices in S$ for ungraded cards, or your own estimate for graded ones.
- **Sales:** sold price, selling fees, realized profit and ROI.
- **Summary:** current investment, holding cost and value, sales, pending sales, and WN refunds / cashback.
- **Photos:** take or choose a photo for any card, kept in your own Google Drive.
- **Sharing:** send a card's details and picture with your own message.
- **History:** a chart of your collection's value against what it cost.

## Get started

1. Choose **Connect Google Sheet** and create a private Sheet.
2. Choose **Add card** and enter what it cost.
   Already have a list in Google Sheets? Use **Sheet → Manage connection → Copy cards from another Sheet**.
3. Use **Mark sold** when a card sells. It asks only for the sale details and notes.

You can also use it without Google. Cards are then saved only in that browser.

## Good to know

- Current investment is everything spent on cards, minus sales after fees, minus refunds and cashback.
- A pending sale is sold but not paid for. It counts as held, at the agreed price, until you mark it sold.
- Amounts are in SGD and cover every copy in an entry.
- Market prices come from [TCGdex](https://tcgdex.dev) and are for ungraded, near mint cards. Select **Update market prices** to refresh them. Graded cards need your own estimate.
- Card search covers English cards. Type in anything else by hand.
- You can edit, sort, add or delete rows in the Sheet. Keep the column headings and tabs as they are.

## Run it

Requires Node.js 24+.

```sh
npm ci
cp .env.example .env
npm run dev
```

Run `npm test` and `npm run build` to check changes. See [Run and host your own copy](docs/self-hosting.md) for Google setup and hosting.

## Source guide

`src/components/` holds the screens and `src/lib/client.mjs` connects them. In `src/lib/`: `cards.mjs` has the cost and profit rules, `prices.mjs` finds cards and prices, `sheets.mjs` reads and saves the Sheet and photos, `migrate.mjs` reads an older Sheet, `message.mjs` writes the message for sharing a card, `photos.mjs` prepares pictures, `google.mjs` handles sign-in, `storage.mjs` handles this browser's storage and `chart.mjs` draws the chart.

Not affiliated with Nintendo, Creatures, GAME FREAK or The Pokémon Company. [MIT license](LICENSE)
