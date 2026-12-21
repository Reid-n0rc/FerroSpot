// What FerroSpot ships or uses besides its npm and Rust packages, for the
// Attributions page (#259). The package lists are generated at build time
// (scripts/third-party-notices.mjs); this list is kept by hand. Keep it in
// step with README "License", docs/hostfiles.md and the Dockerfile.

export interface Component {
  name: string
  /** SPDX identifier or the terms' name. */
  license: string
  /** What it is and how FerroSpot uses it. */
  what: string
  /** Credit the authors ask for, if any. */
  credit?: string
  url?: string
}

export const COMPONENTS: readonly Component[] = [
  {
    name: 'MMDVM-Host',
    license: 'GPL-2.0-or-later',
    what: 'Drives the modem and the digital modes. Built from the commit pinned under upstream/.',
    credit: 'Jonathan Naylor, G4KLX, and contributors.',
    url: 'https://github.com/g4klx/MMDVMHost',
  },
  {
    name: 'DMRGateway',
    license: 'GPL-2.0-or-later',
    what: 'Connects DMR to its networks.',
    credit: 'Jonathan Naylor, G4KLX, and contributors.',
    url: 'https://github.com/g4klx/DMRGateway',
  },
  {
    name: 'YSFGateway (YSFClients)',
    license: 'GPL-2.0-or-later',
    what: 'Connects System Fusion to its reflectors.',
    credit: 'Jonathan Naylor, G4KLX, and contributors.',
    url: 'https://github.com/g4klx/YSFClients',
  },
  {
    name: 'MMDVM-Display',
    license: 'GPL-2.0-or-later',
    what: 'Drives OLED and Nextion status displays.',
    credit: 'Jonathan Naylor, G4KLX, and contributors.',
    url: 'https://github.com/g4klx/MMDVM-Display',
  },
  {
    name: 'DStarGateway',
    license: 'GPL-2.0-or-later',
    what: 'Connects D-Star to its reflectors. Built without libcurl: FerroSpot writes its host files.',
    credit: 'Geoffrey Merck, F4FXL / KC3FRA, porting the ircDDBGateway of Jonathan Naylor, G4KLX.',
    url: 'https://github.com/F4FXL/DStarGateway',
  },
  {
    name: 'm17-gateway',
    license: 'Apache-2.0',
    what: 'Runs M17 on the SX1255 radio shield. Built from the commit pinned under upstream/, with its voice clips.',
    credit: 'Jim Ancona, N1ADJ, and contributors.',
    url: 'https://github.com/jancona/m17',
  },
  {
    name: 'ArduiPi_OLED',
    license: 'BSD-3-Clause',
    what: "The OLED driver MMDVM-Display uses, with Adafruit's graphics library.",
    credit: 'Charles-Henri Hallard; Adafruit Industries.',
    url: 'https://github.com/hallard/ArduiPi_OLED',
  },
  {
    name: 'WPSD Nextion screens',
    license: 'GPL-3.0',
    what: 'The Nextion screen files shipped in assets/nextion/wpsd/, unchanged.',
    credit:
      'The WPSD project (W0CHP and contributors), Lee Bussy AA0NT, kc1awv; FLAGCODE by Rob van Rheenen PD0DIB; ' +
      'field documentation by Jason KE7FNS.',
    url: 'https://repo.w0chp.net/WPSD-Dev/WPSD_Nextion',
  },
  {
    name: 'Space Grotesk',
    license: 'OFL-1.1',
    what: 'The typeface of the FerroSpot wordmark, outlined in the logo files (no font is shipped).',
    credit: 'Florian Karsten and the Space Grotesk project authors.',
    url: 'https://github.com/floriankarsten/space-grotesk',
  },
  {
    name: 's6-overlay',
    license: 'ISC',
    what: 'Starts and supervises the services in the container.',
    credit: 'Laurent Bercot (skarnet) and the just-containers authors.',
    url: 'https://github.com/just-containers/s6-overlay',
  },
  {
    name: 'Eclipse Mosquitto',
    license: 'EPL-2.0 OR EDL-1.0',
    what: 'The embedded MQTT broker the services report through (the Debian package).',
    url: 'https://mosquitto.org/',
  },
  {
    name: 'Debian',
    license: 'Various free licences',
    what: 'The container image is built on Debian; each package lists its licence in /usr/share/doc/<package>/copyright.',
    url: 'https://www.debian.org/',
  },
  {
    name: 'DVRef reflector data',
    license: 'CC BY 4.0',
    what: 'Reflector and network lists, reformatted by FerroSpot. Use of the DVRef API follows its acceptable use policy.',
    credit: 'Reflector data provided by DVRef, https://dvref.com/.',
    url: 'https://dvref.com/',
  },
  {
    name: 'RadioID.net callsign data',
    license: 'RadioID API and Data Use Policy',
    what:
      'Callsigns, names and locations of DMR callers. Each hotspot downloads its own copy for its own use; ' +
      'FerroSpot does not redistribute it.',
    credit: 'Callsign data from RadioID.net.',
    url: 'https://radioid.net/api_use_policy',
  },
  {
    name: 'Mallard quack recording',
    license: 'CC0-1.0',
    what:
      "The rusty duck's quack (#369): one hen quack cut from \"Mallard Duck Quack Flying Away.wav\" by WavJunction.com " +
      'on Freesound, trimmed to 0.36 s, faded in and out, normalised and encoded as a 3 KB MP3. Public domain; no credit required.',
    url: 'https://freesound.org/people/WavJunction.com/sounds/456770/',
  },
]
