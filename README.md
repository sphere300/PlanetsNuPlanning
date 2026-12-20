# Planets.nu Planet Forecast

A userscript plugin for [Planets.nu](https://planets.nu). It lets you plan several turns ahead and shows what each planet and ship will hold as those plans play out.

The game only shows you the current turn. If you want to know whether a planet will have enough duranium for a ship in four turns, whether a freighter run will cover a starbase, or when a tax rate will start to hurt, you have to work it out by hand. This plugin keeps your plans for future turns and does the sums for you. It forecasts each planet's minerals, megacredits, supplies, structures, taxes and population turn by turn, from:

- planned ship transfers, pickups and drop-offs,
- planned factories, mines and defense,
- starbase orders: ship builds, clones, refits, starbase upgrades and new starbases,
- planned tax rates,
- alchemy on Merlins, Neutronic Refineries and Aries.

It also lets you plan the movement of other players' ships, and it checks clones, refits and ship gifts against the host rules before the turn runs.

## Installation

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Create a new script and paste in the contents of [PlanetsNuForecast.js](PlanetsNuForecast.js), or open the file through your userscript manager to install it.
3. Load (or reload) a game on planets.nu.

The script runs on `planets.nu`, `play.planets.nu`, `test.planets.nu` and `mobile.planets.nu`. It needs NU client version 3.0 or later. On older clients it logs a message to the console and does nothing.

## Where your plans are kept

Plans are saved in your browser's local storage, one entry per game and player slot. They are not sent to the Planets.nu server, so other players can't see them. It also means they stay on the browser you made them in.

To move plans to another browser or keep a backup, open the **Storage** dashboard view (see below), click **Export** next to a game, and use **Import plans…** on the other browser. An import replaces any plans already stored for that game and slot.

Orders for turns that have passed are removed automatically when a new turn loads.

Plans can only be edited on the latest turn. When you look at an older turn, the panels say so instead of showing a forecast.

## Opening the plugin

**Classic UI.** Panels open beside the planet, starbase and ship screens. Each one starts as a narrow **Forecast** strip (and a **Movement** strip on other players' ships). Click the strip to expand or collapse it. The plugin remembers which state you left it in.

**New / mobile UI.** The screen's button bar gets a **Forecast** button (and a **Movement** button on other players' ships) that opens the same panel.

**Dashboard.** The **Forecast** item in the dashboard menu (the map menu in the mobile UI) opens the game-wide views described under [Dashboard views](#dashboard-views).

## Planet panel

The **Turns** box at the top sets how many turns ahead to forecast (default 30, up to 200). The panel has four tabs.

- **Forecast**: one row per turn with the planet's projected resources, structures and population.
- **Orders**: everything planned for this planet, by turn: transfers to and from ships, structure builds and starbase orders. Click an order to edit or delete it.
  - **Build Structures** plans factories, mines and defense for a turn.
  - **Construct Starbase** plans a new starbase. Its cost is taken from the planet's resources on that turn.
- **Taxes**: planned colonist and native tax rates for future turns.
  - **Add Tax Event** sets a rate from a chosen turn on.
  - **Bulk Tax** sets rates across a range of turns from one of the client's auto-tax methods (Growth, Growth+, Flat 70, Flat 40), with a preview of each turn.
  - **Tax To Growth** picks the highest rate that still raises full income while one untaxed turn brings happiness back to 70, the lowest at which the population grows.
  - **Zero Tax** sets the rate to 0.
- **Population**: projected colonist and native population.

## Starbase panel

- **Queue Ship** plans a ship build for a turn. You can pick a ship to take the build's parts from, or use **Add stock** to add parts to the starbase's stock first. The panel shows the build cost with any tech upgrades needed. Planned builds for the current turn are put into the game's build order when the turn loads.
- **Clone Ship** plans a clone of a ship at the starbase and shows the clone cost next to the normal build cost.
- **Refit Ship** plans a Super Refit (Federation only) and shows the refit total. The ship list groups ships at the world into the starbase owner's and other players' (with the owner's name), then your ships elsewhere.
- **Upgrade Starbase** plans tech level upgrades on a chosen turn, with their megacredit cost.
- **Remove from Queue** takes a planned build out again.

Each order is flagged when it can't go through, with the reason on hover. Reasons include missing resources, missing tech, or the ship not being at the starbase that turn.

**Clones and refits of another player's ship.** The host won't clone or refit a ship whose owner doesn't own the starbase. For next turn's orders, the plugin flags this unless one of these happens this turn:

- the ship is given to the starbase's owner with a gsX friendly code, or
- the starbase force-surrenders it (starbase mission Force Surrender, and the ship has a matching friendly code or no fuel).

Orders two or more turns away aren't checked, since the ship's owner can still change.

**gsX checks.** A gsX gift counts only if it will go through:

- When the host setting *gsX needs a matching friendly code* is on, the receiving player must have a planet or ship at the same spot with the same friendly code.
- When you can see the receiving player's cargo (for example a full-info ally), they must also have a ship there, now or arriving this turn, carrying at least 1 clan. A planned transfer of a clan onto that ship counts.

If a gift fails one of these, the clone or refit flag tells you why.

## Ship panel

The ship panel lists the ship's planned transfers by turn and shows what the ship will carry after each one.

- **Planet to Ship Transfer** plans a pickup from or a drop-off at a planet, on a given turn.
  - **Drop-off turn** with a target planet moves the cargo to a second planet later. Tick *Drop-off occurs on turn end* if the ship arrives that turn and unloads during the host run.
  - **Load base in a box** loads exactly what the drop-off planet will be short of to build its planned starbase. The amount is worked out again whenever the drop-off planet, turn or timing changes.
- **Ship to Ship Transfer** plans a transfer between two ships, including to and from other players' ships.
- **Alchemy** (Merlin, Neutronic Refinery and Aries only) plans alchemy from one turn to another.
  - On a Merlin you can pick the mode: all three minerals, a single mineral (ald/alt/alm), or two minerals (nad/nat/nam, when the host allows these codes).
  - The preview shows what the ship makes each turn.
  - Your own ships can plan alchemy from next turn on. This turn's alchemy is already set by the ship's friendly code.

**Transfers already set in the game client** are counted too. When a ship is set to transfer cargo to another ship this turn, the forecast includes it. On the giving ship the amounts show in brackets, because the client has already taken them off the ship.

**This turn's alchemy** is worked out from the ship's friendly code and cargo (`nal` turns it off). It is applied after the turn's transfers, as the host does.

Planned transfers that can no longer happen are kept but marked as ignored, with the reason on hover. For example, a drop-off whose cargo the ship no longer has.

## Movement panel (other players' ships)

On a ship you don't own, the **Movement** panel lets you plan where you expect it to go:

- Set its speed and add waypoints with **Pick on map**: each click on the map adds one, and a click near a planet goes to the planet. A circle shows how far the ship gets in one turn. Click **Done picking** when finished. **✕ Remove last** takes off the last waypoint.
- The course is drawn on the map as a dotted line in the owner's colour. Only you see it.
- The end of the course is labelled like your own ships' courses: the distance travelled, then the destination's coordinates (with the planet's name when it ends at a planet), for example `243.6 to Vulcan (1520,2104)`.
- Fuel is checked against what the ship can carry at its seen mass.
- **Clear Plan** removes the plan. Movement plans are for this turn only and are cleared when the next turn loads.

The forecast uses these plans to work out where foreign ships will be. That matters for ship-to-ship transfers with them and for the gsX clan check.

## Dashboard views

- **Deficits**: the first turn on which each planet's planned orders need more than it has, and how much is missing.
- **Starbases**: every starbase's planned builds, clones, refits and upgrades, with their problems.
- **Ship Orders**: every ship with planned transfers, in-game transfers or alchemy. Ignored orders and notes show on hover.
- **Friendly Requests**: this turn's requests with other players, in a section per player with these tables:
  - **Ship Orders**: cargo set to go to their ships and planets in the game client, planned transfers involving their ships or planets this turn (one row per direction). From and To show only the ID: S12 for a ship, P34 for a planet.
  - **Transfer Ship**: ships being given with gsX, with the ship ID and the players it goes from and to.
  - **Refit / Clones**: this turn's clones and Super Refits at that player's starbases, or of their ships, with the ship ID, ship name and planet. A clone or refit that can't be carried out is shaded red, with the reason on hover (for example a ship that must be given over with gsX first).
  - **Refit Stock by Planet**: the parts each starbase needs to refit those ships (planet ID, part type and quantity), leaving out matching parts already on the ships.
  - **Planned Movement**: the movement plans of their ships.

  In every table, a row that can't be completed is shaded red with the reason on hover: a transfer the ship can't reach, ships that aren't together, cargo the ship doesn't have or can't hold, a gsX that won't go through, a clone or refit that can't be done, or a course that runs out of fuel.

  Players with no transfers, clones or refits this turn are left out, even if their ships have movement plans. Each table shows 10 rows and then scrolls; the page itself scrolls when there are many players.

  A **Copy** button beside each table's title puts that table on the clipboard as tab-separated text, ready to paste into a message or a spreadsheet. The edit and delete links are left out.
- **Storage**: the games with plans in this browser, with **Export**, **Delete** and **Delete All**, and **Import plans…**.

## Limitations

- **Only what you can see is counted.** Other players' cargo is known only when they share full info with you, and their own orders aren't visible.
- **Foreign ship positions come from your movement plans.** If a ship doesn't follow the plan, the forecast for transfers with it will be wrong.
- **The gsX matching-code rule is a best reading.** The plugin treats *gsX needs a matching friendly code* as "the receiver has a planet or ship at the same spot with the same friendly code". The client source doesn't spell out the exact rule.
- **The forecast follows the host order as far as it is known** (cargo drops to foreign planets, then transfers to foreign ships, then gsX; alchemy before movement; clone and refit before force surrender). Random events such as combat, ion storms and natives' behaviour aren't modelled.
- **Plans are per browser.** Use Export and Import to move them.

## Changelog

- **1.1** (2026-12-10): In-game ship-to-ship transfers and this turn's alchemy are included in the forecast. Added planned alchemy, ownership checks for clones and refits (including gsX and force surrender), and the Friendly Requests dashboard view.
- **1.0**: First version, ported from the PlanetsNu Forecast web app. The forecast runs in the client and plans are kept in local storage.

## Author

sphere300
