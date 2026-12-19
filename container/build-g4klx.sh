#!/bin/sh
# Cross-compile the pinned G4KLX programs inside the Dockerfile `g4klx` stage.
# Usage: build-g4klx.sh <src-dir> <out-dir>
# Env: MMDVMHOST_REF, DMRGATEWAY_REF, YSFCLIENTS_REF, MMDVM_DISPLAY_REF =
#      submodule commits (the build context has no .git, so upstream's
#      git-describe step can't run).
# The script's own directory holds oled/ (the i2c-dev shim for ArduiPi_OLED).
set -eu

src=$1
out=$2
here=$(cd -- "$(dirname -- "$0")" && pwd)

wrap_dir=$(mktemp -d)
cleanup() { rm -rf -- "$wrap_dir"; }
trap cleanup EXIT

# Probe -fstack-clash-protection on the target architecture (supported on amd64
# and arm64; LLVM's 32-bit ARM backend may not implement stack probing).
stack_clash=""
printf 'int f(int n) { char buf[4096]; buf[0] = (char)n; return buf[0]; }\n' >"$wrap_dir/probe.c"
if xx-clang -O2 -c -fstack-clash-protection -Werror "$wrap_dir/probe.c" -o "$wrap_dir/probe.o" 2>/dev/null; then
	stack_clash="-fstack-clash-protection"
fi
rm -f -- "$wrap_dir/probe.c" "$wrap_dir/probe.o"

# Wrap xx-clang / xx-clang++ so hardening flags apply consistently across all
# upstream Makefiles (DMRGateway and YSFGateway link via $(CFLAGS) and ignore
# $(LDFLAGS)).
make_wrapper() {
	compiler=$1
	compiler_bin=$(command -v "$compiler")
	target="$wrap_dir/$compiler"
	cat >"$target" <<EOF
#!/bin/sh
set -eu
is_compile=0
for arg in "\$@"; do
	if [ "\$arg" = "-c" ]; then
		is_compile=1
		break
	fi
done
if [ "\$is_compile" -eq 1 ]; then
	exec "$compiler_bin" -D_FORTIFY_SOURCE=2 -fstack-protector-strong ${stack_clash} -fPIE -Wformat -Werror=format-security "\$@"
else
	exec "$compiler_bin" -pie -Wl,-z,relro,-z,now -Wl,-z,noexecstack "\$@"
fi
EOF
	chmod 0755 "$target"
}

make_wrapper xx-clang
make_wrapper xx-clang++

validate_ref() {
	ref=$1
	dir=$2
	case "$ref" in
	unknown) ;;
	'' | *[!0-9a-fA-F]*)
		echo "build-g4klx.sh: invalid git ref '$ref' for $dir" >&2
		exit 1
		;;
	esac
}

verify_hardening() {
	bin_path=$1
	bin_name=$(basename -- "$bin_path")
	llvm-readelf -h "$bin_path" | grep -Eq '^[[:space:]]*Type:[[:space:]]+DYN([[:space:]]|$)' || {
		echo "build-g4klx.sh: $bin_name is not PIE (expected ELF Type: DYN)" >&2
		exit 1
	}
	llvm-readelf -l "$bin_path" | grep -Eq '^[[:space:]]*GNU_RELRO[[:space:]]' || {
		echo "build-g4klx.sh: $bin_name missing GNU_RELRO" >&2
		exit 1
	}
	llvm-readelf -d "$bin_path" | grep -Eq '(BIND_NOW|\(FLAGS_1\).*[[:space:]]NOW([[:space:]]|$))' || {
		echo "build-g4klx.sh: $bin_name missing BIND_NOW (Full RELRO)" >&2
		exit 1
	}
	llvm-readelf -l "$bin_path" | awk '
		$1 == "GNU_STACK" {
			found = 1
			for (i = 7; i < NF; i++) {
				if ($i ~ /E/) {
					bad = 1
					exit 1
				}
			}
		}
		END {
			if (bad || !found) exit 1
		}
	' || {
		echo "build-g4klx.sh: $bin_name missing or executable GNU_STACK" >&2
		exit 1
	}
	llvm-readelf --dyn-syms "$bin_path" | grep -q '__stack_chk_fail' || {
		echo "build-g4klx.sh: $bin_name missing __stack_chk_fail (stack protector)" >&2
		exit 1
	}
	if llvm-readelf -S "$bin_path" | grep -q '\.debug_info'; then
		echo "build-g4klx.sh: $bin_name still contains .debug_info (not stripped)" >&2
		exit 1
	fi
}

