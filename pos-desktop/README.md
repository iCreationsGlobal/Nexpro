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

## Publish it on the website

Shops download it from africanbusinesssuite.com/pos (the link `/download/abs-pos` goes to
`api.africanbusinesssuite.com/api/public/pos/download`), served from the API server, not GitHub.
After building, from the repo root:

```
./scripts/upload-abs-pos.sh             # sends the installer(s) for this version; asks for the server password once
./scripts/upload-abs-pos.sh --with-key  # the first time: also puts the licence private key in the API's .env
```

## Licences

Shops buy on africanbusinesssuite.com/pos: they type the machine code from Settings → Licence, pay
GH₵ 1,000 with MoMo or card (Paystack), and get the code on the page, by SMS and in a licence file
they can carry on a USB stick. ABS staff can issue, renew and make support codes in the control
panel: /admin/pos-licences (needs the Billing permissions). The API makes the codes
(`Backend/services/posLicenceCodes.js`).

A code is 112 letters and numbers (4 rows of 7 groups of 4), signed with Ed25519. It only works on
the computer whose machine code it was made for. The app holds only the public key
(`electron/licence-public-key.js`), so pulling the app apart does not let anyone make codes.
Codes from before 1.1.0 (20 characters) no longer work.

By hand, as a backup to the control panel:

```
npm run licence -- licence ABCD-EFGH 2027-12-07   # one year's licence, until that date
npm run licence -- owner   ABCD-EFGH              # owner forgot PIN and recovery code
npm run licence -- clock   ABCD-EFGH              # clock was moved back; lets them sell again
```

Owner and clock codes work once; owner codes only within 2 days of being made.

### The private key

Codes are signed with the private key in `tools/licence-private-key.txt` (64 hex characters); the
API server has the same key as `POS_LICENCE_PRIVATE_KEY` in `Backend/.env`. Anyone with it can make
free licences, so it is **not in git** and never goes into the installer (`tools/` is not packed,
and `npm run dist:win` refuses to build if a key-looking file is in `electron/`). Keep a copy
somewhere safe, such as a password manager.

Never make a new key pair: every code already sold would stop working, and shops would need new
ones (and a new installer). `electron/licence-secret.js` is the old pre-1.1.0 key; it is no longer
used and can be deleted.

## Where things live on a shop's computer

`%APPDATA%\ABS POS\`: `abs-pos.db` (the records), `backups\` (daily, on close and at end of day;
newest 30 kept) and `abs-pos.log` (for support). Uninstalling keeps this folder.

## How it is built

- `electron/`: the main process. Built-in `node:sqlite`, so there are no native modules and the
  Windows build works from a Mac. All rules (prices, stock, who may do what, licence) are checked
  here, not in the screens. Money is stored in pesewas; every record has a UUID and sales are
  voided, never deleted, so a later "Connect to ABS" can sync them.
- `src/`: the screens (React, Tailwind), talking to the main process through `window.absPos`.
- `tools/make-code.js`: the licence code maker (backup to the control panel). Not shipped in the app.
