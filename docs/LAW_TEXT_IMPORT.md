# Importing exact law text for Ask Senior

Ask Senior quotes statute wording word for word, so the text must be copied from an official source and checked by a lawyer.
The CMS import only brings headings for most sections. This is how the real wording goes in.

## 1. Fill in the spreadsheet

Open `docs/law-text-template.csv` in Excel or Google Sheets (File > Import > Comma-separated). One row per section.

| Column | Required | What to put |
|---|---|---|
| `act_code` | yes | The act's code in the library: `BNS`, `BNSS`, `BSA`, `COI`, ... The act must already exist; unknown codes are rejected. |
| `section_number` | yes | `103`, `12A`, or the article number for the Constitution. Max 20 characters. |
| `heading` | no | The section's heading, e.g. `Punishment for murder`. |
| `text` | yes | The EXACT statute text, copied from the official source. Keep the wording, numbering and punctuation. Line breaks inside the cell are fine. |
| `in_force_from` | no | The date this wording is in force from (`2024-07-01` or `01-07-2024`). Defaults to the act's own in-force date. |
| `source_url` | recommended | Where you copied it from (India Code, the Gazette). The reviewer uses it to check. |
| `chapter` | no | The chapter heading. |

Delete the two example rows. Rows whose text still says "PASTE THE EXACT TEXT" are rejected.

Official sources: India Code (indiacode.nic.in) for the central Acts, the Ministry of Law and Justice (legislative.gov.in) for the Constitution, the e-Gazette (egazette.gov.in) as the authoritative copy. Save the file as **CSV UTF-8**.

## 2. Check it (dry run, writes nothing)

The database must be reachable (start the SSH tunnel first). From the `backend` folder:

```powershell
node scripts/import-law-text.js --file ..\my-law-text.csv
```

It lists what would be created or updated and every problem in the file with its row number. Fix the file and run it again until there are no problems.

## 3. Import as drafts

```powershell
$env:IMPORT_CONFIRM_HOST="127.0.0.1"; $env:IMPORT_CONFIRM_DATABASE="nyaya_v3"; node scripts/import-law-text.js --file ..\my-law-text.csv --apply
```

- Everything is written in one transaction, only if the file has no problems.
- Everything is created as a **draft**. Nothing reaches learners yet.
- Approved text is never changed. If the file differs from approved text, that row is reported and skipped; add a new version in the CMS instead.
- Running it again with the same file changes nothing.

## 4. Approve in the CMS

A lawyer opens the legal library review screen, compares each section with the source link, and approves it. Only approved text is served.

## 5. Embed for meaning search

After approval, from the `backend` folder:

```powershell
$env:IMPORT_CONFIRM_HOST="127.0.0.1"; $env:IMPORT_CONFIRM_DATABASE="nyaya_v3"; node scripts/embed-legal-library.js --apply
```