# build <dir> <ref> <binary> [make arguments...]
build() {
	dir=$1 ref=$2 bin=$3
	shift 3
	validate_ref "$ref" "$dir"
	printf 'const char *gitversion = "%s";\n' "$ref" >"$src/$dir/GitVersion.h"
	# -o GitVersion.h: keep our header; upstream regenerates it as all zeros.
	make -C "$src/$dir" -j"$(nproc)" -o GitVersion.h \
		CC="$wrap_dir/xx-clang" CXX="$wrap_dir/xx-clang++" "$@"
	xx-verify "$src/$dir/$bin"
	installed="$out/usr/local/bin/$bin"
	install -D -m 0755 "$src/$dir/$bin" "$installed"
	llvm-strip --strip-unneeded "$installed"
	verify_hardening "$installed"
}

build MMDVMHost "${MMDVMHOST_REF:-unknown}" MMDVM-Host
build DMRGateway "${DMRGATEWAY_REF:-unknown}" DMRGateway
build YSFClients/YSFGateway "${YSFCLIENTS_REF:-unknown}" YSFGateway

# YSFGateway's FCS room list, from the same pinned YSFClients commit (#142):
# WiRES-X lists the FCS rooms by name from it. YSFGateway skips a missing
# file without a word, so the build fails here instead when it is missing or
# holds no rooms. The renderer points `[FCS Network] Rooms` at this path.
rooms=$src/YSFClients/YSFGateway/FCSRooms.txt
count=$(grep -c '^FCS[0-9][0-9][0-9][0-9][0-9];' "$rooms" || true)
if [ "${count:-0}" -lt 100 ]; then
	echo "build-g4klx.sh: $rooms missing or has only ${count:-0} FCS rooms" >&2
	exit 1
fi
install -D -m 0644 "$rooms" "$out/usr/local/share/ysfgateway/FCSRooms.txt"
echo "build-g4klx.sh: FCSRooms.txt with $count FCS rooms"

# ArduiPi_OLED (the OLED driver MMDVM-Display uses), as a static library.
# Its own bcm2835.c maps /dev/mem, which needs root; FerroSpot's shim does the
# same over /dev/i2c-N instead (decision 28). Upstream's Makefile also forces
# ARMv6 flags, so its two files and the shim are compiled here.
oled=$src/ArduiPi_OLED
oled_build=$wrap_dir/oled
mkdir -p "$oled_build"
for f in ArduiPi_OLED Adafruit_GFX; do
	"$wrap_dir/xx-clang++" -O2 -Wall -Wno-unused-variable -fno-rtti -I"$oled" -c "$oled/$f.cpp" -o "$oled_build/$f.o"
done
"$wrap_dir/xx-clang" -O2 -Wall -Wextra -Werror -I"$oled" -c "$here/oled/bcm2835-i2cdev.c" -o "$oled_build/bcm2835-i2cdev.o"
llvm-ar rcs "$oled_build/libArduiPi_OLED.a" "$oled_build"/*.o

# MMDVM-Display with the OLED driver. The framebuffer renderer is left out
# (about 216 KB on armhf): FerroSpot doesn't offer that display type yet.
# CFLAGS replaces upstream's, so it repeats -std=c++11 -pthread -MMD.
build MMDVM-Display "${MMDVM_DISPLAY_REF:-unknown}" MMDVM-Display MMDVM-Display \
	CFLAGS="-O2 -Wall -std=c++11 -MMD -MD -pthread -DUSE_OLED -DNO_FRAMEBUFFER -I$oled" \
	LDFLAGS="" LIBS="$oled_build/libArduiPi_OLED.a -lpthread -lutil -lmosquitto"
