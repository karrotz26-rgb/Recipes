# Recipe Box

A personal digital recipe box that runs in your web browser. You can:

- **Import recipes from Claude, NYT Cooking and other sites.** Paste the recipe text, or upload a PDF of a printed recipe (or `.txt`, `.md`, `.json` files). It fills in the title, ingredients, steps, times and notes for you to check before saving.
- **Write your own.** Type in family recipes, add a photo, a category and tags.
- **Share recipe cards.** **Share picture** makes a phone-friendly image of the recipe to send by text or chat. **PDF** makes a printable card (US Letter, A4 or 5×7 in) to email or print.
- **Find things fast.** Search by name, ingredient or tag, filter by category or favourites, and tick off ingredients while you cook.
- **Sync with Google Drive (optional).** Keep your recipes in your own Drive, backed up and the same on your phone and computer. See **[GOOGLE-DRIVE-SETUP.md](GOOGLE-DRIVE-SETUP.md)**.

There's no server. Recipes are stored in your browser on each device, so the app works offline. Turn on Google Drive sync to back them up and share them between devices.

## Using it

The app is a plain website (`index.html` plus a few files), so it needs to be hosted somewhere to open on a phone:

- **GitHub Pages (recommended, free for this public repository):** in this repository's settings, go to *Pages*, pick the branch and the `/ (root)` folder, and save. The app will be at `https://karrotz26-rgb.github.io/Recipes/`. Google Drive sync needs a permanent address like this one.
- **Netlify Drop:** drag this folder onto <https://app.netlify.com/drop> to get a free link.
- **Just on a computer:** download the folder and open `index.html` in Chrome, Edge or Firefox.

On a phone, use the browser's **Add to Home Screen** to install it like an app.

## Getting recipes from Claude

The import window has a ready-made prompt you can copy (**Tip: ask Claude for recipes in a format that imports cleanly**). Add it to your request and Claude's answer will import with nothing to fix. Ordinary Claude recipe answers, plain typed recipes and recipe-website JSON (schema.org) also import fine.

## Importing from NYT Cooking (or other recipe sites)

**As a PDF:** open the recipe, choose **Print**, and save it as a PDF instead of printing. On an iPhone or iPad, tap **Share → Print**, then tap the **Share** button in the print preview and choose **Save to Files**. In Recipe Box, tap **Import**, choose the PDF, and check the result.

**By copying:** on the website, select the recipe from the title down to the last step, copy, and paste it into the Import box.

Either way, the author and the site's web address are saved in the **Source** field, so shared cards credit where the recipe came from. Reader comments, ratings and buttons are left out. PDFs that are scans (pictures of a page) have no text to read, so they can't be imported.

## Keeping your recipes safe

With **Google Drive sync** turned on, your recipes are copied to your Drive after every change.

Without it, recipes live only in this browser on this device. Every so often, use **⋯ → Download backup** to save a `.json` file of everything (photos included). Use **⋯ → Restore from backup** to bring them back or to move them to another phone or computer. Clearing your browser's site data erases recipes that aren't synced or backed up.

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
| `js/pdfimport.js` | Reads the text out of recipe PDFs |
| `js/pdf.js` | Builds the PDF recipe cards |
| `js/db.js` | Saves recipes in the browser (IndexedDB) |
| `js/drive.js` | Google Drive sync |
| `js/config.js` | Your Google client ID for Drive sync |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline use and Add to Home Screen |
| `vendor/pdfjs/` | [PDF.js](https://github.com/mozilla/pdf.js) 3.11.174 (Apache 2.0 licence, see `vendor/pdfjs/LICENSE.txt`) |
| `vendor/jspdf.umd.min.js` | [jsPDF](https://github.com/parallax/jsPDF) 2.5.2 (MIT licence, see `vendor/jspdf-LICENSE.txt`) |

When you change any app file, bump `VERSION` in `sw.js` so installed copies pick up the update.
