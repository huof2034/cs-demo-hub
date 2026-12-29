# Third-party notices

CS Demo Hub is an independent application. It is not affiliated with HLTV.org, Valve, Steam, or Google. Match information, event and team names, and logos belong to their respective owners. The application retrieves information from HLTV on the user's device and links back to each original match page.

Runtime components include Electron (MIT), electron-updater (MIT), React / React DOM (MIT), Playwright Core (Apache-2.0), Cheerio (MIT), Lucide (ISC), 7-Zip, AdvancedFX HLAE (MIT), and FFmpeg (GPLv3). Package licenses accompany the installed dependencies. SQLite is in the public domain. The application mark and abstract background plan were drawn specifically for this project; original team and event logos are not replaced or redistributed as application assets.

## 7-Zip

This software includes the complete 7-Zip 26.06 x64 command-line executable and codec DLL extracted from the official MSI, downloaded from https://www.7-zip.org/a/7z2606-x64.msi . The binary pair is retained in resources/7zip with the original license and readme. 7-Zip is Copyright (C) Igor Pavlov and is available at https://www.7-zip.org/ . Source code and license information are available at https://www.7-zip.org/download.html and https://www.7-zip.org/license.txt .

7-Zip is free software with open source. Most of the code is under the GNU LGPL license. Some parts are under the BSD 3-clause License, and there is an unRAR license restriction for some parts. The unRAR restriction prohibits using the unRAR source code to develop a RAR (WinRAR) compatible archiver. The application uses this component only to inspect and extract existing archives. A copy of the upstream license text is included with the binary package.

Installed Chromium/Google Chrome and Steam/Counter-Strike 2 are separately provided software; they are not redistributed with this application.

## Highlight Studio

The local parser uses demoinfocs-golang v6.0.0-rc.2 (MIT). The optional static geometry helper uses ValveResourceFormat 20.1.7467 (MIT). The MCP SDK, ws and Zod are MIT-licensed. See the dependency notices in resources/studio and the package licenses. The source archives for the helper projects are available from their upstream repositories: https://github.com/markus-wa/demoinfocs-golang and https://github.com/ValveResourceFormat/ValveResourceFormat .

The Windows installer does not redistribute the game or Codex. Since 2.4.0 it does redistribute the following recording components, bundled as the exact upstream archives under `resources/studio/components` and prepared per Windows user under `%LOCALAPPDATA%\CSDH-Studio\HLAE-2.194.0-FFmpeg-9.1`:

- **AdvancedFX HLAE 2.194.0** (MIT License, Copyright (c) 2021 advancedfx.org). Source and release: https://github.com/advancedfx/advancedfx/releases/tag/v2.194.0 ; license text: `resources/studio/components/licenses/HLAE-LICENSE.txt`. HLAE's own third-party notices and licenses are included in the archive and extracted to the `hlae\LICENSES` directory. HLAE is a game hook; use it only for local offline demo production, and read its included readme and VAC warning.
- **FFmpeg 9.1 essentials build** provided by gyan.dev (GPL v3). The binary package and its version/readme are from https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip . License text and build readme: `resources/studio/components/licenses/FFmpeg-LICENSE.txt` and `FFmpeg-README.txt`. FFmpeg source and license information: https://ffmpeg.org/legal.html and https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz ; gyan.dev build/source information: https://www.gyan.dev/ffmpeg/builds/ . The GPL v3 license text is included with the installer. If you need help obtaining the corresponding source for the bundled version, please open an issue at https://github.com/huof2034/cs-demo-hub/issues .

The installer includes the unmodified component archives. On first launch, or when the user chooses to prepare them again, the archives are verified against their fixed SHA-256 digests and extracted locally. Starting with 2.4.1, the in-app component update option reads `https://raw.githubusercontent.com/huof2034/cs-demo-hub/main/src/shared/component-manifest.json`, downloads the HTTPS archives listed there, verifies each SHA-256, and switches to the new version folder. Component updates remain subject to the upstream licenses; license and readme files are kept in the downloaded packages, and HLAE licenses are extracted with it. The game, Codex, and the optional editing MCP services are not redistributed with this application.

## Optional local editing MCP services

The optional "hand to editing software" feature starts locally installed MCP services. They are not bundled with, or redistributed by, the CS Demo Hub installer:

- jianying-draft-mcp 0.1.1 by Angelo236, Apache-2.0, uses pyJianYingDraft 0.3.0 (Apache-2.0) and the MCP Python SDK. Source and notices: https://github.com/Angelo236/jianying-draft-mcp .
- @capcut/jianying-mcp 0.8.118, © Bytedance Ltd. and/or its Affiliates, distributed by Jianying under its own license terms. Source and terms: https://www.jianying.com/ . CS Demo Hub only uses its project lookup and open functions.
- davinci-resolve-lua-mcp 0.2.0 by Saad Khan, MIT. Source: https://github.com/saadk408/davinci-resolve-lua-mcp . The upstream project and DaVinci Resolve are not distributed with this application.

CS Demo Hub does not submit editing or generation tasks to these services except through the local, user-confirmed workflow described in the Studio guide. Users must install and use these services under their own licenses. DaVinci Resolve and its Lua scripting interface are provided by Blackmagic Design; Jianying is provided by Bytedance and/or its affiliates.
