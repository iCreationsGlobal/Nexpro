# ABS POS (offline)

A Windows 10/11 point of sale that works with no internet at all: setup, sign-in, selling,
customers, expenses, reports, printing and backups all happen on the one computer. It looks and
works like ABS web Simple Mode. GHS 1,000 a year, unlocked with a licence code.

## Run it while developing

```
npm install
npm run dev          # Vite on port 5199 + Electron
npm test             # service tests (database, licence, sales, backups, Excel)
```

`ABS_POS_DATA_DIR=/some/folder npm start` runs against a separate data folder, so real records
are never touched.

## Build the installer

```
npm run dist:win     # release/ABS-POS-Setup-<version>-x64.exe
npm run dist:win32   # 32-bit Windows
```

The installer is not code-signed yet, so Windows SmartScreen warns on first install until a
code-signing certificate is bought and set up in electron-builder.

## Licence codes

Every computer shows an 8-character machine code in Settings → Licence (and on the licence
screen). Make codes with:

```
npm run licence -- licence ABCD-EFGH 2027-12-07   # one year's licence, until that date
npm run licence -- owner   ABCD-EFGH              # owner forgot PIN and recovery code
npm run licence -- clock   ABCD-EFGH              # clock was moved back; lets them sell again
```

Owner and clock codes work once, within 2 days of being made.

### The licence key

Codes are signed with the key in `electron/licence-secret.js`. Anyone with it can make free
licences, so it is **not in git**. Keep a copy somewhere safe, such as a password manager. To build
or make codes on another computer, copy the file back to `electron/licence-secret.js`;
`npm run dist:win` refuses to build without it.

Never make a new key: every code already given to shops would stop working, and shops would
need new ones.

## Where things live on a shop's computer

`%APPDATA%\ABS POS\`: `abs-pos.db` (the records), `backups\` (daily, on close and at end of day;
newest 30 kept) and `abs-pos.log` (for support). Uninstalling keeps this folder.

## How it is built

- `electron/`: the main process. Built-in `node:sqlite`, so there are no native modules and the
  Windows build works from a Mac. All rules (prices, stock, who may do what, licence) are checked
  here, not in the screens. Money is stored in pesewas; every record has a UUID and sales are
  voided, never deleted, so a later "Connect to ABS" can sync them.
- `src/`: the screens (React, Tailwind), talking to the main process through `window.absPos`.
- `tools/make-code.js`: the licence code maker. Not shipped in the app.
