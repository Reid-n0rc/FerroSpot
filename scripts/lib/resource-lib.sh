#!/bin/sh
# Pure helpers for scripts/resource-check.sh, scripts/size-check.sh and
# scripts/headless-check.sh: parsing, arithmetic and pattern checks with no
# container engine involved, so scripts/resource-tests.sh can test them on
# fixture input. Source it; it defines functions only.

# conf_get <file> <key>: the value of a flat `key = value` line. The budget and
# baseline files use this TOML subset: no tables, one key per line, `#`
# comments, numbers or double-quoted strings. Exit 1 if the key is missing.
conf_get() {
	awk -v k="$2" '
		/^[[:space:]]*(#|$)/ { next }
		{ sub(/[[:space:]]+#.*$/, "") }
		$1 == k && $2 == "=" {
			v = $3
			for (i = 4; i <= NF; i++) v = v " " $i
			gsub(/^"|"$/, "", v)
			print v
			found = 1
			exit
		}
		END { exit found ? 0 : 1 }' "$1"
}

# conf_keys <file>: every key in a flat file, in order.
conf_keys() {
	awk '/^[[:space:]]*(#|$)/ { next } $2 == "=" { print $1 }' "$1"
}

# kv_get <file> <key>: the second field of the line whose first field is
# <key> (cgroup cpu.stat and memory.stat, /proc/<pid>/status with the colon).
kv_get() {
	awk -v k="$2" '$1 == k || $1 == k ":" { print $2; found = 1; exit } END { exit found ? 0 : 1 }' "$1"
}

# io_write_bytes <io.stat>: bytes written across all devices in a cgroup v2
# io.stat (`<maj:min> rbytes=.. wbytes=..` per line); 0 if the file is empty.
io_write_bytes() {
	awk '{ for (i = 2; i <= NF; i++) if ($i ~ /^wbytes=/) { sub(/^wbytes=/, "", $i); s += $i } }
		END { printf "%.0f\n", s }' "$1"
}

# cpu_percent <usec> <seconds>: CPU time as a percentage of one core.
cpu_percent() {
	awk -v u="$1" -v s="$2" 'BEGIN { if (s <= 0) exit 1; printf "%.2f\n", u / (s * 10000) }'
}

# mib <bytes>: bytes as MiB with one decimal.
mib() {
	awk -v b="$1" 'BEGIN { printf "%.1f\n", b / 1048576 }'
}

# kib <bytes>: bytes as KiB with one decimal.
kib() {
	awk -v b="$1" 'BEGIN { printf "%.1f\n", b / 1024 }'
}

# scale <value> <from_seconds> <to_seconds>: linear extrapolation of a
# quantity measured over <from_seconds> to <to_seconds>, rounded.
scale() {
	awk -v v="$1" -v f="$2" -v t="$3" 'BEGIN { if (f <= 0) exit 1; printf "%.0f\n", v * t / f }'
}

# within <measured> <budget>: exit 0 if measured <= budget (numbers, any
# precision). A budget of "none" or "" always passes.
within() {
	case $2 in
	'' | none) return 0 ;;
	esac
	awk -v m="$1" -v b="$2" 'BEGIN { exit (m + 0 <= b + 0) ? 0 : 1 }'
}

# growth_percent <measured> <baseline>: signed growth over the baseline, one
# decimal. Exit 1 if the baseline isn't a positive number.
growth_percent() {
	awk -v m="$1" -v b="$2" 'BEGIN { if (b + 0 <= 0) exit 1; printf "%.1f\n", (m - b) * 100 / b }'
}

# ratchet_ok <measured> <baseline> <max_growth_percent>: exit 0 unless the
# measured value is more than <max_growth_percent> over the baseline.
ratchet_ok() {
	awk -v m="$1" -v b="$2" -v p="$3" 'BEGIN { exit (m <= b * (1 + p / 100)) ? 0 : 1 }'
}

# leak_growth <samples> <warmup>: memory samples (one number per line, in
# time order). Skips the first <warmup> samples, then prints the mean of the
# last quarter minus the mean of the first quarter of the rest. Exit 1 if
# fewer than 8 samples remain (too few to tell growth from noise).
leak_growth() {
	awk -v w="$2" '
		NR > w && $1 ~ /^[0-9]+$/ { s[n++] = $1 }
		END {
			if (n < 8) exit 1
			q = int(n / 4)
			for (i = 0; i < q; i++) { a += s[i]; z += s[n - q + i] }
			printf "%.0f\n", (z - a) / q
		}' "$1"
}

# cpu_by_process <before> <after> <hz> <seconds>: from two dumps of
# `<pid> (<comm>) <ticks>` lines, the CPU each program used in between, as
# `<comm> <percent of one core>`, busiest first. Processes are matched by pid
# and comm (a reused pid doesn't count); programs that used nothing are left out.
cpu_by_process() {
	awk -v hz="$3" -v s="$4" '
		FNR == NR { t0[$1 " " $2] = $3; next }
		($1 " " $2) in t0 {
			d = $3 - t0[$1 " " $2]
			c = $2
			gsub(/^\(|\)$/, "", c)
			use[c] += d
		}
		END { for (c in use) if (use[c] > 0) printf "%s %.2f\n", c, use[c] * 100 / hz / s }' "$1" "$2" |
		LC_ALL=C sort -k2,2nr -k1,1
}

# max_of <file>: the largest number in a one-per-line file.
max_of() {
	awk '$1 ~ /^[0-9]+$/ && ($1 + 0 > m + 0 || !seen) { m = $1; seen = 1 } END { if (!seen) exit 1; print m }' "$1"
}

# --- Headless checks (NFR-1: the Pi runs without display, keyboard or browser)

# Debian package names that mean a display, GUI, browser, console keyboard,
# font or sound stack. Extended regular expressions matched against the whole
# package name.
# shellcheck disable=SC2034 # used by the scripts that source this file
HEADLESS_PKG_DENY='^(xserver-.*|xorg.*|x11-.*|xauth|xinit|xterm|libx11-.*|libxcb.*|libxext.*|libxrender.*|libxrandr.*|libxi[0-9].*|libxft.*|libxau[0-9].*|libxdmcp.*|libxkb.*|libxfixes.*|libxcursor.*|libxinerama.*|libxss.*|libxtst.*|libxshmfence.*|.*wayland.*|weston.*|xwayland|libgtk.*|gtk.*|libgdk.*|libqt.*|qt[0-9].*|qml.*|libkf[56].*|libcairo.*|libpango.*|libpixman.*|libatk.*|at-spi.*|chromium.*|firefox.*|epiphany.*|.*webkit.*|libwpe.*|cog|surf|midori|qutebrowser|lynx.*|links2?|w3m.*|libdrm.*|libgbm.*|mesa-.*|libgl1.*|libglx.*|libegl.*|libgles.*|libvulkan.*|libsdl.*|directfb.*|libdirectfb.*|fbset|fbi|fbterm|kmscube|plymouth.*|fonts-.*|xfonts-.*|fontconfig.*|libfontconfig.*|libfreetype.*|alsa-.*|libasound.*|pulseaudio.*|libpulse.*|pipewire.*|libpipewire.*|wireplumber|jackd.*|libjack.*|kbd|console-setup.*|keyboard-configuration|dbus-x11|xdg-.*|libnotify.*|lightdm.*|gdm3|sddm)$'

# File paths that mean the same, for anything not installed with dpkg
# (copied binaries, bundled libraries). Matched against the full path.
# shellcheck disable=SC2034 # used by the scripts that source this file
HEADLESS_FILE_DENY='^/(etc/X11|usr/share/X11|usr/lib/xorg|usr/share/fonts|usr/share/wayland[^/]*|usr/share/alsa|etc/alsa|usr/share/pipewire|usr/share/pulseaudio|etc/pulse)(/|$)|/dri/|/(Xorg|Xwayland|weston|chromium[^/]*|firefox[^/]*|fbset|fbi|kmscube)$|/lib(X11|xcb|wayland-[a-z]+|gtk-[^/]*|gdk-[^/]*|Qt[0-9][^/]*|asound|pulse[^/]*|pipewire[^/]*|drm|GL|GLX|EGL|GLES[^/]*|gbm|vulkan|SDL[^/]*|freetype|fontconfig|cairo|pango[^/]*)\.so(\.[0-9.]+)?$|\.(ttf|otf|pcf|pcf\.gz|pfb)$'

# allowlist_entries <file> <kind>: the names allowed for <kind> (`pkg` or
# `file`). Lines are `<kind> <name> <reason...>`; `#` starts a comment.
allowlist_entries() {
	awk -v k="$2" '/^[[:space:]]*(#|$)/ { next } $1 == k { print $2 }' "$1"
}

# allowlist_errors <file>: lines that are malformed: an unknown kind or no
# reason. Prints them with their line number; exit 1 if there are any.
allowlist_errors() {
	awk '/^[[:space:]]*(#|$)/ { next }
		($1 != "pkg" && $1 != "file") || NF < 3 { print NR ": " $0; bad = 1 }
		END { exit bad ? 1 : 0 }' "$1"
}

# headless_offenders <list> <deny-regex> <allowlist> <kind>: entries of <list>
# (one per line) that match the deny pattern and aren't allowlisted.
headless_offenders() {
	allowed=$(allowlist_entries "$3" "$4")
	grep -E -- "$2" "$1" | while IFS= read -r entry; do
		printf '%s\n' "$allowed" | grep -qxF -- "$entry" || printf '%s\n' "$entry"
	done
}

# Shell constructs that need a terminal or console: a getty or login on a
# console, terminal control, console devices, a `read` or `select` from the
# service's stdin, or a container command that asks for a TTY.
TTY_SCRIPT_DENY='(^|[^[:alnum:]_-])(a?getty|mingetty|openvt|chvt|fgconsole|setterm|stty|tput)([^[:alnum:]_-]|$)|/dev/(tty|console|pts)|(^|[[:space:];&])(exec[[:space:]]+)?tty([[:space:]]|$)|[[:space:]]-(it|ti)([[:space:]]|$)|(\[|test)[[:space:]]+(![[:space:]]+)?-t([[:space:]]|$)'
TTY_STDIN_READ='(^|[[:space:];&])(read|select)[[:space:]]'

# tty_offenders <file>...: lines of service or helper scripts that need a TTY
# or read the terminal. Comments are ignored. A `read` is fine when the line
# redirects or pipes its input, or when the loop it starts ends with
# `done <`. Quoted strings and here-documents are text, not commands. A line
# ending in `# headless: ok <reason>` is exempt.
tty_offenders() {
	for f in "$@"; do
		deny=$TTY_SCRIPT_DENY rd=$TTY_STDIN_READ LC_ALL=C awk -v f="$f" '
			{ lines[NR] = $0 }
			END {
				deny = ENVIRON["deny"]
				rd = ENVIRON["rd"]
				for (i = 1; i <= NR; i++) {
					l = lines[i]
					# Inside a here-document: data, not commands.
					if (heredoc != "") {
						t = l
						gsub(/^[[:space:]]+|[[:space:]]+$/, "", t)
						if (t == heredoc) heredoc = ""
						continue
					}
					if (l ~ /#[[:space:]]*headless:[[:space:]]*ok[[:space:]]+[^[:space:]]/) continue
					if (i == 1 && l ~ /^#!/) continue
					code = l
					sub(/(^|[[:space:]])#.*$/, "", code)
					if (code ~ /^[[:space:]]*$/) continue
					if ((p = index(code, "<<")) > 0) {
						d = substr(code, p + 2)
						sub(/^-?[[:space:]]*/, "", d)
						gsub(/["\047]/, "", d)
						sub(/[^A-Za-z0-9_].*$/, "", d)
						# `$((x << 2))` is a shift, not a here-document.
						heredoc = (d ~ /^[A-Za-z_]/) ? d : ""
					}
					bad = (code ~ deny)
					# Quoted text is a message, not a command.
					bare = code
					gsub(/"[^"]*"/, "\"\"", bare)
					gsub(/\047[^\047]*\047/, "", bare)
					if (!bad && bare ~ rd && bare !~ /[<|]/) {
						bad = 1
						# while read ...; do ... done < file: stdin comes from the file.
						if (code ~ /while[[:space:]]/) {
							for (j = i + 1; j <= NR; j++) {
								if (lines[j] ~ /^[[:space:]]*done([[:space:]]|$)/) {
									if (lines[j] ~ /done[[:space:]]*</) bad = 0
									break
								}
							}
						}
					}
					if (bad) print f ":" i ": " l
				}
			}' "$f"
	done
}

# proc_tty_offenders <dump>: from a dump of the container's processes (lines
# `proc <pid> <tty_nr> <comm>` and `fd <pid> <target>`), the processes that
# have a controlling terminal or hold a terminal or console open.
proc_tty_offenders() {
	awk '$1 == "proc" && $3 != 0 { print "pid " $2 " (" $4 ") has controlling tty " $3 }
		$1 == "fd" && $3 ~ /^\/dev\/(tty|pts\/|console)/ { print "pid " $2 " holds " $3 " open" }' "$1"
}
