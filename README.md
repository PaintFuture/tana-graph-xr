# Tana Graph XR

WebXR (three.js) view of a Tana knowledge graph, developed with the PICO 4 Ultra in mind.
Current state: a headset test page. It loads a Tana JSON export, counts nodes and shows them on a panel in passthrough or VR.

Your export is read in the browser and stored only on your device. The page's content security policy blocks requests to other sites.
Never commit an export to this repository (`*.json` is ignored).

## Use
Open the GitHub Pages site on the headset, pick your export, press **Enter passthrough**.

## Develop
No build step. Serve the folder with any static server and open `http://localhost:<port>`.

three.js is vendored in `vendor/` under its MIT license.
