# Recipe Box

A personal digital recipe box that runs in your web browser. You can:

- **Import recipes from Claude.** Paste the recipe text (or upload `.txt`, `.md` or `.json` files) and it fills in the title, ingredients, steps, times and notes for you to check before saving.
- **Write your own.** Type in family recipes, add a photo, a category and tags.
- **Share recipe cards.** **Share picture** makes a phone-friendly image of the recipe to send by text or chat. **PDF** makes a printable card (US Letter, A4 or 5×7 in) to email or print.
- **Find things fast.** Search by name, ingredient or tag, filter by category or favourites, and tick off ingredients while you cook.

There's no account and no server. Recipes are stored in your browser on your device, and the app works offline once it has been opened.

## Using it

The app is a plain website (`index.html` plus a few files), so it needs to be hosted somewhere to open on a phone:

- **GitHub Pages:** in this repository's settings, go to *Pages*, pick the branch and the `/ (root)` folder, and save. GitHub gives you a link to open on your phone or computer. (Pages needs a public repository, or a paid GitHub plan for a private one.)
- **Netlify Drop:** drag this folder onto <https://app.netlify.com/drop> to get a free link.
- **Just on a computer:** download the folder and open `index.html` in Chrome, Edge or Firefox.

On a phone, use the browser's **Add to Home Screen** to install it like an app.

## Getting recipes from Claude

The import window has a ready-made prompt you can copy (**Tip: ask Claude for recipes in a format that imports cleanly**). Add it to your request and Claude's answer will import with nothing to fix. Ordinary Claude recipe answers, plain typed recipes and recipe-website JSON (schema.org) also import fine.

## Keeping your recipes safe

Recipes live in this browser on this device. Every so often, use **⋯ → Download backup** to save a `.json` file of everything (photos included). Use **⋯ → Restore from backup** to bring them back or to move them to another phone or computer.

Clearing your browser's site data will erase the recipes, so keep a backup.

## Settings

**⋯ → Settings** lets you add a footer to shared cards (for example "From the kitchen of the Smiths") and choose the PDF page size.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | The page |
| `css/styles.css` | Look and layout |
| `js/app.js` | Screens, editing, import, sharing, backup |
| `js/parser.js` | Reads pasted recipe text and JSON |
| `js/image.js` | Draws the shareable picture card |
| `js/pdf.js` | Builds the PDF recipe cards |
| `js/db.js` | Saves recipes in the browser (IndexedDB) |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline use and Add to Home Screen |
| `vendor/jspdf.umd.min.js` | [jsPDF](https://github.com/parallax/jsPDF) 2.5.2 (MIT licence, see `vendor/jspdf-LICENSE.txt`) |

When you change any app file, bump `VERSION` in `sw.js` so installed copies pick up the update.
