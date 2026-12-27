# Neon Bay

An open-world action game made with BabylonUnity Studio. It plays in a part of central Bangkok: Silom, Sathorn and Bang Rak, about four by two kilometres at full size, with streets, canals and house outlines from OpenStreetMap. Around it lies an invented country, eleven by eleven kilometres: suburbs, an airport, a bay with a beach and islands, and mountains with roads to the top. Open this folder as a project and press Play, or build it for the desktop.

Rico starts on Silom Road with a tuk-tuk. Twelve missions for Ploy and Uncle Lek lead from there to the unfinished tower by the river. Progress, money and weapons are saved after each mission. Everything can also be driven, flown or blown up without any mission.

- **Skytrain:** trains run between five stations by the clock. Take the stairs to the platform and press E at an open door; E at a station gets you off.
- **Motorcycle taxis:** drivers in orange vests wait at stands. Mark a place on the map (M) and press E at a stand to be taken there.
- **Taxis and tuk-tuks:** E at the wheel starts a shift. Every passenger pays more the faster you are.
- Orange markers start side jobs, and white dots on the map show lost mixtapes nearby.

Landmarks are recreated from their outlines and heights: the pixel tower, the tower with the golden dome, the robot building, the unfinished "ghost tower", the cathedral, the colourful gate tower of the Hindu temple on Silom Road and the towers across the river. Shops, brands and the story are invented.

The first version of the game, set in Miami in 1980, is still there as `Assets/Scenes/City.scene.json`. Both share all scripts; `Assets/Scripts/lib/town.ts` tells them apart.

## Controls

| Key | On foot | In a vehicle |
| --- | --- | --- |
| W A S D | Walk | Drive, steer, throttle |
| Mouse | Look and aim | Look; steers aircraft and the tank's turret |
| Left button, right button | Fire, aim | Fire, rockets or cannon |
| Space | Jump | Handbrake; helicopters climb |
| Shift | Sprint | Helicopters descend |
| F | Get in | Get out; from an aircraft in the air you jump, with a parachute on your back |
| In the air | Space opens the parachute (it opens by itself close to the ground), W A S D steer, F lets go | |
| E | Gun shop, skytrain, motorcycle taxi | Start a taxi shift |
| With fists (1): left, right button | Punch, kick; mix them for combinations, hold left for a haymaker, sprint into either | |
| Q | Cover up; just in time it stuns the attacker | |
| V | Kick, also with a gun in hand | |
| 1 to 0, minus, wheel | Choose a weapon | Choose a weapon |
| R, G | Reload, set off plastic explosive | |
| T, H | | Next radio station, horn |
| M | City map: click to choose a destination and get a route | The same |

Gamepads work as well.

## Playing together

Up to eight players share the town: heroes with their weapons, cars with everybody in them, traffic, pedestrians, explosions, time of day and rain.

- **Open a game:** in the desktop build, enter a name on the start screen and choose *Open a game*. The code and the address that others need stand in the menu (Esc). Windows asks once whether the game may be reached from the network.
- **Join:** enter the address (`192.168.0.5` is enough) and choose *Join*. A code is only needed where several games run.
- Enter writes a message, Tab shows kills, deaths and delay. The host can turn off that players hurt each other.
- A second player can ride in the free seats of a car. Missions stay with whoever plays them.

The desktop build also takes this from the command line, for example `"Neon Bay.exe" --host --name Anna` and `"Neon Bay.exe" --join 192.168.0.5 --name Ben`; `--help` lists everything. For a server without a player, build the target *Server* in the editor and start `start.cmd`; it needs about 2 GB of memory for the whole map. A web page can join, but cannot be a server itself.

`Assets/Scripts/Online.ts` holds all of it together: who exists, who decides about what, and what is told to the others. What is sent of every person and vehicle stands in `lib/links.ts`, the menu is `lib/lobby.ts`. How the engine does it is described in `docs/NETWORKING.md`.

## What is where

- `Assets/Scripts`: one script per part of the game (`Player`, `Vehicle` with `Tank`, `Aircraft` and `Boat`, `Traffic`, `Wanted`, `Effects`, `Missions`, `Hud`, `DayNight`).
- `Assets/Scripts/lib/bangkok-story.ts` (and `story.ts` for Miami): the missions, each a short script that reads from top to bottom.
- `Assets/Scripts/lib/extras.ts`: the side jobs, built from the same parts as the missions.
- `Assets/Scripts/lib/vehicles.ts` and `weapons.ts`: the numbers behind every vehicle and weapon.
- `Assets/Scripts/lib/moves.ts`: punches and kicks as key poses, and what follows what. `human.ts` moves the body, `fists.ts`, `wounds.ts` and `stains.ts` do the impact and the blood.
- `Assets/Scripts/lib/leap.ts`: jumps and falls as key poses along the arc, and how far the knees give way on landing.
- `Assets/Scripts/lib/layout.ts`: the street grid and the places on the map. The world generator and the game both read it.
- `Assets/Scripts/lib/net.ts`: the graph of streets that traffic, police and routes follow. `Train.ts` holds the timetable.
- `tools/bangkok`: makes the Bangkok scene. `buildings.py`, `ground.py`, `works.py` (viaduct and stations), `beyond.py` (surroundings), `props.py` and `parked.py` write models, `town.py` the street graph, `scene.py` the scene, in that order. They need Python with numpy, scipy, shapely, pillow, mapbox-earcut and fast-simplification.
- `Assets/Scripts/Country.ts`, `Forest.ts`, `lib/land.ts`, `lib/country-map.ts`: the country around the town, its trees, its heights and its roads. `lib/chute.ts` is the parachute.
- `tools/land`: makes that country: mountains with rain-carved valleys, roads that find their own way up, the lake, bay and islands, suburbs, villages, the airport and the temple. `bash all.sh <python> roads` runs everything and puts the result into the Bangkok scene; it needs the packages above and Node. `design.py` holds the plan.
- `tools`: everything that made the other assets. `node tools/build-world.mjs` writes the scene, materials and prefabs again, and replaces changes made to them in the editor.
  - `vehicles/*.py`, `nature/trees.py` run in Blender; `nature/leaves.py`, `signs.py`, `ads.py`, `banner.py`, `containers.py`, `skies.py` paint textures; `people/` converts the characters.

For testing, the browser console has `neonBay`: `neonBay.missions.jump(8)` goes to the ninth mission, `neonBay.missions.restart()` forgets the saved story, `neonBay.explore.reset()` the tapes, `neonBay.day.hour = 21` makes it night, `neonBay.day.rain.start()` brings a shower.

Sources and licences are in [CREDITS.md](CREDITS.md).
