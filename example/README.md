# Neon Bay

An open-world action game set in Miami in the summer of 1980, made with BabylonUnity Studio. Open this folder as a project, open `Assets/Scenes/City.scene.json` and press Play.

Rico comes home after eight years in prison. Twelve missions, from a stolen sports car to a helicopter duel, take the city back from Victor Salazar. Progress, money and weapons are saved after each mission. Everything in the city can also be driven, flown or blown up without any mission.

Orange markers start side jobs that can be played again and again: two rampages against Salazar's men, a bare-knuckle fight at the docks, a race round the bay, a helicopter tour between the towers and a boat race. In any taxi, E starts a shift: every passenger pays more the faster you are, and getting out ends it.

Thirty lost mixtapes lie in gardens, alleys, on the shore and on four roofs; they show up as white dots on the map when you are near. Long jumps with a car, for example over the orange ramps, pay by the metre.

Three motorbikes, the Kestrel 900, the Nomad and the Baja 250, stand where the game begins, and more are in traffic. Shift lifts the front wheel. A hard crash throws the rider off.

## Controls

| Key | On foot | In a vehicle |
| --- | --- | --- |
| W A S D | Walk | Drive, steer, throttle |
| Mouse | Look and aim | Look; steers aircraft and the tank's turret |
| Left button, right button | Fire, aim | Fire, rockets or cannon |
| Space | Jump | Handbrake; helicopters climb |
| Shift | Sprint | Helicopters descend |
| F | Get in | Get out |
| E | Gun shop | Start a taxi shift |
| With fists (1): left, right button | Punch, kick; mix them for combinations, hold left for a haymaker, sprint into either | |
| Q | Cover up; just in time it stuns the attacker | |
| V | Kick, also with a gun in hand | |
| 1 to 0, minus, wheel | Choose a weapon | Choose a weapon |
| R, G | Reload, set off plastic explosive | |
| T, H | | Next radio station, horn |
| M | City map: click to choose a destination and get a route | The same |

Gamepads work as well.

## What is where

- `Assets/Scripts`: one script per part of the game (`Player`, `Vehicle` with `Tank`, `Aircraft` and `Boat`, `Traffic`, `Wanted`, `Effects`, `Missions`, `Hud`, `DayNight`).
- `Assets/Scripts/lib/story.ts`: the missions, each a short script that reads from top to bottom.
- `Assets/Scripts/lib/extras.ts`: the side jobs, built from the same parts as the missions.
- `Assets/Scripts/lib/vehicles.ts` and `weapons.ts`: the numbers behind every vehicle and weapon.
- `Assets/Scripts/lib/moves.ts`: punches and kicks as key poses, and what follows what. `human.ts` moves the body, `fists.ts`, `wounds.ts` and `stains.ts` do the impact and the blood.
- `Assets/Scripts/lib/leap.ts`: jumps and falls as key poses along the arc, and how far the knees give way on landing.
- `Assets/Scripts/lib/layout.ts`: the street grid and the places on the map. The world generator and the game both read it.
- `tools`: everything that made the assets. `node tools/build-world.mjs` writes the scene, materials and prefabs again, and replaces changes made to them in the editor.
  - `vehicles/*.py`, `nature/trees.py` run in Blender; `nature/leaves.py`, `signs.py`, `ads.py`, `banner.py`, `containers.py`, `skies.py` paint textures; `people/` converts the characters.

For testing, the browser console has `neonBay`: `neonBay.missions.jump(8)` goes to the ninth mission, `neonBay.missions.restart()` forgets the saved story, `neonBay.explore.reset()` the tapes, `neonBay.day.hour = 21` makes it night, `neonBay.day.rain.start()` brings a shower.

Sources and licences are in [CREDITS.md](CREDITS.md).
