# ChaseCard

Track your trading cards, what they cost and what they are worth, saved to your own private Google Sheet. No website account or backend.

![My cards in ChaseCard, with each card's picture, grade, value and cost](docs/screenshots/my-cards.webp)

<p align="center">
  <img src="docs/screenshots/phone.webp" height="380" alt="My cards on a phone">
  <img src="docs/screenshots/add-card.webp" height="380" alt="Adding a card by searching for shining magikarp">
</p>

![Summary page with investment, value, profit and a chart over time](docs/screenshots/summary.webp)

<p align="center"><sub>Sample cards and prices. Card pictures from <a href="https://tcgdex.dev">TCGdex</a>. © Pokémon / Nintendo / Creatures / GAME FREAK, and not covered by this project's license.</sub></p>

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
   Already have a list in Google Sheets? Choose your Sheet's name at the top, then **Copy cards from another Sheet**.
3. Use **Mark sold** when a card sells. It asks only for the sale details and notes.

You can also use it without Google. Cards are then saved only in that browser.

## Good to know

- Current investment is everything spent on cards, minus sales after fees, minus refunds and cashback.
- A pending sale is sold but not paid for. It counts as held, at the agreed price, until you mark it sold.
- Amounts are in SGD and cover every copy in an entry.
- Market prices come from [TCGdex](https://tcgdex.dev) and are for ungraded, near mint cards. Select **Update market prices** to refresh them. Graded cards need your own estimate.
- Card search covers English, Japanese and Indonesian cards. For Chinese and Korean cards, type in the details and choose the **Language**. A flag marks every card that is not in English. Japanese Trainer cards need their Japanese name, or the set code and number printed on the card, such as SV2a 173.
- There are no market prices for Indonesian, Chinese or Korean cards, so type in your own estimate.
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

`src/components/` holds the screens and `src/lib/client.mjs` connects them. In `src/lib/`: `cards.mjs` has the cost and profit rules, `prices.mjs` finds cards and prices, `sheets.mjs` reads and saves the Sheet and photos, `migrate.mjs` reads an older Sheet, `message.mjs` writes the message for sharing a card, `photos.mjs` prepares pictures, `google.mjs` sets the wording for sign-in, `storage.mjs` handles this browser's storage and `chart.mjs` draws the chart.

The Google connection and the bar at the top come from [sheet-connect](https://github.com/Rebgoh123/sheet-connect). To move to a newer version, change its address in `package.json` and run `npm install`.

Not affiliated with Nintendo, Creatures, GAME FREAK or The Pokémon Company. [MIT license](LICENSE)
