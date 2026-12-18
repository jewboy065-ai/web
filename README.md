# Screen Answer PiP

Share your screen, pop out a floating always-on-top window, click once. One or more AI models read the screen and answer (A/B/C/D or anything else). With 2+ models they answer independently, you see whether they agree, and if they disagree they see each other's answers and reasoning and re-answer.

- `server.js`: zero-dependency Node server (static files + `/api/answer`). Keys never reach the browser.
- `public/`: index.html, style.css, app.js
- Needs HTTPS (Render gives you this) and Chrome/Edge 116+ for the floating window.

## Using it
- **Scan** (or Space) reads the screen once. **Auto** watches the shared window and scans when the content changes and settles (max 1 call per 8s, 60 per page load).
- ⤢ switches the floating window between compact (small, letter only) and expanded (mode, links, per-model answers).
- **6** hides / shows the panel (works in the floating window too) when it gets in the way.
- **Links**: paste up to 3 public URLs (one per line) as extra reference context; the server fetches the text. Private/internal addresses and redirects are blocked.

## Environment variables (set any 1+ keys; 2+ turns on compare mode)
| Var | Model var (default) |
|---|---|
| `ANTHROPIC_API_KEY` | `ANTHROPIC_MODEL` (claude-sonnet-5-5) |
| `ANTHROPIC_API_KEY_2` | `ANTHROPIC_MODEL_2` (claude-opus-5-5), a second Claude key/model |
| `OPENAI_API_KEY` | `OPENAI_MODEL` (gpt-4o) |
| `GROQ_API_KEY` | `GROQ_MODEL` (qwen/qwen3.8-27b, a vision model; optional `GROQ_REASONING` effort) |
| `GEMINI_API_KEY` | `GEMINI_MODEL` (gemini-3.8-flash; `GEMINI_THINKING` low/medium/high, default low) |

Also: `ACCESS_CODE` (recommended; visitors must enter it), `RATE_PER_MIN` (default 20 per IP), `DEBATE=off` to skip round 2.

## Run locally
    ANTHROPIC_API_KEY=... OPENAI_API_KEY=... ACCESS_CODE=hunter2 node server.js
    # open http://localhost:3000

## Deploy on Render
New > Web Service > this repo. Build command blank, start command `node server.js`, add env vars.

## Static version
`static/` is a no-server copy: keys are entered in the browser. Deploy it as a Render Static Site with publish directory `static`.
