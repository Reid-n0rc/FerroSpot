#!/bin/sh
# Capture the web UI into img/screenshots/ for review and feedback.
# Starts the given image in simulator mode (examples/simulator.toml, FSP_SIMULATOR=1,
# 4x speed) and waits for simulated calls, then captures every page
# in PAGES at desktop and phone size with the headless Chromium binary baked
# into the pinned Playwright image (no live npm/npx downloads).
# Usage: scripts/screenshots.sh <image> [port]
# Env: ENGINE=docker|podman (default: docker if present, else podman)
# Refresh the screenshots in every PR that changes the UI (see docs/methodology.md).
set -eu

if [ "$#" -lt 1 ]; then
	echo "Usage: $0 <image> [port]" >&2
	exit 2
fi

image=$1
port=${2:-18080}
case "$port" in
	'' | 0* | *[!0-9]*)
		echo "FAIL: port must be an integer in 1..65535 (got: $port)" >&2
		exit 2
		;;
esac
if [ "$port" -lt 1 ] || [ "$port" -gt 65535 ]; then
	echo "FAIL: port must be in 1..65535 (got: $port)" >&2
	exit 2
fi

mqtt_port=${MQTT_PORT:-18830}
case "$mqtt_port" in
	'' | 0* | *[!0-9]*)
		echo "FAIL: MQTT_PORT must be an integer in 1..65535 (got: $mqtt_port)" >&2
		exit 2
		;;
esac
if [ "$mqtt_port" -lt 1 ] || [ "$mqtt_port" -gt 65535 ]; then
	echo "FAIL: MQTT_PORT must be in 1..65535 (got: $mqtt_port)" >&2
	exit 2
fi

engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
playwright=mcr.microsoft.com/playwright:v1.66.0-noble@sha256:53d5d5e3cd8179ce4918b00797931f5bc2c4ea4963349bef423e6d43628308e9
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/img/screenshots"
name="fsp-shots-$$"
cfg=$(mktemp -d)

uid=$(id -u)
gid=$(id -g)
if [ "$uid" -eq 0 ]; then
	run_user=pwuser
else
	run_user="${uid}:${gid}"
fi

cleanup() {
	"$engine" rm -f "$name" >/dev/null 2>&1 || true
	rm -rf "$cfg"
}
trap cleanup EXIT

# Page name and path. Add a line per new page.
PAGES="dashboard /"

cp "$root/examples/simulator.toml" "$cfg/ferrospot.toml"
chmod 755 "$cfg"
chmod 644 "$cfg/ferrospot.toml"

"$engine" run -d --name "$name" --network host \
	-e FSP_LISTEN="127.0.0.1:${port}" -e FSP_MQTT_PORT="${mqtt_port}" \
	-e FSP_SIMULATOR=1 -e FSP_SIM_SPEED=4 -e FSP_SIM_SEED="${FSP_SIM_SEED:-7}" \
	-v "$cfg:/config:ro" "$image" >/dev/null

i=0
until curl -fsS "http://127.0.0.1:${port}/api/v1/health" >/dev/null 2>&1; do
	i=$((i + 1))
	[ "$i" -lt 30 ] || {
		echo "FAIL: API did not answer on port ${port}" >&2
		exit 1
	}
	sleep 1
done

