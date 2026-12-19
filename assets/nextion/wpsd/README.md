# WPSD Nextion screens

These are the WPSD project's Nextion screens, shipped unchanged so that a
FerroSpot hotspot can drive a Nextion display without a trip to another
project (decision 28 allows the screens; decision 43 covers how FerroSpot
drives them). FerroSpot uses no WPSD code; only these screen files.

| | |
|---|---|
| Source | <https://repo.w0chp.net/WPSD-Dev/WPSD_Nextion> |
| Commit | `b82d8bdc92a341bd6b44d97f4ca1821cc1218ecb` ("Update date fields", 2024-02-28), the upstream `HEAD` when vendored |
| Licence | GNU General Public License 3.0, [`LICENSE`](LICENSE) (FerroSpot is GPL-3.0-or-later) |
| Checksums | [`SHA256SUMS`](SHA256SUMS) (`sha256sum -c SHA256SUMS` in this directory) |

`TFT/` holds the compiled screens you flash; `HMI/` holds their source, the
Nextion Editor projects they were compiled from (Windows-only editor; the
formats are closed and have no command-line compiler). The upstream README is
kept as [`UPSTREAM-README.md`](UPSTREAM-README.md), next to its field
documentation [`Nextion_Field_Use.md`](Nextion_Field_Use.md) and the editor
test scripts [`Test_Scripts.md`](Test_Scripts.md). Which field FerroSpot fills
from where is in [docs/nextion.md](../../../docs/nextion.md).

## Credits

- The WPSD project (W0CHP and contributors) and the screens' authors in the
  upstream history: Lee Bussy AA0NT (lbussy), kc1awv.
- **FLAGCODE** (the country flag and name from the caller's callsign prefix,
  built into the screens) by Rob van Rheenen, **PD0DIB**.
- **Field documentation** (`Nextion_Field_Use.md`) first compiled by Jason
  **KE7FNS**, with information from Rob **PD0DIB**.
- The status codes and field names follow MMDVMHost's Nextion code (Jonathan
  Naylor G4KLX) and ON7LDS's NextionDriver (Lieven De Samblanx ON7LDS), which
  MMDVM-Display's screen layout 3 reproduces.

## Which file fits which screen

The model number is printed on the back of the display. Use the file whose
name starts with it; a file for another model is refused by the screen or
shows a wrong picture.

| Screen | Size, pixels | File | Baud rate |
|---|---|---|---|
| NX4832K035 (Enhanced) | 3.5", 480x320 | `TFT/NX4832K035_WPSD_3.5_Nextion.tft` | 9600 |
| NX4827K043 (Enhanced) | 4.3", 480x272 | `TFT/NX4827K043_WPSD_4.3_Nextion.tft` | 9600 |
| NX8048K050 (Enhanced) | 5.0", 800x480 | `TFT/NX8048K050_WPSD_5.0_Nextion.tft` | 9600 |
| NX8048K050 (Enhanced) | 5.0", 800x480 | `TFT/NX8048K050_WPSD_5.0_Nextion_HighSpeed.tft` | 115200 |

A screen on the modem's Nextion header (`[display] port = "modem"`) talks at
the modem firmware's fixed rate, 9600 baud, so use a 9600 file there. The
HighSpeed file is for a 5" screen on its own USB serial adapter with
`port = "/dev/ttyUSB0"` and `speed = 115200`. The "Basic" (NX...T...) and
"Intelligent" (NX...P...) series and TJC-branded screens are different
hardware: these files don't fit them.

## Flashing from a microSD card

FerroSpot doesn't flash screens over the serial line; use a microSD card on
your computer:

1. Take a microSD card of 32 GB or less, formatted FAT32 (one partition).
2. Copy the one `.tft` file for your model onto it, at the top level. It must
   be the only `.tft` file on the card, or the screen refuses to update.
3. Power the screen off (unplug the hotspot), then put the card in the
   screen's microSD slot.
4. Power it on from a clean 5 V supply that gives enough current (the
   hotspot's own header is fine for the 3.5"; larger screens may need more).
   The screen shows a progress bar while it copies the file; that takes a few
   minutes. Don't power it off meanwhile.
5. When it reports that the update succeeded, power it off and take the card
   out.
6. Power it on again. It shows the WPSD start-up page until FerroSpot sends
   data.

Then turn it on in FerroSpot (see [docs/nextion.md](../../../docs/nextion.md)):

```toml
[display]
type = "nextion"          # port = "modem", screen_layout = 3 by default
```
