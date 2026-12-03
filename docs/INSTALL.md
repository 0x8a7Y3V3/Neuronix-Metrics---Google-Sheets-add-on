# Installing the add-on in one spreadsheet

Until the add-on is published, you install it by pasting three built files into a
spreadsheet's Apps Script project. This takes about five minutes.

## 1. Build the files

```sh
npm ci
cp config/config.example.json config/config.local.json   # then fill in your values
npm run build
```

This creates `dist/Code.js`, `dist/Sidebar.html` and `dist/appsscript.json`. They contain
your API address: do not commit them or share them publicly.

## 2. Paste them into the spreadsheet

1. Open the spreadsheet, then choose **Extensions > Apps Script**.
2. Rename the project to **Neuronix Metrics** (click "Untitled project").
3. Open **Project Settings** (the gear icon) and tick **Show "appsscript.json" manifest file in editor**.
4. Back in **Editor**, open `appsscript.json` and replace everything with the contents of `dist/appsscript.json`.
5. Open `Code.gs` and replace everything with the contents of `dist/Code.js`.
6. Click **+** next to Files, choose **HTML**, name it `Sidebar` (no extension), and replace
   everything with the contents of `dist/Sidebar.html`.
7. Click **Save**, then reload the spreadsheet.

A **Neuronix Metrics** menu appears after the reload. The first time you use it, Google asks
you to allow three things: see and edit this spreadsheet only, show the sidebar, and connect
to an external service. Because this is your own unpublished script, Google may show
"Google hasn't verified this app"; choose **Advanced**, then continue.

## 3. Connect your key

Open **Neuronix Metrics > Settings**, paste your API key and press **Connect**. The key is
checked with one small request and stored in your own Google account's storage for this
script. It is never written into the spreadsheet.

## 4. Cell formulas (optional)

Formulas are off until you tick **Allow cell formulas in this spreadsheet** in Settings.
They use your key and your units. Google runs them with the spreadsheet owner's stored
key even when a collaborator's edit makes them recalculate, so turn them on only in
spreadsheets you own. Results are cached for up to six hours (quotes for five minutes),
so a recalculation does not spend units again.

| Formula | Gives |
| --- | --- |
| `=NEURONIX(ticker, field, [dataset])` | One value. `ticker` may be a range of up to 50 tickers. With no dataset, price fields come from the quote and the rest from ratios. An unknown field lists the fields there are. |
| `=NEURONIX_HISTORY(ticker, [start], [end])` | Daily prices with a header row. Dates may be cells or `YYYY-MM-DD`; the default is the last year. |
| `=NEURONIX_TABLE(ticker, dataset, [options…])` | Any dataset as a table, with options in the order the sidebar shows them. |

A first financials fetch can take longer than the 30 seconds Google gives a formula, so
formulas read financials only from the cache: import them once from the sidebar, and
`NEURONIX_TABLE(ticker, "financials")` then works for six hours.

## Manual test checklist

- [ ] A valid key shows "connected"; a wrong key shows an error and is not saved.
- [ ] Importing three tickers with **Ratios** on a new sheet shows the cost first, then
      writes a caption row, a header row and one row per ticker. An unknown ticker says
      "not found" in the status column.
- [ ] Importing the same tickers again reports them as fetched recently, with a cost of 0.
- [ ] Importing **at the selected cell** over existing content asks before overwriting.
- [ ] **Tables > Refresh** fetches again and updates the time in the caption; **Forget**
      removes the table from the list without touching the sheet.
- [ ] A collaborator who has not connected a key sees the data but cannot refresh it.
- [ ] **Price history** for one ticker over a month includes both the first and the last day.
- [ ] **Financials** shows one row per period, and **Quarterly** gives quarters.
- [ ] **Sentiment**, **Price forecast** and **Research** each show something sensible for every
      choice under "Show".
- [ ] With formulas on, `=NEURONIX("AAPL","pe_ratio")` and `=NEURONIX("AAPL","price")` give
      numbers, a range of tickers fills a column, and `=NEURONIX("AAPL","nope")` lists fields.
- [ ] **Holdings**: select a range with `ticker` and `weight` headers and press
      **Check holdings**; the preview and any warnings match the sheet.
- [ ] If every request fails with status 403, or with an answer that is not JSON, a firewall
      or bot protection in front of the API is probably blocking Google's servers. Note the
      exact message.

## Removing it

Press **Disconnect** in Settings to delete your key, then delete the Apps Script project
(**Extensions > Apps Script**, then the project's menu).
