# Screenshots

This folder is reserved for application screenshots used in the README and docs.

**No screenshots are included yet.** The README links the filenames below; when the images exist, embed them per the README's Screenshots section and the links will render. Do not commit placeholder or stock images here.

## Expected files

| File | What it shows |
|---|---|
| `main-interface.png` | Main canvas — nodes connected, library, activity panel, inspector |
| `workflow-editor.png` | Workflow settings / node configuration inspector |
| `agent-execution.png` | Live run — activity panel with per-node status and outputs |
| `approval-dialog.png` | Approval node dialog with an answer form |

## Replacement steps

1. Run `npm run dev` (or the packaged app) and capture the screens.
2. Export each screenshot as PNG into this folder with the exact filenames above.
3. In `README.md`'s **Screenshots** section, replace the placeholder table with the four `![caption](docs/images/screenshots/<file>)` embeds.
4. Verify that the images render on GitHub (relative paths from the repo root).
