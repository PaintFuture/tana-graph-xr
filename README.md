# Tana Graph XR

WebXR (three.js) view of a Tana knowledge graph, developed with the PICO 4 Ultra in mind.
Current state: a first galaxy view. Every node is a star, grouped into galaxies by branch; select one to see its child, field and reference links. A timeline view shows the same stars by date. Google Calendar imports are left out, except #person nodes.

Your export is read in the browser and stored only on your device. The page's content security policy blocks requests to other sites.
Never commit an export to this repository (`*.json` is ignored).

## Use
Open the GitHub Pages site on the headset, pick your export, press **Enter passthrough**.

## Develop
No build step. Serve the folder with any static server and open `http://localhost:<port>`.

three.js is vendored in `vendor/` under its MIT license.

## Self-host with automatic loading
On a Linux box that shares a folder with Samba, `server/install.sh` serves the app over HTTPS on your home network
and the app loads `tana/latest.json` from that share by itself.

There are two certificate modes.

**Self-signed (no account needed):** run `sudo MODE=selfsigned bash install.sh`, then open `https://<box-IP>:8443`.
Caddy issues certificates that last 12 hours and renews them itself. Either accept the browser warning on the
headset (it may come back in later sessions) or install the root certificate from
`/var/lib/tana-graph-xr/caddy/pki/authorities/local/root.crt` on the headset. Then continue with step 4.

**DuckDNS (no warning):**

1. Create a free name at duckdns.org and copy the token.
2. On the box: `sudo bash install.sh` (options: `SHARE`, `MEDIA`, `PORT`, `RUN_AS`, `IP`).
3. If your router blocks DNS answers that point into your own network (FRITZ!Box does), add `<name>.duckdns.org`
   to its DNS rebind protection exceptions.
4. Save your export as `tana/latest.json` in the share and open the printed address on the headset.

Update the app later with `sudo git -C /opt/tana-graph-xr pull`.
