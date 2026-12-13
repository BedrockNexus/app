LeviLauncher.dll - the folder loader for modded versions
========================================================

This file makes a modded copy of Minecraft keep its worlds and settings inside
its own folder. BedrockNexus copies it next to the game in modded versions you
create; nothing else uses it.

It is part of LeviLauncher by LiteLDev, licensed under the GNU General Public
License version 3 only (COPYING.txt). It is built without changes from:

  https://github.com/LiteLDev/LeviLauncher
  commit 5eaed9deef43ad6f3b5c831df60d058768f17a61 (v1.2.0-beta.7)
  folder native/levilauncher

It also contains JSON for Modern C++ 3.11.3 by Niels Lohmann (MIT license, see
nlohmann-json-LICENSE.txt,
https://github.com/nlohmann/json).

To build it yourself, run scripts/build-loader.ps1 from the BedrockNexus app's
source: https://github.com/BedrockNexus/app

BedrockNexus is a separate program. It is not linked with this file and is not
an official LeviMC or LiteLDev product.
