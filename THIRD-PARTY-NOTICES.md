# Third-party notices

CS Demo Hub is an independent application. It is not affiliated with HLTV.org, Valve, Steam, or Google. Match information, event and team names, and logos belong to their respective owners. The application retrieves information from HLTV on the user's device and links back to each original match page.

Runtime components include Electron (MIT), electron-updater (MIT), React / React DOM (MIT), Playwright Core (Apache-2.0), Cheerio (MIT), Lucide (ISC), and 7-Zip. Package licenses accompany the installed dependencies. SQLite is in the public domain. The application mark and abstract background plan were drawn specifically for this project; original team and event logos are not replaced or redistributed as application assets.

## 7-Zip

This software includes the complete 7-Zip 26.06 x64 command-line executable and codec DLL extracted from the official MSI, downloaded from https://www.7-zip.org/a/7z2606-x64.msi . The binary pair is retained in resources/7zip with the original license and readme. 7-Zip is Copyright (C) Igor Pavlov and is available at https://www.7-zip.org/ . Source code and license information are available at https://www.7-zip.org/download.html and https://www.7-zip.org/license.txt .

7-Zip is free software with open source. Most of the code is under the GNU LGPL license. Some parts are under the BSD 3-clause License, and there is an unRAR license restriction for some parts. The unRAR restriction prohibits using the unRAR source code to develop a RAR (WinRAR) compatible archiver. The application uses this component only to inspect and extract existing archives. A copy of the upstream license text is included with the binary package.

Installed Chromium/Google Chrome and Steam/Counter-Strike 2 are separately provided software; they are not redistributed with this application.

## Highlight Studio

The local parser uses demoinfocs-golang v6.0.0-rc.2 (MIT). The optional static geometry helper uses ValveResourceFormat 20.1.7467 (MIT). The MCP SDK, ws and Zod are MIT-licensed. See the dependency notices in resources/studio and the package licenses. The source archives for the helper projects are available from their upstream repositories: https://github.com/markus-wa/demoinfocs-golang and https://github.com/ValveResourceFormat/ValveResourceFormat .

The Windows installer does not redistribute the game, Codex, HLAE or FFmpeg. Studio provisions AdvancedFX HLAE 2.193.2 and the Gyan FFmpeg 9.1 essentials build on request. The upstream projects provide source, license information and distribution conditions at https://github.com/advancedfx/advancedfx , https://ffmpeg.org/legal.html and https://www.gyan.dev/ffmpeg/builds/ . Use HLAE only for local offline demo production.
