# Themes

A theme changes how Easyvisor looks for one person: colours, corner rounding, fonts and text size.
It can't change layout or behaviour (how many rows a list shows, the pager, the dock); those follow
[DESIGN-STANDARDS.md](DESIGN-STANDARDS.md) for everyone.

Pick one under **You → Appearance**. The choice is kept in that browser.

## The file

A theme is a small JSON file:

```json
{
  "name": "Light",
  "description": "Dark text on light grey, for bright rooms",
  "tokens": {
    "bg": "#f3f5f8",
    "panel": "#ffffff",
    "acc": "#1f6feb",
    "r": "6px"
  }
}
```

- `name`: 1 to 60 characters. `description` is optional, 200 at most.
- `tokens`: any of the tokens in DESIGN-STANDARDS.md except the **Sizes** group. Anything left out
  keeps its standard value, so a theme can be one line long.
- Values are plain CSS values: colours (`#rrggbb`, `#rrggbbaa`, `rgb(...)`), lengths (`8px`) or font
  lists. Characters that could break out of CSS (`;`, `{`, `}`, `<`, `>`, `\`) aren't allowed.
- `tag-guest` and `tag-node` are words with spaces between them: any of `icon type id node cpu tags`
  for guests, `icon count cpu mem` for nodes, or `none`.
- 64 KB at most.

## Editing a theme

In Appearance, **Edit** opens the theme editor, with a preview beside it. The preview changes at once,
the rest of Easyvisor only when you press **Save theme**.

- **Basics**: start from one of the themes that come with Easyvisor, and pick two colors. Easyvisor works
  out the other shades. Corners, spacing and text size are here too.
- **Tags**: what the tags of nodes and guests show besides the dot and the name, and their shape.
- **Every value**: each value by its plain name. It says whether you set it or Easyvisor worked it out,
  and **Reset** gives yours up again.
- **Can it be read?** checks text against what it stands on (a contrast of at least 4.5 to 1).
  **Make it readable** changes only the colors that fail.

Only values that differ from the standard are saved, so a theme keeps following the standard everywhere else.

- A theme kept in this browser is saved there again.
- A theme saved on the node is saved on the node again (this needs Sys.Modify).
- The templates can't change: **Edit a copy** makes a copy kept in this browser.

You can also **Download** any theme, edit the file by hand and load it again.

## Where themes come from

| Source | Where it lives | Who sees it |
|---|---|---|
| Comes with Easyvisor | `client/src/themes/*.json` in this repository | everyone |
| Saved on this node | the agent's themes folder: `/var/lib/easyvisor/themes/` | everyone using that node |
| Only in this browser | the browser's storage, after **Load a theme file…** | that browser |

To add a template to the project, put a file in `client/src/themes/`; the file name (without
`.json`) is its id. `dark.json` is the standard look and stays first. It only sets the text on buttons, which is dark there; a theme that leaves `on-acc` out gets white.

### The agent's themes folder

The agent (the `easyvisor` service on a node) serves every valid `*.json` file in its themes folder,
set with `-themes` (the service file uses `/var/lib/easyvisor/themes`, made by systemd's
`StateDirectory`). Files can be added two ways:

- In Appearance: load a file, then **Save on this node**. This needs a Proxmox user with
  **Sys.Modify** on `/`; the agent checks with Proxmox using that person's own login.
- Over SSH: copy a file into the folder. The name must be lower-case letters, digits and dashes
  (`my-theme.json`). Invalid files are skipped, not served.

API, for scripts: `GET /easyvisor/v1/themes` lists them (no login needed: themes are only colours);
`PUT` and `DELETE /easyvisor/v1/themes/{id}` save and remove one, and need the `PVEAuthCookie`
cookie, a `CSRFPreventionToken` header and Sys.Modify.
