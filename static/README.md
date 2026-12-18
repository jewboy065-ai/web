# Screen Answer (static)

No server. Open `index.html` over HTTPS (or localhost) in Chrome/Edge 116+, paste your API keys under "API keys", share a window, and float the answer panel.
Keys are stored in this browser's localStorage and sent only to each provider.

Deploy: Render > New > Static Site, publish directory `static` (or this folder), no build command. Also works on GitHub Pages / Netlify.

Not in this version: reference links (browsers can't fetch other sites) and the shared access code. Anyone who opens the page brings their own keys.
