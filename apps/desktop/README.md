# beleglint desktop

Check and create e-invoices on your own computer. Built with Electron, React and [shadcn/ui](https://ui.shadcn.com)
(preset `b27I2tlI`).

- **Check:** drop XML files, ZUGFeRD or Factur-X PDFs, or folders. A valid XML invoice can be saved as a ZUGFeRD PDF; if
  converting it from UBL changes something, the app says so first. Every invoice can also be read and printed as a page,
  and the results of all files saved as CSV.
- **Create:** fill in an XRechnung. It is only saved once it passes the official rules, as XML or as a ZUGFeRD PDF. The
  pages of the PDF are drawn, or come from a PDF of your own. Drawn pages have one of two layouts, with your logo, accent
  colour and footer text and a preview, which is marked as a draft and has no invoice inside. These settings are kept in `design.json` in the data folder of the app.
- **Assistants:** a local MCP server, off until you turn it on.

## Install

Download the file for your system from the newest `desktop-v…` [release](https://github.com/strackfeldt/beleglint/releases?q=desktop-v).
The app is not signed for Windows, which warns when you first open it. So does macOS up to version 0.4.0.

It asks GitHub for a new version at the start and every six hours; nothing else is sent.

- **Windows, Linux (AppImage), macOS after 0.4.0:** the update is downloaded and installed when you quit, or at once with the button in the header.
- **macOS up to 0.4.0:** the button opens the download page. Later versions do so only if macOS refuses the update, for example
  because the app was opened from the disk image instead of the Applications folder.

## Develop

```sh
pnpm --filter beleglint build            # once, and after changes to packages/core
pnpm --filter @beleglint/desktop dev
pnpm --filter @beleglint/desktop test
pnpm --filter @beleglint/desktop package # installer for this system, unsigned, in release/
```

`beleglint` runs in a process of its own (`src/main/engine.ts`), so checking never blocks the window. The window
itself has no access to Node; `src/shared/types.ts` lists all it can ask for.

Releases are automatic, see [CONTRIBUTING.md](../../CONTRIBUTING.md#releases).

## MCP server

It speaks Streamable HTTP on `127.0.0.1`, needs the token shown in the app, and refuses requests from web pages.

| Tool | |
| --- | --- |
| `check_invoice` | Checks a file (`.xml`, `.pdf`) or XML text |
| `create_invoice` | Creates an invoice; `saveTo` writes a new `.xml` file and never replaces one |
| `create_pdf` | Makes a ZUGFeRD PDF from a valid `.xml` invoice, with drawn pages or those of a `.pdf`; writes a new file and never replaces one. If converting changes something, it saves nothing until the user agrees |
| `open_draft` | Offers a draft, complete or not, in the Create tab |

The Assistants tab has the command for Claude Code and the settings for other clients. Clients that only start
programs (stdio) need a bridge.