# Let the simulator fill the last-heard list (at least 8 calls).
i=0
until [ "$(curl -fsS "http://127.0.0.1:${port}/api/v1/status" 2>/dev/null | grep -o '"state":' | wc -l)" -ge 8 ]; do
	i=$((i + 1))
	[ "$i" -lt 90 ] || {
		echo "FAIL: simulator produced fewer than 8 calls in 90 s" >&2
		exit 1
	}
	sleep 1
done

mkdir -p "$out"
# Single-quoted helper script receives port, path, and page as positional args
# ($1, $2, $3) and drives the preinstalled Chromium binary over CDP with Node.
# shellcheck disable=SC2016
capture_sh='
set -eu
port=$1
path=$2
page=$3
chrome=""
for c in /ms-playwright/chromium-*/chrome-linux*/chrome; do
	if [ -x "$c" ]; then
		chrome=$c
		break
	fi
done
if [ -z "$chrome" ]; then
	echo "FAIL: preinstalled Chromium binary not found under /ms-playwright" >&2
	exit 1
fi
exec node -e "
const { spawn } = require(\"node:child_process\");
const fs = require(\"node:fs\");

const [chromeBin, port, urlPath, pageName] = process.argv.slice(1);
const url = \"http://127.0.0.1:\" + port + urlPath;
const profiles = [
  { suffix: \"desktop\", width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
  { suffix: \"mobile\", width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true },
];

async function main() {
  const chrome = spawn(chromeBin, [
    \"--headless=new\",
    \"--no-sandbox\",
    \"--disable-gpu\",
    \"--disable-dev-shm-usage\",
    \"--hide-scrollbars\",
    \"--user-data-dir=/tmp/chrome-profile\",
    \"--remote-debugging-port=0\",
    \"about:blank\",
  ], { stdio: [\"ignore\", \"ignore\", \"pipe\"] });

  try {
    const debugPort = await new Promise((resolve, reject) => {
      let buf = \"\";
      const timer = setTimeout(() => reject(new Error(\"Timed out waiting for Chromium DevTools\")), 30000);
      chrome.on(\"exit\", (code) => {
        clearTimeout(timer);
        reject(new Error(\"Chromium exited early with code \" + code + \": \" + buf));
      });
      chrome.stderr.on(\"data\", (chunk) => {
        buf += chunk.toString(\"utf8\");
        const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
    });

    const targets = await (await fetch(\"http://127.0.0.1:\" + debugPort + \"/json/list\")).json();
    const target = targets.find((t) => t.type === \"page\" && t.webSocketDebuggerUrl);
    if (!target) throw new Error(\"No DevTools page target found\");

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener(\"open\", resolve, { once: true });
      ws.addEventListener(\"error\", reject, { once: true });
    });

    let nextId = 1;
    const pending = new Map();
    const listeners = new Map();
    ws.addEventListener(\"message\", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        const fns = listeners.get(msg.method);
        listeners.delete(msg.method);
        for (const fn of fns) fn(msg.params);
      }
    });

    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const onceEvent = (method, timeoutMs) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(\"Timed out waiting for \" + method)), timeoutMs);
      const list = listeners.get(method) || [];
      list.push((params) => { clearTimeout(timer); resolve(params); });
      listeners.set(method, list);
    });

    await send(\"Page.enable\");
    for (const p of profiles) {
      await send(\"Emulation.setDeviceMetricsOverride\", {
        width: p.width,
        height: p.height,
        deviceScaleFactor: p.deviceScaleFactor,
        mobile: p.mobile,
      });
      const loaded = onceEvent(\"Page.loadEventFired\", 30000);
      await send(\"Page.navigate\", { url });
      await loaded;
      await new Promise((r) => setTimeout(r, 1500));
      const { data } = await send(\"Page.captureScreenshot\", { format: \"png\" });
      fs.writeFileSync(\"/out/\" + pageName + \"-\" + p.suffix + \".png\", Buffer.from(data, \"base64\"));
    }
    ws.close();
  } finally {
    chrome.kill(\"SIGTERM\");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
" "$chrome" "$port" "$path" "$page"
'

echo "$PAGES" | while read -r page path; do
	[ -n "$page" ] || continue
	"$engine" run --rm --network host --shm-size=1g --init \
		--user "$run_user" \
		--cap-drop=ALL --security-opt=no-new-privileges:true \
		-e HOME=/tmp -e XDG_CONFIG_HOME=/tmp -e XDG_CACHE_HOME=/tmp \
		-v "$out:/out" "$playwright" sh -c "$capture_sh" _ "$port" "$path" "$page"
	echo "ok: ${page} (${path})"
done

rev=$(git -C "$root" rev-parse --short HEAD 2>/dev/null || echo unknown)
printf '%s\n' "Captured $(date -u +%Y-%m-%dT%H:%MZ) from image \`$image\` at commit \`$rev\`." >"$out/CAPTURED.md"
echo "screenshots in $out"
