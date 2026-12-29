# Languages

Easyvisor can be shown in English, German, French and Spanish.

**The translations were made by a machine and have not been checked by native
speakers.** Corrections are welcome: change the text in the language file and
build again.

## Which language is shown

1. The person's own choice: user menu, *Language*, or the list on the sign-in
   box. It is Proxmox's own cookie (`PVELangCookie`), so the standard page and
   Easyvisor always match.
2. The cluster's: *Cluster options*, the `language` setting of the datacenter.
   Easyvisor reads it after sign-in and remembers it in the browser.
3. The browser's.
4. English.

A language that Proxmox has and Easyvisor doesn't gives English. Changing the
language loads the page again, which closes open consoles (the form says so).
The extension's popup can't read the cookie; it follows the browser's language.

What Proxmox itself says stays as Proxmox sends it: error messages, task logs,
descriptions of settings. Units and decimals (1.2 GB) are not adapted either.
Dates and times are.

## Writing pages

Write plain English in the page, as always. There is nothing to wrap and no
key to invent:

```svelte
<p>{n} disk{n === 1 ? '' : 's'} left on <Obj node={node} />.</p>
```

While building, `client/scripts/translate.mjs` finds the text in every
`.svelte` and `.ts` file and looks it up in `client/src/lang/<language>.json`,
where the English is the key. A choice between words becomes one whole sentence
per choice, so that each language can order and inflect it: here
`"{0} disk left on {1}."` and `"{0} disks left on {1}."`. A text without a
translation shows in English, so new pages work before anyone translates them.

Things that help:

- **Keep a sentence in one string.** `'Copy to ' + node` is fine; building a
  sentence from pieces in several places is not.
- **Never decide anything by looking at a shown text**, such as
  `/^Uses devices/.test(note.t)` or `row.type === 'Folder'` where the row shows
  "Folder". It works in English only. Keep a value beside the text.
- For a label inside a sentence use `inText()` instead of `toLowerCase()`
  (German nouns keep their capital), and `capital()` to start a sentence.
- A word that comes from Proxmox, such as a state, is shown with
  `said(word)` from `lib/lang.ts` and listed under `data` in `rules.json`.

## When the build guesses wrong

It tells text from names, values and commands by where they stand and how they
look. `client/src/lang/rules.json` has the exceptions:

| Key | What it lists |
|---|---|
| `notText` | Texts that are names, commands or values wherever they are |
| `words` | Per file: small lowercase words that the file shows |
| `values` | Per file: texts that the file only compares or sends |
| `data` | Words from Proxmox or from theme files that pages show with `said()` |

## Keeping the languages complete

In `client/`:

| Command | What it does |
|---|---|
| `npm run languages` | How complete each language is |
| `npm run languages -- --missing de` | The texts without a German translation, as JSON to fill in |
| `npm run languages -- --prune` | Drops translations of texts that are gone, and sorts the files |
| `npm run languages -- --keys` | Every text, with the files it is in |

`{0}`, `{1}` stand for values: keep all of them, in any order. A test fails if
one is lost. A change to an English text makes a new key, so its translations
have to be added again.

## Adding a language

1. Run `npm run -s languages -- --missing xx > xx.json` fill it in, and
   move it to `src/lang/`. Use the code Proxmox uses (`it`, `pt_BR`, `zh_CN`).
2. Add it to `LANGUAGES` in `client/src/lib/langpick.ts`, with its own name.
3. Run `npm test`, build, and look at the pages: long words show first in the
   side menu, table headings and buttons.

A page loads only the file of the language it shows. The browser extension's
content script has to be a single file, so it carries all of them (about
0.4 MB each).
