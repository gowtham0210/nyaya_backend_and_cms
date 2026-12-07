# Editing the Nyaya Kural designs in another Claude account

`project/` holds the editable source of the Nyaya Kural design canvas, exactly as it was on 3 December 2026:

| File | What it is |
|---|---|
| `project/canvas.json` | The canvas layout: 11 titled rows (one per flow), each screen's position and size, and which screens are clickable in Play mode. |
| `project/*.dc.html` | One file per screen (41). These are the editable design files, not the flattened snapshots in `../screens/`. |
| `project/assets/*.png` | The images the screens use. Screens refer to them as `assets/<name>.png`. |

## Load it into a new canvas

The other account needs Claude with the **Design** artifact type (the design canvas), and a session where Claude can read uploaded files.

1. Unzip the package and upload the whole `source/project` folder (or this zip) to the chat.
2. Paste this request:

   > Create a new Design canvas titled "Nyaya Kural – App designs". Publish every file from the uploaded `project/` folder into it at the same paths: `project/canvas.json`, each `project/<name>.dc.html`, and each `project/assets/<name>.png`. Keep all file names and paths exactly as they are and do not change their content.

3. Open the new canvas. You should see the same 11 rows, and **Play** on a screen should click through its flow.

Claude can then keep editing, for example "make the Results tiles white again" or "add a loss verdict screen to the Battle row".

## Good to know

- **Fonts** load from Google Fonts (Plus Jakarta Sans, Inter, Noto Sans Devanagari, Material Symbols Rounded), so the canvas needs internet access to look right.
- **Keep the paths.** Screens link to each other by file name (for example `QuizWrong.dc.html` → `QuizAskSenior.dc.html`), and images by `assets/...`. Renaming a file breaks those links.
- **Comments and edit history** from the original canvas do not carry over. Only the designs do.
- **Design rules** for future edits are in `../README.md`, in the "Design rules" section.
