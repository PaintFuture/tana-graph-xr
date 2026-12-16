#!/usr/bin/env bash
# Serves Tana Graph XR and your latest export over HTTPS from a Linux box (e.g. a Raspberry Pi).
# Two certificate modes:
#   sudo bash install.sh                    DuckDNS name + Let's Encrypt (create the name at duckdns.org first)
#   sudo MODE=selfsigned bash install.sh    Caddy's own certificate; the browser shows a warning
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
for tool in curl git; do command -v "$tool" >/dev/null || { echo "Please install $tool first."; exit 1; }; done

MODE="${MODE:-duckdns}"
[ "$MODE" = duckdns ] || [ "$MODE" = selfsigned ] || { echo "MODE must be duckdns or selfsigned."; exit 1; }
PORT="${PORT:-8443}"
SHARE="${SHARE:-media}"
APP=/opt/tana-graph-xr
REPO=https://github.com/PaintFuture/tana-graph-xr.git

MEDIA="${MEDIA:-$(testparm -s --section-name="$SHARE" --parameter-name=path 2>/dev/null || true)}"
[ -d "$MEDIA" ] || { echo "Folder of Samba share '$SHARE' not found. Run: sudo MEDIA=/path/to/folder bash install.sh"; exit 1; }
RUN_AS="${RUN_AS:-$(stat -c %U "$MEDIA")}"
[ "$RUN_AS" != root ] && [ "$RUN_AS" != UNKNOWN ] || { echo "Choose a normal user that can read $MEDIA: sudo RUN_AS=name bash install.sh"; exit 1; }
if ss -ltn | awk '{print $4}' | grep -q ":$PORT\$" && ! systemctl is-active --quiet tana-graph-xr; then
  echo "Port $PORT is already in use. Run with PORT=<other port>."; exit 1
fi

IP="${IP:-$(ip -4 route get 1.1.1.1 | sed -n 's/.*src \([0-9.]*\).*/\1/p')}"
if [ "$MODE" = duckdns ]; then
  read -rp "DuckDNS name (without .duckdns.org): " NAME
  read -rsp "DuckDNS token: " TOKEN; echo
  [[ "$NAME" =~ ^[a-z0-9-]+$ && "$TOKEN" =~ ^[A-Za-z0-9-]+$ ]] || { echo "Check the name and token."; exit 1; }
fi
read -rsp "Choose a password for the page (user name is 'tana'): " PASSWORD; echo
[ ${#PASSWORD} -ge 4 ] || { echo "The password needs 4+ characters."; exit 1; }

case "$(uname -m)" in
  aarch64) ARCH=arm64 ;;
  armv7l) ARCH='arm&arm=7' ;;
  x86_64) ARCH=amd64 ;;
  *) echo "Unsupported processor: $(uname -m)"; exit 1 ;;
esac
PLUGIN=''
[ "$MODE" = duckdns ] && PLUGIN='&p=github.com/caddy-dns/duckdns'
echo "Downloading Caddy from caddyserver.com..."
curl -fsSL -o /usr/local/bin/caddy-tana "https://caddyserver.com/api/download?os=linux&arch=$ARCH$PLUGIN"
chmod 755 /usr/local/bin/caddy-tana

if [ "$MODE" = duckdns ]; then
  # Point the name at this box. The token goes to curl on stdin so it is not visible in the process list.
  ANSWER=$(printf 'url = "https://www.duckdns.org/update?domains=%s&token=%s&ip=%s"\n' "$NAME" "$TOKEN" "$IP" | curl -fsS -K -)
  [ "$ANSWER" = OK ] || { echo "DuckDNS refused the name or token."; exit 1; }
  SITE="$NAME.duckdns.org:$PORT"
  URL="https://$SITE"
  TLS="tls {
		dns duckdns $TOKEN
	}"
else
  # The site block has to name each address: a bare :$PORT would get no certificate.
  SITE="https://$IP:$PORT, https://$(hostname).local:$PORT, https://localhost:$PORT"
  URL="https://$IP:$PORT"
  TLS="tls internal"
fi

if [ -d "$APP/.git" ]; then git -C "$APP" pull --ff-only; else git clone --depth 1 "$REPO" "$APP"; fi

install -d -o "$RUN_AS" "$MEDIA/tana" "$MEDIA/tana/history"
HASH=$(printf '%s\n' "$PASSWORD" | /usr/local/bin/caddy-tana hash-password)

install -d /etc/tana-graph-xr
cat > /etc/tana-graph-xr/Caddyfile <<CADDY
{
	admin off
	auto_https disable_redirects
	skip_install_trust
	servers {
		# HTTP/3 made the PICO browser fail with ERR_SSL_PROTOCOL_ERROR
		protocols h1 h2
	}
}

$SITE {
	$TLS
	basic_auth {
		tana $HASH
	}
	handle /data/latest.json {
		root * "$MEDIA/tana"
		rewrite * /latest.json
		header Cache-Control no-cache
		file_server
	}
	handle {
		root * $APP
		file_server {
			hide .git server
		}
	}
}
CADDY
chown "$RUN_AS" /etc/tana-graph-xr/Caddyfile
chmod 600 /etc/tana-graph-xr/Caddyfile

install -d -o "$RUN_AS" /var/lib/tana-graph-xr
cat > /etc/systemd/system/tana-graph-xr.service <<UNIT
[Unit]
Description=Tana Graph XR web server
After=network-online.target
Wants=network-online.target

[Service]
User=$RUN_AS
Environment=XDG_DATA_HOME=/var/lib/tana-graph-xr XDG_CONFIG_HOME=/var/lib/tana-graph-xr
ExecStart=/usr/local/bin/caddy-tana run --config /etc/tana-graph-xr/Caddyfile
Restart=on-failure

[Install]
WantedBy=multi-user.target
UNIT

# Keep one dated copy of each new export for historical comparison.
cat > /etc/cron.daily/tana-graph-xr <<CRON
#!/bin/sh
f="$MEDIA/tana/latest.json"
[ -f "\$f" ] && cp -n "\$f" "$MEDIA/tana/history/\$(date -r "\$f" +%F).json"
exit 0
CRON
chmod 755 /etc/cron.daily/tana-graph-xr

systemctl daemon-reload
systemctl enable tana-graph-xr
systemctl restart tana-graph-xr

echo
echo "Done. Put your export at:  \\\\<this box>\\$SHARE\\tana\\latest.json"
echo "Then open on the Pico:     $URL"
if [ "$MODE" = selfsigned ]; then
  echo "Accept the certificate warning, or install this root certificate on the headset:"
  echo "  /var/lib/tana-graph-xr/caddy/pki/authorities/local/root.crt"
else
  echo "The first certificate can take a minute."
fi
echo "Logs: journalctl -u tana-graph-xr -f"
