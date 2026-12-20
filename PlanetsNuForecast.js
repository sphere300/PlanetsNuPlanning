// ==UserScript==
// @name          Planets.nu - Planet Forecast Plugin
// @namespace     planetsnu/planetForecast
// @version       1.2
// @date          2026-12-12
// @description   Forecasts each planet's minerals, credits, supplies, structures, taxes and population for the turns ahead, from planned ship transfers, structures and starbase orders (ship builds, clones, refits, upgrades and starbase construction). Plans are kept in browser storage per game and player.
// @include       http://planets.nu/*
// @include       http://play.planets.nu/*
// @include       http://test.planets.nu/*
// @include       https://mobile.planets.nu/*
// @include       https://planets.nu/*
// ==/UserScript==

/*
Change log:
1.0    First version, ported from the PlanetsNu Forecast web app and API. The forecast runs in the
       client from the loaded turn, and plans are kept in the browser's local storage instead of a
       database. Panels open next to the planet, starbase and ship screens (from a Forecast button
       in the screen's button bar in the mobile style UI). The Forecast item in the dashboard menu
       (the map menu in the mobile style UI) opens the game-wide views: deficits, starbases, ship
       orders and storage management. The ship screen of another player's ship also gets a
       Movement panel, to plan the predicted speed and course of that allied or enemy ship: the
       course is drawn on the map as a dotted line in its owner's colour, and its fuel is checked
       against what its seen mass lets it carry.
1.2    Planned courses end with the distance travelled and the destination's coordinates (and
       planet name), as the client labels a ship's own course. The Forecast tab follows the side
       panel when another plugin widens it.
*/
function wrapper() { // wrapper for injection

	if (typeof vgap === "undefined" || vgap.version < 3.0) {
		console.log("PlanetForecast plugin requires at least NU version 3.0. Plugin disabled.");
		return;
	}

	const plugin_version = 1.2;
	console.log("PlanetForecast plugin version: v" + plugin_version);

	// =============================================================================================
	// Constants
	// =============================================================================================

	const PLUGIN = "planetForecastPlugin";
	const STORAGE_PREFIX = "PlanetForecastPlugin.";
	const SETTINGS_KEY = STORAGE_PREFIX + "settings";
	const STORAGE_VERSION = 1;

	/** Planned orders. Each changes one planet's resources on a turn. */
	const OrderType = {
		BuildShip: "buildShip",
		ShipTransfer: "shipTransfer",
		ShipToShip: "shipToShip",
		Structures: "structures",
		BuildBase: "buildBase",
		UpgradeBase: "upgradeBase",
		Refit: "refit",
		Clone: "clone",
		Alchemy: "alchemy",
	};

	const ORDER_TYPE_NAMES = {
		buildShip: "Construct Ship",
		shipTransfer: "Ship Transfer",
		shipToShip: "Ship to Ship Transfer",
		structures: "Build Structures",
		buildBase: "Construct Starbase",
		upgradeBase: "Upgrade Starbase",
		refit: "Super Refit",
		clone: "Clone Ship",
		alchemy: "Alchemy",
	};

	/** The orders a starbase carries out: ship builds, clones, refits, upgrades and its own construction. */
	const STARBASE_ORDER_TYPES = [OrderType.BuildShip, OrderType.Clone, OrderType.Refit, OrderType.UpgradeBase, OrderType.BuildBase];

	/** Tax event types. Taxation, hissing and Lady Royale change the forecast; the rest are notes. */
	const TaxEventType = {
		Taxation: 1,
		Hissing: 2,
		RebelGroundAttack: 3,
		ImperialAssault: 4,
		GroundCombat: 5,
		PlanetCaptured: 6,
		LadyRoyale: 7,
	};
	/** Events picked with a checkbox; they are recorded on the turn but don't change the forecast. */
	const OTHER_TAX_EVENTS = [
		{ id: TaxEventType.RebelGroundAttack, name: "Rebel Ground Attack" },
		{ id: TaxEventType.ImperialAssault, name: "Imperial Assault" },
		{ id: TaxEventType.GroundCombat, name: "Ground Combat" },
		{ id: TaxEventType.PlanetCaptured, name: "Planet Captured" },
	];

	/** Advantage ids that affect planet economy. */
	const AdvantageId = {
		Taxing200: 2,
		Mining70: 4,
		Mining200: 31,
		ImprovedDesertHabitation: 47,
		AlwaysOptimalGrowth: 76,
	};

	const Race = { Feds: 1, Fascist: 4, Privateer: 5, Cyborg: 6, Crystal: 7, Robots: 9, Rebels: 10, Colonies: 11, Horwasp: 12 };

	const NativeRace = {
		Humanoid: 1, Bovinoid: 2, Avian: 4, Amorphous: 5, Insectoid: 6, Amphibian: 7, Ghipsoldal: 8,
		Siliconoid: 9, Botanical: 11, Ranine: 14,
	};

	const StockType = { Hull: 1, Engine: 2, Beam: 3, Launcher: 4, Torpedo: 5 };

	/** Starbase types and build costs; the id is the game's StarbaseTypes value. */
	const STARBASE_TYPES = [
		{ id: 0, name: "Starbase", duranium: 120, tritanium: 402, molybdenum: 340, megacredits: 900 },
		{ id: 1, name: "Shielded Starbase", duranium: 145, tritanium: 582, molybdenum: 380, megacredits: 1100 },
		{ id: 2, name: "Mining Station", duranium: 70, tritanium: 242, molybdenum: 160, megacredits: 480 },
	];

	/** Structure build costs and limits. */
	const STRUCTURES = {
		factories: { label: "Factories", megacredits: 3, supplies: 1, baseAmount: 100 },
		mines: { label: "Mines", megacredits: 4, supplies: 1, baseAmount: 200 },
		defense: { label: "Defense", megacredits: 10, supplies: 1, baseAmount: 50 },
	};
	const STRUCTURE_KINDS = ["factories", "mines", "defense"];

	const TECH_AREAS = ["Hull", "Engine", "Beam", "Torp"];
	const MAX_TECH_LEVEL = 10;
	const RANINE_TECH_LEVEL = 4;

	/** Planets.nu charges twice the normal megacredits to clone a ship. */
	const CLONE_MC_MULTIPLIER = 2;

	const HISS_PER_SHIP = 5;
	const MAX_TAX_INCOME = 5000;
	/** Most megacredits a ship can carry. */
	const MAX_SHIP_MEGACREDITS = 10000;
	const GROWTH_HAPPY = 70;

	const MINERALS = ["duranium", "tritanium", "molybdenum"];
	const RESOURCES = [
		{ key: "duranium", label: "Dur" },
		{ key: "tritanium", label: "Trit" },
		{ key: "molybdenum", label: "Moly" },
		{ key: "supplies", label: "Sup" },
		{ key: "megacredits", label: "MC" },
	];
	/**
	 * What a ship transfer moves. Fuel (neutronium) goes in the ship's fuel tank, not its cargo hold,
	 * so cargo weights leave it out.
	 */
	const CARGO = [{ key: "neutronium", label: "Neu" }].concat(RESOURCES, [{ key: "clans", label: "Clans" }]);
	/** Minerals the forecast mines: neutronium as well as the three building minerals. */
	const MINED = ["neutronium"].concat(MINERALS);

	/** Auto-tax methods from the client (vgap.autoTaxMethods). */
	const AUTO_TAX_METHODS = [
		{
			name: "Growth",
			description: "Combines turns of heavy taxing with turns of no taxing. On planets with a good climate for growth this can raise more in the long term than a steady rate.",
			minHappy: 70, maxHappy: 100, minOffset: 0, maxOffset: 0, maxPopHappy: 70,
		},
		{
			name: "Growth+",
			description: "A more aggressive Growth that can tax below 70 happiness before letting it recover, and taxes down to 40 happiness once the population is at its maximum.",
			minHappy: 70, maxHappy: 100, minOffset: -1, maxOffset: 0, maxPopHappy: 40,
		},
		{
			name: "Flat 70",
			description: "Taxes down to 70 happiness (the lowest at which the population still grows) and holds it there.",
			minHappy: 70, maxHappy: 70, minOffset: 0, maxOffset: 0, maxPopHappy: 70,
		},
		{
			name: "Flat 40",
			description: "Taxes down to 40 happiness (the lowest before the population riots) and holds it there. The population will not grow.",
			minHappy: 40, maxHappy: 40, minOffset: 0, maxOffset: 0, maxPopHappy: 40,
		},
	];

	// =============================================================================================
	// Turn data: the loaded turn, as the client holds it (the same fields as the turn file)
	// =============================================================================================

	function currentTurn() {
		return vgap.settings.turn;
	}

	/** True when the loaded turn is the game's latest, so plans can be made against it. */
	function isLatestTurn() {
		return vgap.nowTurn == null || vgap.settings.turn === vgap.nowTurn;
	}

	function playerId() {
		return vgap.player ? vgap.player.id : 0;
	}

	function findPlanet(id) {
		return id == null ? null : vgap.planets.find((p) => p.id === id) || null;
	}

	function findShip(id) {
		return id == null ? null : vgap.ships.find((s) => s.id === id) || null;
	}

	function findHull(id) {
		return vgap.hulls.find((h) => h.id === id) || null;
	}

	function findStarbase(planetId) {
		return vgap.starbases.find((s) => s.planetid === planetId) || null;
	}

	function findPlayer(id) {
		return vgap.players.find((p) => p.id === id) || null;
	}

	/** True when another player owns the planet, starbase planet or ship. */
	function ownedByOther(thing) {
		return !!thing && thing.ownerid > 0 && thing.ownerid !== playerId();
	}

	/**
	 * The turn a new planned action starts on. The player gives this turn's orders in the client
	 * itself, so plans start next turn; but when another player owns any of the planets, starbases
	 * or ships involved, the action can't be ordered here, so it starts on the current turn.
	 */
	function defaultOrderTurn(...things) {
		return things.some(ownedByOther) ? currentTurn() : currentTurn() + 1;
	}

	/** The race of the planet's owner; an unowned planet counts as the player's. */
	function planetRace(planet) {
		const owner = findPlayer(planet.ownerid > 0 ? planet.ownerid : playerId());
		return owner ? owner.raceid : 0;
	}

	/** Why the planet's starbase can't Super Refit, or null. Only the Federation can (host SuperRefit). */
	function noRefitReason(planet) {
		return planetRace(planet) === Race.Feds ? null : "Only the Federation can Super Refit ships.";
	}

	/**
	 * Why the planet's starbase can't clone ships, or null: cloning is turned off for the game, or
	 * the planet's owner is the Crystals or the Privateers, who can't clone (host AdvancedCloning).
	 */
	function noCloneReason(planet) {
		if (vgap.settings && vgap.settings.cloningenabled === false) {
			return "Cloning is turned off in this game.";
		}
		const race = planetRace(planet);
		return race === Race.Crystal || race === Race.Privateer ? "The Crystals and the Privateers can't clone ships." : null;
	}

	function planetName(id) {
		const planet = findPlanet(id);
		return planet ? planet.name : "Planet " + id;
	}

	// =============================================================================================
	// Mining
	// =============================================================================================

	/** Advantage ids active for the planet's owner. */
	function ownerAdvantages(planet) {
		const owner = findPlayer(planet.ownerid);
		return new Set(
			String((owner && owner.activeadvantages) || "")
				.split(",")
				.filter((id) => id.trim() !== "")
				.map(Number)
		);
	}

	/** Mining rate multiplier for the planet's owner. Mirrors vgap.miningRate. */
	function miningRateFor(planet) {
		const active = ownerAdvantages(planet);
		if (active.has(AdvantageId.Mining200)) {
			return vgap.settings.mining200adjustment || 2;
		}
		if (active.has(AdvantageId.Mining70)) {
			return 0.7;
		}
		return 1;
	}

	/** Minerals mined in one turn: density / 100 * mines * rate, never more than is left in the ground. */
	function minedAmount(density, mines, rate, ground) {
		if (density <= 0 || mines <= 0 || ground <= 0) {
			return 0;
		}
		return Math.min(Math.round((density / 100) * mines * rate), ground);
	}

	/** Trans-uranium production: ceil(density / 100 * 5) added back once the ground reserve is exhausted. */
	function transUraniumProduction(density) {
		return density > 0 ? Math.ceil((density / 100) * 5) : 0;
	}

	// =============================================================================================
	// Population and supplies
	// =============================================================================================

	/** What the population, supply and tax rules need to know beyond the planet itself. */
	function planetEnvironment(planet) {
		const owner = findPlayer(planet.ownerid);
		const ownerRaceId = owner ? owner.raceid : 0;
		const advantages = ownerAdvantages(planet);
		// Other players' advantages are not in the turn, so fall back to the Federation's race bonus.
		const hasTaxing200 = advantages.size ? advantages.has(AdvantageId.Taxing200) : ownerRaceId === Race.Feds;
		const settings = vgap.settings;
		return {
			ownerRaceId: ownerRaceId,
			hasStarbase: !!findStarbase(planet.id),
			taxBonus: hasTaxing200 ? 2 : 1,
			colonistTaxAdjustment: raceAdjustment(settings.colonisttaxrateadjustments, ownerRaceId),
			nativeTaxAdjustment: raceAdjustment(settings.nativetaxrateadjustments, ownerRaceId),
			cyborgMaxNativeTaxRate: (settings.cyborgmaxnativetaxrateadjustment || 0) > 0 ? settings.cyborgmaxnativetaxrateadjustment : 20,
			alwaysOptimalGrowth: advantages.has(AdvantageId.AlwaysOptimalGrowth),
			improvedDesertHabitation: advantages.has(AdvantageId.ImprovedDesertHabitation),
		};
	}

	/** A per-race multiplier from a comma-separated setting, or 1. */
	function raceAdjustment(setting, raceId) {
		const value = parseFloat(String(setting || "").split(",")[raceId - 1] || "");
		return value > 0 ? value : 1;
	}

	/** Colonist clans the planet's climate supports. Mirrors vgap.pl.maxClansForClimate. */
	function maxClansForClimate(planet, env) {
		if (planet.ownerid === 0) {
			return 100000;
		}
		const temp = env.alwaysOptimalGrowth ? 50 : planet.temp;
		const race = env.ownerRaceId;
		let maxSupported;
		if (race === Race.Crystal) {
			maxSupported = planet.temp * 1000;
		} else {
			maxSupported = Math.round(Math.sin((3.14 * (100 - temp)) / 100) * 100000);
			if (temp > 84) {
				maxSupported = Math.floor((20099.9 - 200 * temp) / 10);
			} else if (temp < 15) {
				maxSupported = Math.floor((299.9 + 200 * temp) / 10);
			}
			if (race === Race.Horwasp) {
				maxSupported *= 3;
			}
		}
		// Planetoids have no atmosphere.
		if (planet.debrisdisk > 0) {
			maxSupported = env.hasStarbase ? 500 : 0;
		}
		// Fascist, Robots, Rebels and Colonies support 60 clans on planets over 80 degrees.
		if ([Race.Fascist, Race.Robots, Race.Rebels, Race.Colonies].includes(race) && planet.temp > 80) {
			maxSupported = Math.max(maxSupported, 60);
		}
		// Rebel arctic planet advantage.
		if (planet.temp <= 19 && race === Race.Rebels) {
			maxSupported = Math.max(maxSupported, 90000);
		}
		// Burrows protect Horwasp.
		if (race === Race.Horwasp) {
			maxSupported = Math.max(maxSupported, planet.burrowsize || 0);
		}
		if (planet.nativeclans > 0 && planet.nativetype === NativeRace.Botanical) {
			maxSupported = Math.round(maxSupported * 1.5);
		}
		return maxSupported;
	}

	/** Supplies made at the end of a turn: one per factory (halved on pleasure planets), plus Bovinoid natives. */
	function suppliesProduced(planet, env, factories, clans) {
		let produced = 0;
		if (env.ownerRaceId !== Race.Horwasp) {
			produced += Math.floor(factories * (planet.ispleasureplanet ? 0.5 : 1));
		}
		if (clans > 0 && planet.nativeclans > 0 && planet.nativetype === NativeRace.Bovinoid) {
			produced += Math.min(Math.floor(planet.nativeclans / 100), clans);
		}
		return produced;
	}

	/** Overpopulated colonists eat supplies and the excess clans die. Returns what is left afterwards. */
	function overPopulation(planet, env, supplies, clans) {
		const climateDeathRate = 10;
		let maxSupported = maxClansForClimate(planet, env);
		let over = Math.ceil((clans - maxSupported) * (climateDeathRate / 100));
		if (over <= 0) {
			return { supplies: supplies, clans: clans };
		}
		supplies = Math.round(Math.max(0, supplies - 1 - over / 40));
		maxSupported += Math.round((supplies * 10) / 40);
		over = Math.ceil((clans - maxSupported) * (climateDeathRate / 100));
		return { supplies: supplies, clans: Math.max(0, clans - Math.max(0, over)) };
	}

	/** Colonist clans eaten by Amorphous natives this turn. */
	function clansEatenByAmorphous(planet) {
		if (planet.nativetype !== NativeRace.Amorphous || planet.nativeclans <= 0) {
			return 0;
		}
		return Math.max(5, 95 - planet.nativehappypoints);
	}

	// =============================================================================================
	// Growth
	// =============================================================================================

	function colonistGrowthMax(planet, env) {
		if (env.ownerRaceId === Race.Crystal) {
			return 1000 * planet.temp;
		}
		const temp = env.alwaysOptimalGrowth ? 50 : planet.temp;
		return Math.round(Math.sin((3.14 * (100 - temp)) / 100) * 100000);
	}

	/** Colonist clans gained at the end of a turn. Needs happiness of at least 70. */
	function colonistGrowth(planet, env, clans, happiness, taxRate) {
		if (happiness < 70 || clans <= 0 || planet.ownerid <= 0 || env.ownerRaceId === Race.Horwasp) {
			return 0;
		}
		const temp = env.alwaysOptimalGrowth ? 50 : planet.temp;
		const taxFactor = 5 / (taxRate + 5);
		let growth = 0;
		if (env.ownerRaceId === Race.Crystal) {
			growth = env.improvedDesertHabitation
				? Math.round(((planet.temp * planet.temp) / 4000) * (clans / 20) * taxFactor)
				: Math.round((planet.temp / 100) * (clans / 20) * taxFactor);
		} else if (temp >= 15 && temp <= 84) {
			growth = Math.round(Math.sin(3.14 * ((100 - temp) / 100)) * (clans / 20) * taxFactor);
		}
		if (planet.nativetype === NativeRace.Botanical && planet.nativeclans > 0) {
			growth *= 2;
		}
		if (clans > 66000) {
			const reduction = (clans - 1) / 66000;
			growth = Math.round(growth / (1 + reduction * reduction));
		}
		if (planet.debrisdisk > 0) {
			growth = 0;
		}
		growth = Math.min(growth, colonistGrowthMax(planet, env) - clans);
		return Math.max(0, growth);
	}

	/** Most native clans the planet supports. Mirrors vgap.nativeMaxPop. */
	function nativeGrowthMax(planet) {
		return planet.nativetype === NativeRace.Siliconoid
			? planet.temp * 1000
			: Math.round(Math.sin((3.14 * (100 - planet.temp)) / 100) * 150000);
	}

	/** Native clans gained at the end of a turn; only with colonists and native happiness of at least 70. */
	function nativeGrowth(planet, env, nativeClans, clans, happiness, taxRate) {
		if (happiness < 70 || nativeClans <= 0 || clans <= 0) {
			return 0;
		}
		const taxFactor = 5 / (taxRate + 5);
		let growth;
		if (planet.nativetype === NativeRace.Siliconoid) {
			growth = Math.round((planet.temp / 100) * (nativeClans / 25) * taxFactor);
		} else if (planet.nativetype === NativeRace.Ranine && nativeClans < 5000 && planet.temp > 0) {
			const tempVal = planet.temp > 50 ? 50 - (planet.temp - 50) : planet.temp;
			growth = Math.ceil((nativeClans * tempVal) / 50);
		} else {
			growth = Math.round(Math.sin(3.14 * ((100 - planet.temp) / 100)) * (nativeClans / 25) * taxFactor);
		}
		if (nativeClans > 66000 && env.ownerRaceId !== Race.Horwasp) {
			growth = Math.round(growth / 2);
		}
		if (nativeClans > nativeGrowthMax(planet)) {
			growth = 0;
		}
		if (env.ownerRaceId === Race.Horwasp && planet.nativetype === NativeRace.Avian) {
			growth = Math.floor(growth * 1.25);
		}
		return growth;
	}

	// =============================================================================================
	// Taxation and happiness
	// =============================================================================================

	/** Colonist happiness change from taxes and conditions, plus any hissing ships. */
	function colonistHappyChange(planet, env, state, hissingShips) {
		if (state.clans <= 0) {
			return 0;
		}
		let change = Math.min(100 - state.colonistHappy, hissingShips * HISS_PER_SHIP);
		const climate = env.ownerRaceId === Race.Crystal ? 3 * (100 - planet.temp) : 3 * Math.abs(planet.temp - 50);
		change += Math.trunc(
			(1000 - 80 * state.colonistTaxRate - Math.sqrt(state.clans) - (state.mines + state.factories) / 3 - climate) / 100
		);
		if (planet.ispleasureplanet) {
			change += 20;
		}
		if (planet.developmentlevel) {
			change += planet.developmentlevel;
		}
		return change;
	}

	/** Native happiness change from taxes and conditions, plus any hissing ships. */
	function nativeHappyChange(planet, env, state, hissingShips) {
		if (planet.nativeclans <= 0 || env.ownerRaceId === Race.Horwasp) {
			return 0;
		}
		let change = Math.min(100 - state.nativeHappy, hissingShips * HISS_PER_SHIP);
		change += Math.trunc(
			(1000 - Math.sqrt(planet.nativeclans) - state.nativeTaxRate * 85 - Math.trunc((state.factories + state.mines) / 2) - 50 * (10 - planet.nativegovernment)) / 100
		);
		if (planet.nativetype === NativeRace.Avian) {
			change += 10;
		}
		if (planet.ispleasureplanet) {
			change -= 3;
		}
		return change;
	}

	/** Megacredits from colonists. Mirrors vgap.colonistTaxAmount. */
	function colonistTaxAmount(env, state) {
		const tax = Math.round((state.colonistTaxRate * state.clans) / 1000);
		return Math.min(MAX_TAX_INCOME, Math.floor(tax * env.taxBonus * env.colonistTaxAdjustment));
	}

	/**
	 * Megacredits from natives, never more than the colonist clans unless `possible` is set (what
	 * they would pay with enough colonists). Mirrors vgap.nativeTaxAmount.
	 */
	function nativeTaxAmount(planet, env, state, possible) {
		if (planet.nativeclans <= 0 || planet.nativetype === NativeRace.Amorphous) {
			return 0;
		}
		let rate = state.nativeTaxRate;
		if (env.ownerRaceId === Race.Cyborg) {
			rate = Math.min(rate, env.cyborgMaxNativeTaxRate);
		}
		let tax = Math.round((((rate * planet.nativetaxvalue) / 100) * planet.nativeclans) / 1000);
		if (!possible) {
			tax = Math.min(tax, state.clans);
		}
		tax = Math.floor(tax * env.taxBonus * env.nativeTaxAdjustment);
		if (planet.nativetype === NativeRace.Insectoid) {
			tax *= 2;
		}
		return Math.min(MAX_TAX_INCOME, tax);
	}

	function clampHappiness(value) {
		return Math.max(-300, Math.min(100, value));
	}

	/**
	 * One turn's happiness and taxes the way the host does it: a rate drops to 0 when happiness is
	 * below 30, happiness then changes (clamped to -300..100), and taxes are raised (capped at 5000).
	 */
	function taxTurn(planet, env, state, hissingShips) {
		const next = Object.assign({}, state);
		if (env.ownerRaceId === Race.Horwasp) {
			next.colonistHappy = 70;
			if (planet.nativeclans > 0) {
				next.nativeHappy = 70;
			}
		} else {
			if (next.colonistHappy < 30) {
				next.colonistTaxRate = 0;
			}
			if (next.nativeHappy < 30) {
				next.nativeTaxRate = 0;
			}
		}
		const colonistChange = env.ownerRaceId === Race.Horwasp ? 0 : colonistHappyChange(planet, env, next, hissingShips);
		const nativeChange = nativeHappyChange(planet, env, next, hissingShips);
		next.colonistHappy = clampHappiness(next.colonistHappy + colonistChange);
		next.nativeHappy = clampHappiness(next.nativeHappy + nativeChange);

		const colonistTax = colonistTaxAmount(env, next);
		return {
			state: next,
			colonistChange: colonistChange,
			nativeChange: nativeChange,
			megacredits: Math.min(MAX_TAX_INCOME, colonistTax + nativeTaxAmount(planet, env, next, false)),
			megacreditsPossible: Math.min(MAX_TAX_INCOME, colonistTax + nativeTaxAmount(planet, env, next, true)),
		};
	}

	/**
	 * How one group's happiness and income respond to its tax rate this turn, or null when there are
	 * no natives to tax (none, or Amorphous natives, who pay nothing).
	 */
	function groupRates(group, planet, env, state, hissingShips) {
		const native = group === "native";
		if (native && (planet.nativeclans <= 0 || planet.nativetype === NativeRace.Amorphous)) {
			return null;
		}
		const at = (rate) => (native ? Object.assign({}, state, { nativeTaxRate: rate }) : Object.assign({}, state, { colonistTaxRate: rate }));
		const happyChange = (rate) =>
			native ? nativeHappyChange(planet, env, at(rate), hissingShips) : colonistHappyChange(planet, env, at(rate), hissingShips);
		// Colonist and native taxes together are capped, so only what the other group leaves under the cap is collected.
		const otherIncome = native ? colonistTaxAmount(env, state) : nativeTaxAmount(planet, env, state, false);
		const income = (rate) =>
			Math.min(MAX_TAX_INCOME - otherIncome, native ? nativeTaxAmount(planet, env, at(rate), false) : colonistTaxAmount(env, at(rate)));
		// Several rates can raise the same amount: use the lowest of them so happiness isn't lost for nothing.
		const lowestRateForIncome = (rate) => {
			const amount = income(rate);
			while (rate > 0 && income(rate - 1) >= amount) {
				rate--;
			}
			return rate;
		};
		const rateForHappyChange = (change) => {
			for (let rate = 100; rate > 0; rate--) {
				if (happyChange(rate) >= change) {
					return lowestRateForIncome(rate);
				}
			}
			return 0;
		};
		const maxIncome = income(100);
		let maxIncomeRate = 0;
		while (maxIncomeRate < 100 && income(maxIncomeRate) < maxIncome) {
			maxIncomeRate++;
		}
		return {
			happy: native ? state.nativeHappy : state.colonistHappy,
			happyChange: happyChange,
			rateForHappyChange: rateForHappyChange,
			maxIncomeRate: maxIncomeRate,
			maxIncomeChange: happyChange(maxIncomeRate),
		};
	}

	/** The tax rate an auto-tax method sets for one group at the start of a turn. */
	function autoTaxRate(method, group, planet, env, state, hissingShips) {
		const native = group === "native";
		const rates = groupRates(group, planet, env, state, hissingShips);
		if (!rates) {
			return 0;
		}
		const clans = native ? planet.nativeclans : state.clans;
		const maxPop = native ? nativeGrowthMax(planet) : maxClansForClimate(planet, env);
		// At max population growth no longer matters: tax down to maxPopHappy.
		if (method.maxPopHappy && clans >= maxPop) {
			return rates.happy + rates.maxIncomeChange >= method.maxPopHappy
				? rates.maxIncomeRate
				: rates.rateForHappyChange(method.maxPopHappy - rates.happy);
		}
		const maxHappyChange = rates.happyChange(0);
		const minTarget = method.minHappy + method.minOffset * maxHappyChange;
		const maxTarget = method.maxHappy + method.maxOffset * maxHappyChange;
		// Let happiness recover while a turn untaxed won't take it past the top target.
		if (rates.happy + maxHappyChange <= maxTarget) {
			return 0;
		}
		return rates.happy + rates.maxIncomeChange >= minTarget ? rates.maxIncomeRate : rates.rateForHappyChange(minTarget - rates.happy);
	}

	/**
	 * Tax To Growth: the highest rate that raises full income while leaving happiness where one
	 * untaxed turn brings it back to 70, the lowest happiness at which the population grows.
	 */
	function taxToGrowthRate(group, planet, env, state, hissingShips) {
		const rates = groupRates(group, planet, env, state, hissingShips);
		if (!rates) {
			return 0;
		}
		const target = GROWTH_HAPPY - rates.happyChange(0);
		return rates.happy + rates.maxIncomeChange >= target ? rates.maxIncomeRate : rates.rateForHappyChange(target - rates.happy);
	}

	// =============================================================================================
	// Structures
	// =============================================================================================

	/** Most structures of a kind the clans can run. Mirrors vgap.maxBuilding. */
	function maxBuilding(clans, baseAmount) {
		return clans <= baseAmount ? clans : Math.floor(baseAmount + Math.sqrt(clans - baseAmount));
	}

	/** "Factories +10, Mines +20, Defense +5" (kinds with 0 are left out). */
	function formatStructures(counts) {
		return STRUCTURE_KINDS.filter((kind) => counts[kind] > 0)
			.map((kind) => STRUCTURES[kind].label + " +" + counts[kind])
			.join(", ");
	}

	// =============================================================================================
	// Starbase tech and stock
	// =============================================================================================

	/** Cost of raising a starbase tech level from `from` to `to`. Mirrors vgap.sb.calcTechCost. */
	function techCost(from, to) {
		let cost = 0;
		for (let level = from; level < to; level++) {
			cost += level * 100;
		}
		return cost;
	}

	/** Free tech a new starbase starts with, set by the planet's natives. */
	function newStarbaseTech(planet) {
		const tech = { Hull: 1, Engine: 1, Beam: 1, Torp: 1 };
		if (planet.nativeclans <= 0) {
			return tech;
		}
		switch (planet.nativetype) {
			case NativeRace.Humanoid:
				return Object.assign(tech, { Hull: MAX_TECH_LEVEL });
			case NativeRace.Ghipsoldal:
				return Object.assign(tech, { Engine: MAX_TECH_LEVEL });
			case NativeRace.Amphibian:
				return Object.assign(tech, { Beam: MAX_TECH_LEVEL });
			case NativeRace.Siliconoid:
				return Object.assign(tech, { Torp: MAX_TECH_LEVEL });
			case NativeRace.Ranine:
				return { Hull: RANINE_TECH_LEVEL, Engine: RANINE_TECH_LEVEL, Beam: RANINE_TECH_LEVEL, Torp: RANINE_TECH_LEVEL };
			default:
				return tech;
		}
	}

	/**
	 * Starbase tech on a turn: the starbase's levels (the planet's free native tech when there is no
	 * starbase yet), raised by the planet's Upgrade Starbase orders up to that turn, except the one
	 * with `excludeId`.
	 */
	function startingTech(planet, onTurn, excludeId) {
		const sb = findStarbase(planet.id);
		const tech = sb
			? { Hull: sb.hulltechlevel, Engine: sb.enginetechlevel, Beam: sb.beamtechlevel, Torp: sb.torptechlevel }
			: newStarbaseTech(planet);
		for (const order of store.ordersForPlanet(planet.id)) {
			if (order.type !== OrderType.UpgradeBase || order.turn > onTurn || order.id === excludeId) {
				continue;
			}
			for (const upgrade of order.upgrades) {
				tech[upgrade.area] = Math.max(tech[upgrade.area], upgrade.to);
			}
		}
		return tech;
	}

	/** The upgrades needed to bring `from` up to `to`, one per area that goes up. */
	function techUpgradeLines(from, to) {
		return TECH_AREAS.filter((area) => (to[area] || 0) > from[area]).map((area) => ({
			area: area,
			from: from[area],
			to: to[area],
			megacredits: techCost(from[area], to[area]),
		}));
	}

	/** "Tech: Hull 1→5, Engine 1→9" */
	function formatTechUpgrades(upgrades) {
		return "Tech: " + upgrades.map((u) => u.area + " " + u.from + "→" + u.to).join(", ");
	}

	/** Parts in the planet's starbase stock, less those held for the ship it is already building. */
	function availableStock(planet, stockType, partId) {
		const sb = findStarbase(planet.id);
		if (!sb) {
			return 0;
		}
		const inStock = vgap.stock
			.filter((s) => s.starbaseid === sb.id && s.stocktype === stockType && s.stockid === partId)
			.reduce((sum, s) => sum + s.amount, 0);
		return Math.max(0, inStock - queuedBuildParts(sb, stockType, partId));
	}

	/** How many of a part the ship queued at the starbase uses. */
	function queuedBuildParts(sb, stockType, partId) {
		if (!sb.isbuilding) {
			return 0;
		}
		switch (stockType) {
			case StockType.Hull:
				return sb.buildhullid === partId ? 1 : 0;
			case StockType.Engine: {
				const hull = findHull(sb.buildhullid);
				return sb.buildengineid === partId ? (hull ? hull.engines : 0) : 0;
			}
			case StockType.Beam:
				return sb.buildbeamid === partId ? sb.buildbeamcount : 0;
			case StockType.Launcher:
				return sb.buildtorpedoid === partId ? sb.buildtorpcount : 0;
			default:
				return 0;
		}
	}

	/** Cost of `wanted` parts when `fromStock` of them are already on hand and not paid for. */
	function costLine(label, wanted, fromStock, part) {
		const used = Math.min(wanted, fromStock);
		const paid = wanted - used;
		return {
			label: label + ": " + part.name,
			count: wanted,
			fromStock: used,
			megacredits: part.cost * paid,
			duranium: part.duranium * paid,
			tritanium: part.tritanium * paid,
			molybdenum: part.molybdenum * paid,
		};
	}

	function costTotal(lines) {
		return lines.reduce(
			(sum, l) => ({
				megacredits: sum.megacredits + l.megacredits,
				duranium: sum.duranium + l.duranium,
				tritanium: sum.tritanium + l.tritanium,
				molybdenum: sum.molybdenum + l.molybdenum,
			}),
			{ megacredits: 0, duranium: 0, tritanium: 0, molybdenum: 0 }
		);
	}

	/** A torpedo type as a launcher part (its launcher cost is what a tube costs). */
	function launcherPart(torpedo) {
		return Object.assign({}, torpedo, { cost: torpedo.launchercost });
	}

	/**
	 * Hulls the planet's owner can build: their active hulls, or their race's base hulls if none are
	 * listed. An unowned planet builds the player's hulls. Ordered by tech level, then id.
	 */
	function availableHulls(planet) {
		const ownerId = planet.ownerid > 0 ? planet.ownerid : playerId();
		const owner = findPlayer(ownerId);
		const race = owner ? vgap.races.find((r) => r.id === owner.raceid) : null;
		const ids = parseIds(owner && owner.activehulls) || parseIds(race && race.basehulls) || new Set();
		return vgap.hulls.filter((h) => ids.has(h.id)).sort((a, b) => a.techlevel - b.techlevel || a.id - b.id);
	}

	function parseIds(list) {
		const ids = String(list || "")
			.split(",")
			.filter((id) => id.trim() !== "")
			.map(Number);
		return ids.length ? new Set(ids) : null;
	}

	/** Parts ordered by tech level, then id. */
	function byTech(parts) {
		return parts.slice().sort((a, b) => a.techlevel - b.techlevel || a.id - b.id);
	}

	/** "Meteor Class Blockade Runner" -> "Meteor". */
	function shortHullName(name) {
		return name.trim().split(/\s+/)[0];
	}

	/** "Transwarp Drive" -> "Transwarp", "Nova Drive 5" -> "Nova 5". */
	function shortEngineName(name) {
		return name.replace(/\s*\bDrive\b\s*/, " ").trim();
	}

	/** "X-Ray Laser" -> "X-Ray"; a plain "Laser" stays "Laser". */
	function shortBeamName(name) {
		return name.includes(" ") ? name.replace(/\s+Laser$/, "") : name;
	}

	/** "Mark 4 Photon" -> "Mark 4". */
	function shortTorpedoName(name) {
		return name.replace(/\s+Photon$/, "");
	}

	// =============================================================================================
	// Storage
	//
	// One localStorage entry per game and player slot, "PlanetForecastPlugin.<gameId>.<slot>",
	// holding that game's plans as JSON:
	//   orders:    planned orders; each has id, type, planetId and turn, plus fields by type:
	//     shipTransfer: shipId, atTurnEnd, cargo {neutronium, duranium, tritanium, molybdenum, supplies,
	//                   megacredits, clans} as the planet's gain (negative is loaded onto the ship)
	//     shipToShip:   planetId null, shipId, fromShipId, atTurnEnd, cargo (as shipTransfer) as
	//                   shipId's gain, taken from fromShipId (negative moves cargo to fromShipId)
	//     structures:   factories, mines, defense (built that turn)
	//     buildBase:    starbaseType
	//     upgradeBase:  upgrades [{area, from, to, megacredits}], linkedTo (the build or refit
	//                   order it was saved with, or null)
	//     buildShip:    hullId, engineId, engineCount, beamId, beamCount, torpedoId,
	//                   launcherCount, cost
	//     clone:        shipId, shipName, hullId, engineId, engineCount, beamId, beamCount,
	//                   torpedoId, torpCount, cost
	//     refit:        shipId, areas [{area, partId, from, to}], stock [{kind, partId, count}], cost
	//     alchemy:      planetId null, shipId, turn to toTurn (the turns the ship's alchemy runs),
	//                   mode (a Merlin's: all, ald, alt, alm, nad, nat, nam; refineries use all)
	//   movePlans: predicted movements of other players' ships on the turn they were made: shipId,
	//              turn, warp, waypoints [{x, y}] (the first is the target)
	//   taxTurns:  one record per planet and turn with tax events: nativeTaxRate and
	//              colonistTaxRate (null to keep the rate carried in), hissing (ships),
	//              ladyRoyale (MC a turn from then on, or null to carry on), events (other
	//              event type ids, recorded only)
	// Orders, movement plans and tax turns before the game's latest turn are removed whenever the game
	// is loaded.
	// Plugin settings shared by every game are kept under "PlanetForecastPlugin.settings".
	// =============================================================================================

	const store = {
		key: null,
		data: null,

		emptyData() {
			return { version: STORAGE_VERSION, nextId: 1, orders: [], taxTurns: [], movePlans: [] };
		},

		/** Loads the plans for the loaded game and player. */
		load() {
			this.key = STORAGE_PREFIX + vgap.gameId + "." + playerId();
			let data = null;
			try {
				data = JSON.parse(localStorage.getItem(this.key) || "null");
			} catch (e) {
				console.log("PlanetForecast: could not read stored plans.", e);
			}
			if (!data || typeof data !== "object" || !Array.isArray(data.orders)) {
				data = this.emptyData();
			}
			data.taxTurns = Array.isArray(data.taxTurns) ? data.taxTurns : [];
			data.movePlans = Array.isArray(data.movePlans) ? data.movePlans : [];
			// Parts set for other players' ships by earlier versions are no longer used.
			const hadLoadouts = "loadouts" in data;
			delete data.loadouts;
			this.data = data;
			if (hadLoadouts) {
				this.save();
			}
			this.prune();
		},

		/**
		 * Drops orders and tax turns from before the game's latest turn and writes storage; they can
		 * no longer happen. When an older turn is loaded, the latest turn is still the cut-off.
		 */
		prune() {
			if (!this.data) {
				return;
			}
			const turn = Math.max(currentTurn(), vgap.nowTurn || 0);
			// An alchemy order runs on to its last turn.
			const orders = this.data.orders.filter((o) => (o.toTurn != null ? Math.max(o.turn, o.toTurn) : o.turn) >= turn);
			const taxTurns = this.data.taxTurns.filter((t) => t.turn >= turn);
			const movePlans = (this.data.movePlans || []).filter((p) => p.turn >= turn);
			if (orders.length !== this.data.orders.length || taxTurns.length !== this.data.taxTurns.length || movePlans.length !== (this.data.movePlans || []).length) {
				this.data.orders = orders;
				this.data.taxTurns = taxTurns;
				this.data.movePlans = movePlans;
				this.save();
			}
		},

		/** Writes the plans; a game with no plans has its entry removed. Returns false if storage is full. */
		save() {
			if (!this.key) {
				return false;
			}
			const data = this.data;
			try {
				if (!data.orders.length && !data.taxTurns.length && !(data.movePlans || []).length) {
					localStorage.removeItem(this.key);
					return true;
				}
				const race = vgap.getRace(vgap.player.raceid);
				data.version = STORAGE_VERSION;
				data.gameName = vgap.game ? vgap.game.name : "";
				data.playerName = vgap.player.username;
				data.raceName = race ? race.shortname : "";
				data.turn = currentTurn();
				localStorage.setItem(this.key, JSON.stringify(data));
				return true;
			} catch (e) {
				console.log("PlanetForecast: could not save plans.", e);
				alert("The browser's local storage is full, so the plan could not be saved.\n\nUse Forecast » Storage on the dashboard to delete plans for old games.");
				return false;
			}
		},

		nextId() {
			return this.data.nextId++;
		},

		orders() {
			return this.data ? this.data.orders : [];
		},

		getOrder(id) {
			return this.orders().find((o) => o.id === id) || null;
		},

		/** The planet's orders from the current turn on, by turn then id. */
		ordersForPlanet(planetId) {
			return this.orders()
				.filter((o) => o.planetId === planetId && o.turn >= currentTurn())
				.sort((a, b) => a.turn - b.turn || a.id - b.id);
		},

		/** A ship's transfers at every planet and with other ships from the current turn on. */
		shipTransfers(shipId) {
			return this.orders()
				.filter(
					(o) =>
						o.turn >= currentTurn() &&
						((o.type === OrderType.ShipTransfer && o.shipId === shipId) || (o.type === OrderType.ShipToShip && (o.shipId === shipId || o.fromShipId === shipId)))
				)
				.sort((a, b) => a.turn - b.turn || Number(!!a.atTurnEnd) - Number(!!b.atTurnEnd) || a.id - b.id);
		},

		/** A ship's planned alchemy that runs on to the current turn or later, by first turn. */
		alchemyOrders(shipId) {
			return this.orders()
				.filter((o) => o.type === OrderType.Alchemy && o.shipId === shipId && (o.toTurn != null ? o.toTurn : o.turn) >= currentTurn())
				.sort((a, b) => a.turn - b.turn || a.id - b.id);
		},

		/** Orders saved with another order (tech upgrades saved with a build or refit). */
		linkedOrders(id) {
			return this.orders().filter((o) => o.linkedTo === id);
		},

		/**
		 * Saves orders (new ones, without an id, are given one; others replace the stored order) and
		 * removes the ids listed, then writes storage once. Returns the saved orders.
		 */
		saveOrders(orders, removeIds) {
			const saved = [];
			for (const order of orders) {
				if (!order.id) {
					order.id = this.nextId();
					this.data.orders.push(order);
				} else {
					const index = this.data.orders.findIndex((o) => o.id === order.id);
					if (index >= 0) {
						this.data.orders[index] = order;
					} else {
						this.data.orders.push(order);
					}
				}
				saved.push(order);
			}
			const remove = new Set(removeIds || []);
			if (remove.size) {
				this.data.orders = this.data.orders.filter((o) => !remove.has(o.id));
			}
			this.save();
			return saved;
		},

		/** Removes an order and the orders saved with it. */
		removeOrder(id) {
			const ids = [id].concat(this.linkedOrders(id).map((o) => o.id));
			this.saveOrders([], ids);
		},

		/** The planet's tax turns from the current turn on, by turn. */
		taxTurnsForPlanet(planetId) {
			return (this.data ? this.data.taxTurns : [])
				.filter((t) => t.planetId === planetId && t.turn >= currentTurn())
				.sort((a, b) => a.turn - b.turn);
		},

		/** Replaces the planet's tax turns on the given turns with the records given (none clears them). */
		replaceTaxTurns(planetId, turns, records) {
			const clear = new Set(turns);
			this.data.taxTurns = this.data.taxTurns
				.filter((t) => !(t.planetId === planetId && clear.has(t.turn)))
				.concat(records.filter((r) => !isEmptyTaxTurn(r)));
			this.save();
		},

		/** Movement plans for other players' ships made on the current turn. */
		movePlans() {
			return (this.data && this.data.movePlans ? this.data.movePlans : []).filter((p) => p.turn === currentTurn());
		},

		/** The ship's movement plan for the current turn, or null. */
		movePlan(shipId) {
			return this.movePlans().find((p) => p.shipId === shipId) || null;
		},

		/** Saves the ship's movement plan for the current turn, replacing any it had. */
		saveMovePlan(plan) {
			this.data.movePlans = (this.data.movePlans || []).filter((p) => !(p.shipId === plan.shipId && p.turn === plan.turn)).concat([plan]);
			this.save();
		},

		removeMovePlan(shipId) {
			this.data.movePlans = (this.data.movePlans || []).filter((p) => !(p.shipId === shipId && p.turn === currentTurn()));
			this.save();
		},

		/** Every game and player slot with plans in storage. */
		entries() {
			const entries = [];
			for (let i = 0; i < localStorage.length; i++) {
				const key = localStorage.key(i);
				const match = /^PlanetForecastPlugin\.(\d+)\.(\d+)$/.exec(key || "");
				if (!match) {
					continue;
				}
				const raw = localStorage.getItem(key) || "";
				let data = {};
				try {
					data = JSON.parse(raw) || {};
				} catch (e) {
					data = {};
				}
				entries.push({
					key: key,
					gameId: Number(match[1]),
					slot: Number(match[2]),
					gameName: data.gameName || "?",
					playerName: data.playerName || "?",
					raceName: data.raceName || "?",
					turn: data.turn || "?",
					orders: Array.isArray(data.orders) ? data.orders.length : 0,
					taxTurns: Array.isArray(data.taxTurns) ? data.taxTurns.length : 0,
					size: (key.length + raw.length) * 2,
				});
			}
			return entries.sort((a, b) => b.gameId - a.gameId || a.slot - b.slot);
		},

		/** Removes a stored entry; the loaded game's plans are cleared too if it is that entry. */
		removeEntry(key) {
			localStorage.removeItem(key);
			if (key === this.key) {
				this.data = this.emptyData();
			}
		},
	};

	/** Settings shared by every game. */
	const settings = {
		values: null,
		defaults: { turnsToForecast: 30, collapsed: true, moveCollapsed: true, planetTab: "forecast" },

		get(name) {
			if (!this.values) {
				try {
					this.values = Object.assign({}, this.defaults, JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"));
				} catch (e) {
					this.values = Object.assign({}, this.defaults);
				}
				// The forecast panel starts minimized each time the page loads; showing or hiding it
				// then holds until the page is reloaded.
				this.values.collapsed = true;
				this.values.moveCollapsed = true;
			}
			return this.values[name];
		},

		set(name, value) {
			this.get(name);
			this.values[name] = value;
			try {
				localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.values));
			} catch (e) {
				// Storage is full; the setting just won't persist.
			}
		},
	};

	function isEmptyTaxTurn(record) {
		return (
			record.nativeTaxRate == null &&
			record.colonistTaxRate == null &&
			!record.hissing &&
			record.ladyRoyale == null &&
			!(record.events && record.events.length)
		);
	}

	// =============================================================================================
	// Orders
	// =============================================================================================

	/** What an order changes on its planet: resources (negative is spent) and structures built. */
	function orderEffect(order) {
		const effect = { neutronium: 0, duranium: 0, tritanium: 0, molybdenum: 0, megacredits: 0, supplies: 0, clans: 0, factories: 0, mines: 0, defense: 0 };
		switch (order.type) {
			case OrderType.ShipTransfer:
				for (const c of CARGO) {
					effect[c.key] = (order.cargo && order.cargo[c.key]) || 0;
				}
				break;
			case OrderType.Structures:
				for (const kind of STRUCTURE_KINDS) {
					effect[kind] = order[kind] || 0;
					effect.megacredits -= effect[kind] * STRUCTURES[kind].megacredits;
					effect.supplies -= effect[kind] * STRUCTURES[kind].supplies;
				}
				break;
			case OrderType.BuildBase: {
				const type = starbaseType(order.starbaseType);
				effect.duranium = -type.duranium;
				effect.tritanium = -type.tritanium;
				effect.molybdenum = -type.molybdenum;
				effect.megacredits = -type.megacredits;
				break;
			}
			case OrderType.UpgradeBase:
				effect.megacredits = -order.upgrades.reduce((sum, u) => sum + u.megacredits, 0);
				break;
			default: {
				const cost = order.cost || {};
				effect.duranium = -(cost.duranium || 0);
				effect.tritanium = -(cost.tritanium || 0);
				effect.molybdenum = -(cost.molybdenum || 0);
				effect.megacredits = -(cost.megacredits || 0);
			}
		}
		return effect;
	}

	function starbaseType(id) {
		return STARBASE_TYPES.find((t) => t.id === id) || STARBASE_TYPES[0];
	}

	/** The ship, hull or starbase type an order is about, as the forecast shows it. */
	function orderEntityId(order) {
		switch (order.type) {
			case OrderType.ShipTransfer:
			case OrderType.Clone:
			case OrderType.Refit:
				return order.shipId || 0;
			case OrderType.BuildShip:
				return order.hullId;
			case OrderType.BuildBase:
				return order.starbaseType;
			default:
				return 0;
		}
	}

	/** An order's description, e.g. "Meteor Transwarp X-Ray Mark 4" or "Factories +10". */
	function orderText(order) {
		switch (order.type) {
			case OrderType.BuildShip:
				return buildShipDescription(order);
			case OrderType.Structures:
				return formatStructures(order);
			case OrderType.BuildBase:
				return starbaseType(order.starbaseType).name;
			case OrderType.UpgradeBase:
				return formatTechUpgrades(order.upgrades);
			case OrderType.Refit:
				return refitDescription(order);
			case OrderType.Clone:
				return cloneDescription(order);
			default:
				return ORDER_TYPE_NAMES[order.type] || order.type;
		}
	}

	/** The label for an order in an order list: the ship design for a ship build, otherwise its type. */
	function orderLabel(order) {
		return order.type === OrderType.BuildShip ? buildShipDescription(order) : ORDER_TYPE_NAMES[order.type] || order.type;
	}

	/** e.g. "Meteor Transwarp X-Ray Mark 4". */
	function buildShipDescription(spec) {
		const hull = findHull(spec.hullId);
		if (!hull) {
			return "Ship";
		}
		const parts = [shortHullName(hull.name)];
		const engine = vgap.getEngine(spec.engineId);
		const beam = vgap.getBeam(spec.beamId);
		const torpedo = vgap.getTorpedo(spec.torpedoId);
		if (engine && spec.engineCount > 0) {
			parts.push(shortEngineName(engine.name));
		}
		if (beam && spec.beamCount > 0) {
			parts.push(shortBeamName(beam.name));
		}
		if (torpedo && spec.launcherCount > 0) {
			parts.push(shortTorpedoName(torpedo.name));
		}
		return parts.join(" ");
	}

	/** e.g. "Clone S42 USS Enterprise (Missouri Class Battleship): Engines 6× Transwarp Drive, Beams 8× Heavy Disruptor". */
	function cloneDescription(order) {
		const hull = findHull(order.hullId);
		const engine = vgap.getEngine(order.engineId);
		const beam = vgap.getBeam(order.beamId);
		const torpedo = vgap.getTorpedo(order.torpedoId);
		const parts = [
			engine && order.engineCount > 0 ? "Engines " + order.engineCount + "× " + engine.name : "",
			beam && order.beamCount > 0 ? "Beams " + order.beamCount + "× " + beam.name : "",
			torpedo && order.torpCount > 0 ? "Torp tubes " + order.torpCount + "× " + torpedo.name : "",
		].filter((p) => !!p);
		const head = "Clone S" + order.shipId + (order.shipName ? " " + order.shipName : "") + " (" + (hull ? hull.name : "unknown hull") + ")";
		return parts.length ? head + ": " + parts.join(", ") : head;
	}

	/** e.g. "Clone S42 Missouri Class Battleship", for the Build column. */
	function cloneSummary(order) {
		const hull = findHull(order.hullId);
		return "Clone S" + order.shipId + (hull ? " " + hull.name : "");
	}

	const REFIT_AREA_LABELS = { engines: "Engines", beams: "Beams", torps: "Torp tubes" };
	const REFIT_AREA_SHORT = { engines: "Engine", beams: "Beam", torps: "Torp" };
	const STOCK_LABELS = { Engine: "Engine", Beam: "Beam", Torp: "Torp tube" };
	const STOCK_TYPES = { Engine: StockType.Engine, Beam: StockType.Beam, Torp: StockType.Launcher };

	function stockParts(kind) {
		if (kind === "Engine") {
			return byTech(vgap.engines);
		}
		if (kind === "Beam") {
			return byTech(vgap.beams);
		}
		return byTech(vgap.torpedos.map(launcherPart));
	}

	/**
	 * e.g. "Engines: Transwarp Drive (5→9), Beams: Heavy Disruptor (1→10); Stock: Beam Heavy
	 * Disruptor ×10". The brackets are the tech of the part fitted now (0 for none) and of the refit's.
	 */
	function refitDescription(order) {
		const refit = order.areas
			.map((a) => {
				const part = stockParts(areaStockKind(a.area)).find((p) => p.id === a.partId);
				return REFIT_AREA_LABELS[a.area] + ": " + (part ? part.name : "?") + " (" + a.from + "→" + a.to + ")";
			})
			.join(", ");
		const stock = order.stock
			.map((s) => {
				const part = stockParts(s.kind).find((p) => p.id === s.partId);
				return STOCK_LABELS[s.kind] + " " + (part ? part.name : "?") + " ×" + s.count;
			})
			.join(", ");
		return stock ? (refit || "No refit") + "; Stock: " + stock : refit;
	}

	/**
	 * The parts a Super Refit installs on its ship: per refitted area, the part and how many of it,
	 * less matching parts already on the ship. Empty when the ship or its hull isn't in the turn.
	 */
	function refitPartsNeeded(order) {
		const ship = order.shipId > 0 ? findShip(order.shipId) : null;
		const hull = ship ? findHull(ship.hullid) : null;
		if (!hull) {
			return [];
		}
		const fitted = {
			engines: { slots: hull.engines, id: ship.engineid, count: hull.engines },
			beams: { slots: hull.beams, id: ship.beamid, count: ship.beams },
			torps: { slots: hull.launchers, id: ship.torpedoid, count: ship.torps },
		};
		return order.areas
			.map((a) => {
				const f = fitted[a.area];
				const onShip = f && f.id === a.partId ? Math.min(f.slots, f.count || 0) : 0;
				return { kind: areaStockKind(a.area), partId: a.partId, count: f ? Math.max(0, f.slots - onShip) : 0 };
			})
			.filter((p) => p.count > 0);
	}

	function areaStockKind(area) {
		return area === "engines" ? "Engine" : area === "beams" ? "Beam" : "Torp";
	}

	/** "Beam 1→10, Engine 5→9" for the Build column, leaving out parts whose tech doesn't change. */
	function refitTechChanges(order) {
		return order.areas
			.filter((a) => a.from !== a.to)
			.map((a) => REFIT_AREA_SHORT[a.area] + " " + a.from + "→" + a.to)
			.join(", ");
	}

	/**
	 * An order as the forecast works with it: what it changes on the planet, when, and how it is
	 * described. Ship cargo can be moved at the start or the end of a turn; starbase orders happen
	 * at the end of the turn; structures are built during it.
	 */
	function toTransfer(order) {
		return Object.assign(orderEffect(order), {
			id: order.id,
			order: order,
			type: order.type,
			planetId: order.planetId,
			turn: order.turn,
			entityId: orderEntityId(order),
			text: orderText(order),
			atTurnEnd: order.type === OrderType.ShipTransfer ? !!order.atTurnEnd : order.type !== OrderType.Structures,
		});
	}

	// =============================================================================================
	// Order rules
	// =============================================================================================

	/**
	 * Why a transfer is left out of the forecast, or null when it counts. Only current-turn orders
	 * can be ignored: the loaded turn already reflects these actions, so counting them would double up.
	 */
	function ignoredReason(transfer, planet) {
		if (transfer.turn !== currentTurn()) {
			return null;
		}
		switch (transfer.type) {
			case OrderType.BuildShip: {
				const starbase = findStarbase(planet.id);
				return starbase && starbase.isbuilding ? "Ignored: the planet is already building a ship this turn." : null;
			}
			case OrderType.BuildBase:
				return planet.buildingstarbase ? "Ignored: the planet is already building a starbase this turn." : null;
			case OrderType.ShipTransfer:
				return shipTransferAlreadyDone(transfer, planet);
			default:
				return null;
		}
	}

	/**
	 * Why a current-turn ship transfer has already happened, or null when it still applies. The
	 * player's ship must be over the planet; it has dropped off once it no longer carries what the
	 * transfer drops onto the planet, and has loaded once it already carries everything the transfer
	 * takes from it. Another player's ship never counts as done.
	 */
	function shipTransferAlreadyDone(transfer, planet) {
		const ship = findShip(transfer.entityId);
		if (!ship || ship.ownerid !== playerId() || ship.x !== planet.x || ship.y !== planet.y) {
			return null;
		}
		// Amounts are the planet's view: positive is dropped onto the planet, negative is loaded onto the ship.
		const cargo = CARGO.map((c) => [transfer[c.key], shipCargo(ship)[c.key]]);
		if (cargo.some(([amount, carried]) => amount > 0 && carried < amount)) {
			return "Ignored: the ship is over the planet and no longer has the cargo to drop off, so this transfer has already happened.";
		}
		const loads = cargo.filter(([amount]) => amount < 0);
		if (loads.length && loads.every(([amount, carried]) => carried >= -amount)) {
			return "Ignored: the ship is over the planet and already carries the cargo to load, so this transfer has already happened.";
		}
		return null;
	}

	/** What the ship carries; another player's ship reports -1 for what can't be seen, counted as 0. */
	function shipCargo(ship) {
		const known = (value) => (ship ? Math.max(0, Number(value) || 0) : 0);
		return {
			neutronium: known(ship && ship.neutronium),
			duranium: known(ship && ship.duranium),
			tritanium: known(ship && ship.tritanium),
			molybdenum: known(ship && ship.molybdenum),
			supplies: known(ship && ship.supplies),
			megacredits: known(ship && ship.megacredits),
			clans: known(ship && ship.clans),
		};
	}

	/** Torpedoes or fighters aboard, 0 when unknown. */
	function shipAmmo(ship) {
		return ship ? Math.max(0, Number(ship.ammo) || 0) : 0;
	}

	/**
	 * The first turn the planet has a starbase to build ships with, or null when it has none and none
	 * is planned. A starbase is constructed at the end of its turn, so ships can be built from the next.
	 */
	function starbaseAvailableFrom(planet) {
		if (findStarbase(planet.id)) {
			return currentTurn();
		}
		const built = store
			.ordersForPlanet(planet.id)
			.filter((o) => o.type === OrderType.BuildBase)
			.map((o) => o.turn + 1);
		if (planet.buildingstarbase) {
			built.push(currentTurn() + 1);
		}
		return built.length ? Math.min.apply(null, built) : null;
	}

	/** Why a ship can't be built on the planet on the given turn for want of a starbase, or null. */
	function noStarbaseReason(shipTurn, planet) {
		const from = starbaseAvailableFrom(planet);
		if (from == null) {
			return "No starbase is available on turn " + shipTurn + ": none is planned for this planet.";
		}
		return shipTurn < from ? "No starbase is available on turn " + shipTurn + ": the first starbase is ready on turn " + from + "." : null;
	}

	/** True when the planet's starbase already builds or clones a ship on the turn (besides `excludeId`). */
	function turnHasShipBuild(planet, turn, excludeId) {
		return store
			.ordersForPlanet(planet.id)
			.some((o) => (o.type === OrderType.BuildShip || o.type === OrderType.Clone) && o.turn === turn && o.id !== excludeId);
	}

	/**
	 * The first turn from `fromTurn` on when the planet's starbase is free to build or clone a ship:
	 * it has a starbase by then, isn't already building one that turn, and has no ship build or clone
	 * planned for it. Gives up after 200 turns and returns `fromTurn`.
	 */
	function nextFreeBuildTurn(planet, fromTurn) {
		const starbase = findStarbase(planet.id);
		for (let turn = fromTurn; turn < fromTurn + 200; turn++) {
			const busyNow = turn === currentTurn() && starbase && starbase.isbuilding;
			if (!busyNow && !noStarbaseReason(turn, planet) && !turnHasShipBuild(planet, turn, null)) {
				return turn;
			}
		}
		return fromTurn;
	}

	// =============================================================================================
	// Forecast
	// =============================================================================================

	/** The planet's orders from the current turn on, as transfers. */
	function planetTransfers(planetId) {
		return store.ordersForPlanet(planetId).map(toTransfer);
	}

	/**
	 * The transfers the forecast uses: the planet's orders except those the loaded turn already
	 * reflects and the one with `excludeId` (being edited), plus cargo the player's ships are
	 * transferring to a planet the player does not control this turn.
	 */
	function forecastTransfers(planet, excludeId) {
		return shipTransfersToUncontrolledPlanet(planet).concat(
			planetTransfers(planet.id).filter((t) => t.id !== excludeId && ignoredReason(t, planet) == null)
		);
	}

	/**
	 * Cargo the player's ships are transferring to the planet this turn, as current-turn ship
	 * transfers. Only for a planet the player does not control: unloading onto the player's own
	 * planet is already in its values, but any other planet only receives it when the turn is processed.
	 */
	function shipTransfersToUncontrolledPlanet(planet) {
		if (planet.ownerid > 0 && planet.ownerid === playerId()) {
			return [];
		}
		return vgap.ships
			.filter((s) => s.ownerid === playerId() && s.transfertargettype === 1 && s.transfertargetid === planet.id)
			.map((s) => ({
				id: 0,
				order: null,
				type: OrderType.ShipTransfer,
				planetId: planet.id,
				turn: currentTurn(),
				entityId: s.id,
				text: "Ship Transfer",
				neutronium: s.transferneutronium || 0,
				duranium: s.transferduranium,
				tritanium: s.transfertritanium,
				molybdenum: s.transfermolybdenum,
				megacredits: s.transfermegacredits,
				supplies: s.transfersupplies,
				clans: s.transferclans,
				factories: 0,
				mines: 0,
				defense: 0,
				atTurnEnd: true,
			}));
	}

	/**
	 * Ship cargo picked up or dropped off at turn end changes the planet's totals on the next turn:
	 * a drop-off can only be used from then, and a pickup can still be spent on its own turn.
	 */
	function shipTransferTurn(transfer) {
		return transfer.atTurnEnd && transfer.type === OrderType.ShipTransfer ? transfer.turn + 1 : transfer.turn;
	}

	/** "Taxation, Hissing ×2, Lady Royale (50 MC)" for a tax turn, or "" when there is none. */
	function taxTurnLabel(record) {
		if (!record) {
			return "";
		}
		const parts = [];
		if (record.nativeTaxRate != null || record.colonistTaxRate != null) {
			parts.push("Taxation");
		}
		if (record.hissing > 0) {
			parts.push(record.hissing > 1 ? "Hissing ×" + record.hissing : "Hissing");
		}
		for (const type of OTHER_TAX_EVENTS) {
			if ((record.events || []).includes(type.id)) {
				parts.push(type.name);
			}
		}
		if (record.ladyRoyale != null) {
			parts.push("Lady Royale (" + record.ladyRoyale + " MC)");
		}
		return parts.join(", ");
	}

	/**
	 * One turn of taxes: applies the turn's tax events (its rates, its hissing ships, and the Lady
	 * Royale income it sets) and any override, then runs the host's happiness and tax step.
	 */
	function forecastTaxTurn(planet, env, state, record, ladyRoyale, override) {
		const next = Object.assign({}, state);
		let hissing = 0;
		if (record) {
			if (record.nativeTaxRate != null) {
				next.nativeTaxRate = record.nativeTaxRate;
			}
			if (record.colonistTaxRate != null) {
				next.colonistTaxRate = record.colonistTaxRate;
			}
			if (record.ladyRoyale != null) {
				ladyRoyale = record.ladyRoyale;
			}
			hissing = record.hissing || 0;
		}
		const result = taxTurn(planet, env, override ? override(next, hissing) : next, hissing);
		return {
			state: result.state,
			forecast: {
				events: taxTurnLabel(record),
				nativeTaxRate: result.state.nativeTaxRate,
				nativeHappyChange: result.nativeChange,
				nativeHappy: result.state.nativeHappy,
				colonistTaxRate: result.state.colonistTaxRate,
				colonistHappyChange: result.colonistChange,
				colonistHappy: result.state.colonistHappy,
				megacredits: result.megacredits,
				megacreditsPossible: result.megacreditsPossible,
				ladyRoyale: ladyRoyale,
			},
		};
	}

	/** Sums one resource across a turn's transfers, grouped by what the transfer is for. */
	function transferAmountsBySource(transfers, key) {
		const sums = { ship: 0, starbase: 0, shipTransfer: 0, structures: 0, other: 0, hasShip: false, hasStarbase: false };
		for (const t of transfers) {
			switch (t.type) {
				case OrderType.BuildShip:
				case OrderType.Clone:
				case OrderType.Refit:
					sums.ship += t[key];
					sums.hasShip = true;
					break;
				case OrderType.BuildBase:
				case OrderType.UpgradeBase:
					sums.starbase += t[key];
					sums.hasStarbase = true;
					break;
				case OrderType.ShipTransfer:
					sums.shipTransfer += t[key];
					break;
				case OrderType.Structures:
					sums.structures += t[key];
					break;
				default:
					sums.other += t[key];
			}
		}
		return sums;
	}

	/**
	 * Each entry of the Build column for one turn. A Super Refit shows as the ship and the tech change
	 * of each part, and the tech upgrade saved with it is left out; a clone shows its hull, with its
	 * loadout on hover.
	 */
	function buildEntries(turnTransfers) {
		const refitIds = new Set(turnTransfers.filter((t) => t.type === OrderType.Refit).map((t) => t.id));
		return turnTransfers
			.map((t) => {
				if (t.type === OrderType.Refit) {
					// A refit with no ship only builds parts into storage.
					return t.entityId
						? { text: ["S" + t.entityId, refitTechChanges(t.order)].filter((s) => !!s).join(" "), shipId: t.entityId }
						: { text: "Build stock", detail: t.text };
				}
				if (t.type === OrderType.Clone) {
					return { text: cloneSummary(t.order), detail: t.text };
				}
				if (t.type === OrderType.UpgradeBase && t.order.linkedTo != null && refitIds.has(t.order.linkedTo)) {
					return { text: "" };
				}
				if (t.type === OrderType.ShipTransfer) {
					return { text: "" };
				}
				return { text: t.text };
			})
			.filter((e) => !!e.text);
	}

	/** The Build column for one turn's orders (ship transfers and structures have their own columns). */
	function buildDescription(turnTransfers) {
		return buildEntries(turnTransfers)
			.map((e) => e.text)
			.join(", ");
	}

	/**
	 * The Build column for one turn, with its hover. When more than one ship is refitted the refits
	 * show as one "Refit Ships: S13, S21" entry; when entries are shortened the hover lists them in full.
	 */
	function buildCell(turnTransfers) {
		const entries = buildEntries(turnTransfers);
		const refits = entries.filter((e) => e.shipId != null);
		const compact =
			refits.length < 2
				? entries.map((e) => e.text)
				: entries
						.filter((e) => e.shipId == null || e === refits[0])
						.map((e) => (e === refits[0] ? "Refit Ships: " + refits.map((r) => "S" + r.shipId).join(", ") : e.text));
		const shortened = refits.length >= 2 || entries.some((e) => e.detail != null);
		return {
			text: compact.join(", "),
			tooltip: shortened ? entries.map((e) => e.detail || e.text).join("\n") : "",
		};
	}

	/**
	 * Builds one row per turn from the current turn to current + turnsToForecast. Each row is what
	 * the planet has on hand during that turn: its starting values plus every transfer up to and
	 * including that turn. What the end of a turn generates (mining, supplies less any eaten by
	 * overpopulated colonists, taxes, and cargo dropped at turn end) reaches the planet on the next
	 * row. Builds spend on their own turn. Once a mineral's ground reserve is exhausted,
	 * trans-uranium production adds a trickle back each turn.
	 */
	function buildForecastRows(planet, turnsToForecast, transfers, taxTurns, taxOverride) {
		planet = knownPlanet(planet);
		const firstTurn = currentTurn();
		const miningRate = miningRateFor(planet);
		const environment = planetEnvironment(planet);
		// planets.nu reports -1 for credits, supplies and clans on a planet nobody has colonized.
		const colonized = planet.ownerid > 0;
		const totals = {
			neutronium: planet.neutronium,
			duranium: planet.duranium,
			tritanium: planet.tritanium,
			molybdenum: planet.molybdenum,
			megacredits: colonized ? planet.megacredits : 0,
			supplies: colonized ? planet.supplies : 0,
			factories: planet.factories,
			mines: planet.mines,
		};
		const ground = { neutronium: planet.groundneutronium, duranium: planet.groundduranium, tritanium: planet.groundtritanium, molybdenum: planet.groundmolybdenum };
		const density = { neutronium: planet.densityneutronium, duranium: planet.densityduranium, tritanium: planet.densitytritanium, molybdenum: planet.densitymolybdenum };

		let clans = colonized ? planet.clans : 0;
		let nativeClans = planet.nativeclans;
		let pendingColonistGrowth = 0;
		let pendingNativeGrowth = 0;
		let pendingClansLost = 0;

		// Taxes start from the planet's own settings; each tax turn's rates run until the next one.
		let tax = {
			clans: clans,
			factories: planet.factories,
			mines: planet.mines,
			colonistTaxRate: planet.colonisttaxrate,
			nativeTaxRate: planet.nativetaxrate,
			colonistHappy: planet.colonisthappypoints,
			nativeHappy: planet.nativehappypoints,
		};
		let taxIncome = 0;
		let ladyRoyale = 0;
		let mined = { neutronium: 0, duranium: 0, tritanium: 0, molybdenum: 0 };
		let suppliesMade = 0;
		let suppliesEaten = 0;

		const rows = [];
		for (let turn = firstTurn; turn <= firstTurn + turnsToForecast; turn++) {
			const change = { neutronium: 0, duranium: 0, tritanium: 0, molybdenum: 0, megacredits: 0, supplies: 0, factories: 0, mines: 0 };
			const previous = rows.length ? rows[rows.length - 1] : null;
			const clansBefore = previous ? previous.population.clans : colonized ? planet.clans : 0;
			const nativeClansBefore = previous ? previous.population.nativeClans : planet.nativeclans;
			const arrived = turn > firstTurn;
			if (arrived) {
				clans = Math.max(0, clans + pendingColonistGrowth - pendingClansLost);
				nativeClans += pendingNativeGrowth;
				change.neutronium += mined.neutronium;
				change.duranium += mined.duranium;
				change.tritanium += mined.tritanium;
				change.molybdenum += mined.molybdenum;
				change.supplies += suppliesMade - suppliesEaten;
				change.megacredits += taxIncome;
			}
			const taxCollected = arrived ? taxIncome : 0;
			const minedArrived = arrived ? mined : { neutronium: 0, duranium: 0, tritanium: 0, molybdenum: 0 };
			const suppliesMadeArrived = arrived ? suppliesMade : 0;
			const suppliesEatenArrived = arrived ? suppliesEaten : 0;
			// The planet as it stands this turn, with its native clans forecast.
			const now = Object.assign({}, planet, { nativeclans: nativeClans });

			const turnTransfers = transfers.filter((x) => shipTransferTurn(x) === turn);
			clans = Math.max(0, clans + turnTransfers.reduce((sum, t) => sum + t.clans, 0));
			for (const t of turnTransfers) {
				change.neutronium += t.neutronium || 0;
				change.duranium += t.duranium;
				change.tritanium += t.tritanium;
				change.molybdenum += t.molybdenum;
				change.megacredits += t.megacredits;
				change.supplies += t.supplies;
				change.factories += t.factories;
				change.mines += t.mines;
			}

			// A megacredit shortfall is covered by selling supplies 1:1, MC being spent first. When MC and
			// supplies together can't cover it, nothing is sold and the shortfall shows as negative MC.
			const shortfall = -(totals.megacredits + change.megacredits);
			const suppliesSold = shortfall > 0 && totals.supplies + change.supplies >= shortfall ? shortfall : 0;
			change.megacredits += suppliesSold;
			change.supplies -= suppliesSold;

			const taxRecord = taxTurns.find((r) => r.turn === turn);
			const turnTax = forecastTaxTurn(
				now,
				environment,
				Object.assign({}, tax, { clans: clans, factories: totals.factories + change.factories, mines: totals.mines + change.mines }),
				taxRecord,
				ladyRoyale,
				taxOverride && ((state, hissing) => taxOverride(turn, now, environment, state, hissing))
			);
			tax = turnTax.state;
			ladyRoyale = turnTax.forecast.ladyRoyale;
			taxIncome = turnTax.forecast.megacredits + ladyRoyale;

			// Population growth follows taxes in the host order and uses the happiness they leave.
			pendingColonistGrowth = colonistGrowth(now, environment, clans, tax.colonistHappy, tax.colonistTaxRate);
			pendingNativeGrowth = nativeGrowth(now, environment, nativeClans, clans, tax.nativeHappy, tax.nativeTaxRate);

			// End of turn mining uses the mines on the planet once this turn's are built.
			const inGround = Object.assign({}, ground);
			mined = { neutronium: 0, duranium: 0, tritanium: 0, molybdenum: 0 };
			for (const mineral of MINED) {
				mined[mineral] = minedAmount(density[mineral], totals.mines + change.mines, miningRate, ground[mineral]);
				ground[mineral] -= mined[mineral];
				if (ground[mineral] <= 0) {
					ground[mineral] += transUraniumProduction(density[mineral]);
				}
			}

			// End of turn supplies: factories produce, then overpopulated colonists eat supplies and
			// die, then Amorphous natives eat clans.
			const suppliesOnHand = totals.supplies + change.supplies;
			suppliesMade = suppliesProduced(now, environment, totals.factories + change.factories, clans);
			const afterOverPopulation = overPopulation(now, environment, suppliesOnHand + suppliesMade, clans);
			suppliesEaten = suppliesOnHand + suppliesMade - afterOverPopulation.supplies;
			pendingClansLost = clans - Math.max(0, afterOverPopulation.clans - clansEatenByAmorphous(now));

			const cell = (key, tooltip) => {
				totals[key] += change[key];
				return { total: totals[key], change: change[key], tooltip: tooltip || "" };
			};
			const megacreditsTooltip = []
				.concat(taxCollected ? ["Taxes from last turn (" + signed(taxCollected) + ")"] : [])
				.concat(suppliesSold ? ["Supplies sold to cover MC (" + suppliesSold + ")"] : [])
				.join("\n");
			const mineralCell = (key) => {
				const bySource = transferAmountsBySource(turnTransfers, key);
				return cell(
					key,
					[
						"On Ground / In Ground (" + (totals[key] + change[key]) + "/" + inGround[key] + ")",
						"Mined last turn (" + signed(minedArrived[key]) + ")",
					]
						.concat(bySource.hasShip ? ["Spent building a Ship (" + signed(bySource.ship) + ")"] : [])
						.concat(bySource.hasStarbase ? ["Spent on building a Starbase (" + signed(bySource.starbase) + ")"] : [])
						.concat(["Transferred to or from ships (" + signed(bySource.shipTransfer) + ")"])
						.concat(bySource.structures !== 0 ? ["Spent building Structures (" + signed(bySource.structures) + ")"] : [])
						.concat(bySource.other !== 0 ? ["Other (" + signed(bySource.other) + ")"] : [])
						.concat(["Mined at turn end, arriving next turn (" + signed(mined[key]) + ")"])
						.join("\n")
				);
			};
			const suppliesBySource = transferAmountsBySource(turnTransfers, "supplies");
			const suppliesTooltip = []
				.concat(suppliesMadeArrived ? ["Produced last turn (" + signed(suppliesMadeArrived) + ")"] : [])
				.concat(suppliesEatenArrived ? ["Eaten by overpopulation last turn (" + signed(-suppliesEatenArrived) + ")"] : [])
				.concat(suppliesBySource.structures !== 0 ? ["Spent building Structures (" + signed(suppliesBySource.structures) + ")"] : [])
				.concat(suppliesBySource.hasShip ? ["Spent building a Ship (" + signed(suppliesBySource.ship) + ")"] : [])
				.concat(suppliesBySource.hasStarbase ? ["Spent on building a Starbase (" + signed(suppliesBySource.starbase) + ")"] : [])
				.concat(["Transferred to or from ships (" + signed(suppliesBySource.shipTransfer) + ")"])
				.concat(suppliesSold ? ["Sold to cover MC (" + signed(-suppliesSold) + ")"] : [])
				.concat(suppliesBySource.other !== 0 ? ["Other (" + signed(suppliesBySource.other) + ")"] : [])
				.join("\n");

			const build = buildCell(turnTransfers);
			rows.push({
				turn: turn,
				build: build.text,
				buildTooltip: build.tooltip,
				// Not shown in the forecast table; ship transfers pick up fuel from it.
				neutronium: cell("neutronium"),
				duranium: mineralCell("duranium"),
				tritanium: mineralCell("tritanium"),
				molybdenum: mineralCell("molybdenum"),
				megacredits: cell("megacredits", megacreditsTooltip),
				supplies: cell("supplies", suppliesTooltip),
				factories: cell("factories"),
				mines: cell("mines"),
				tax: Object.assign({}, turnTax.forecast, { turn: turn }),
				population: {
					turn: turn,
					clans: clans,
					clansChange: turn > firstTurn ? clans - clansBefore : 0,
					colonistMax: maxClansForClimate(now, environment),
					colonistHappy: tax.colonistHappy,
					colonistTaxRate: tax.colonistTaxRate,
					nativeClans: nativeClans,
					nativeClansChange: turn > firstTurn ? nativeClans - nativeClansBefore : 0,
					nativeMax: nativeGrowthMax(now),
					nativeHappy: tax.nativeHappy,
					nativeTaxRate: tax.nativeTaxRate,
				},
			});
		}
		return rows;
	}

	/** Planet values the forecast counts, which can be -1 when the player hasn't seen them. */
	const PLANET_COUNTS = [
		"neutronium", "duranium", "tritanium", "molybdenum", "megacredits", "supplies", "clans", "factories", "mines", "defense",
		"groundneutronium", "groundduranium", "groundtritanium", "groundmolybdenum",
		"densityneutronium", "densityduranium", "densitytritanium", "densitymolybdenum",
		"nativeclans", "nativetaxvalue", "colonisttaxrate", "nativetaxrate",
	];

	/**
	 * The planet with unknown values counted as 0. Another player's planet (or one never scanned)
	 * reports -1 for what the player can't see, which would otherwise subtract from the forecast.
	 */
	function knownPlanet(planet) {
		const copy = Object.assign({}, planet);
		for (const key of PLANET_COUNTS) {
			copy[key] = Math.max(0, Number(planet[key]) || 0);
		}
		return copy;
	}

	/**
	 * What a forecast row has on hand to build with during its turn. End-of-turn production only
	 * reaches the next row, so the row's totals are all spendable.
	 */
	function availableResources(row) {
		return {
			duranium: row.duranium.total,
			tritanium: row.tritanium.total,
			molybdenum: row.molybdenum.total,
			supplies: row.supplies.total,
			megacredits: row.megacredits.total,
		};
	}

	/** The planet's forecast for the panel, with the ship the starbase already has queued shown on the current turn. */
	function planetForecast(planet, turnsToForecast) {
		const rows = buildForecastRows(planet, turnsToForecast, forecastTransfers(planet, null), store.taxTurnsForPlanet(planet.id));
		const queued = queuedShipBuild(planet);
		if (queued && rows.length) {
			rows[0].build = [queued, rows[0].build].filter((b) => !!b).join(", ");
			if (rows[0].buildTooltip) {
				rows[0].buildTooltip = queued + "\n" + rows[0].buildTooltip;
			}
		}
		return rows;
	}

	/**
	 * Why each of the planet's planned ship builds, clones and Super Refits can't be carried out, by
	 * order id:
	 *  - no starbase on its turn;
	 *  - the planet forecast to be short of minerals or credits on that turn;
	 *  - the world's owner can no longer clone or Super Refit (it changed hands to a race that can't);
	 *  - on the current turn, the ship to clone or refit isn't over the world, or isn't owned by the
	 *    world's owner (the host only clones or refits the owner's own ships at the starbase) and
	 *    isn't being given to them with gsX;
	 *  - on the next turn, the ship belongs to another player than the world's owner and isn't being
	 *    given to them with gsX or forced to surrender by the starbase this turn.
	 * Orders the loaded turn already reflects are left out.
	 */
	function shipBuildProblems(planet) {
		const problems = new Map();
		const builds = store
			.ordersForPlanet(planet.id)
			.filter(
				(o) =>
					(o.type === OrderType.BuildShip || o.type === OrderType.Clone || o.type === OrderType.Refit) &&
					ignoredReason(toTransfer(o), planet) == null
			);
		if (!builds.length) {
			return problems;
		}
		const lastTurn = Math.max.apply(null, builds.map((o) => o.turn));
		const rows = buildForecastRows(planet, lastTurn - currentTurn(), forecastTransfers(planet, null), store.taxTurnsForPlanet(planet.id));
		for (const order of builds) {
			const reasons = [];
			const noBase = noStarbaseReason(order.turn, planet);
			if (noBase) {
				reasons.push(noBase);
			}
			if (order.type === OrderType.Clone && noCloneReason(planet)) {
				reasons.push(noCloneReason(planet));
			}
			if (order.type === OrderType.Refit && noRefitReason(planet)) {
				reasons.push(noRefitReason(planet));
			}
			// The ship cloned or refitted must be the world owner's and over the world. Where it will be
			// on a later turn isn't known, so its place is only checked for the current turn.
			const needsShip = (order.type === OrderType.Clone || order.type === OrderType.Refit) && order.shipId > 0;
			const what = order.type === OrderType.Clone ? "cloned" : "refitted";
			if (needsShip && order.turn === currentTurn()) {
				const ship = findShip(order.shipId);
				if (!ship) {
					reasons.push("Ship S" + order.shipId + " is not in this turn, so it can't be " + what + " at " + planet.name + " this turn.");
				} else {
					// gsX is carried out before cloning and Super Refit, so a ship given to the world's owner
					// this turn can be cloned or refitted there this turn.
					if (planet.ownerid > 0 && ship.ownerid !== planet.ownerid && !givenTo(ship, planet.ownerid)) {
						reasons.push("Ship S" + ship.id + " belongs to a different race from " + planet.name + "'s owner, so it can't be " + what + " there.");
					}
					if (ship.x !== planet.x || ship.y !== planet.y) {
						reasons.push("Ship S" + ship.id + " is not over " + planet.name + " this turn, so it can't be " + what + " there.");
					}
				}
			}
			// Next turn, another player's ship must change hands this turn to be the world owner's by
			// then: given with gsX, or forced to surrender by the starbase. Further ahead there is time to
			// arrange it, so only next turn is checked.
			if (needsShip && order.turn === currentTurn() + 1 && planet.ownerid > 0) {
				const ship = findShip(order.shipId);
				if (ship && ship.ownerid > 0 && ship.ownerid !== planet.ownerid && !givenTo(ship, planet.ownerid) && !forcedToSurrender(ship, planet)) {
					const owner = findPlayer(ship.ownerid);
					reasons.push(
						"Ship S" + ship.id + " belongs to " + (owner && owner.username ? owner.username : "player " + ship.ownerid) + ", not to " + planet.name + "'s owner, " +
							"and isn't being given to them (gs" + planet.ownerid.toString(36) + ") or forced to surrender by the starbase this turn, so it can't be " +
							what + " there on turn " + order.turn + "." +
							(isGiveCode(ship, planet.ownerid) ? " Its gsX won't go through: " + giveShipProblem(ship, planet.ownerid) + "." : "")
					);
				}
			}
			const row = rows.find((r) => r.turn === order.turn);
			if (row) {
				const available = availableResources(row);
				const missing = RESOURCES.filter((res) => available[res.key] < 0).map((res) => -available[res.key] + " " + res.label);
				if (missing.length) {
					reasons.push("Not enough resources on turn " + order.turn + ": " + missing.join(", ") + " missing.");
				}
			}
			if (reasons.length) {
				problems.set(order.id, reasons.join(" "));
			}
		}
		return problems;
	}

	/**
	 * True when the ship's friendly code gives it to the player this turn: gsX, where X is the
	 * player's id in base 36 (as the client sets it), unless the game turns gsX off, and nothing in
	 * giveShipProblem stops it. Only the player's own ships and planets show their friendly code.
	 */
	function givenTo(ship, playerIdTo) {
		return isGiveCode(ship, playerIdTo) && giveShipProblem(ship, playerIdTo) == null;
	}

	/** True when the ship's friendly code is gsX for the player and the game allows gsX. */
	function isGiveCode(ship, playerIdTo) {
		if (!ship || !(playerIdTo > 0) || (vgap.settings && vgap.settings.fcodesnogsx)) {
			return false;
		}
		return String(ship.friendlycode || "").toLowerCase() === "gs" + playerIdTo.toString(36);
	}

	/**
	 * Why a gsX to the player won't go through, or null when it will (see givenTo):
	 *  - with "gsX needs a matching friendly code", the receiving player has no planet or ship at the
	 *    ship's place with the same code;
	 *  - when the receiving player's cargo can be seen (the player, or an ally sharing it), none of
	 *    their ships that is at the ship's place, or whose course takes it there this turn, carries a
	 *    clan this turn. Clans loaded by a planned transfer this turn count, and so do clans set in the
	 *    client to go onto another ship.
	 */
	function giveShipProblem(ship, playerIdTo) {
		const code = String(ship.friendlycode || "").toLowerCase();
		if (vgap.settings && vgap.settings.fcodesmustmatchgsx) {
			const matches = (thing) =>
				thing !== ship && thing.ownerid === playerIdTo && thing.x === ship.x && thing.y === ship.y && String(thing.friendlycode || "").toLowerCase() === code;
			if (!vgap.planets.some(matches) && !vgap.ships.some(matches)) {
				return "this game needs a matching friendly code for gsX, and the receiving player has no planet or ship there with " + code;
			}
		}
		if (cargoSeenFor(playerIdTo) && !receiverClanAt(playerIdTo, ship)) {
			return "the receiving player has no ship there this turn carrying at least 1 clan";
		}
		return null;
	}

	/** True when the player's ship cargo can be seen: the player's own, or an ally's that is shared. */
	function cargoSeenFor(ownerId) {
		return ownerId === playerId() || vgap.ships.some((s) => s.ownerid === ownerId && typeof s.clans === "number" && s.clans >= 0);
	}

	/**
	 * True when one of the player's ships is at `target`'s place, or its course ends this turn there,
	 * and carries at least one clan this turn: its clans now, or after any of this turn's planned
	 * transfers, plus clans already set in the client to go onto another ship.
	 */
	function receiverClanAt(ownerId, target) {
		const turn = currentTurn();
		return vgap.ships.some((s) => {
			if (s === target || s.ownerid !== ownerId || !(typeof s.clans === "number" && s.clans >= 0)) {
				return false;
			}
			let there = s.x === target.x && s.y === target.y;
			if (!there) {
				const next = shipLocationOnTurn(s, turn + 1);
				there = !!next && next.x === target.x && next.y === target.y;
			}
			if (!there) {
				return false;
			}
			const sent = s.transfertargettype === TRANSFER_TO_SHIP ? Math.max(0, s.transferclans || 0) : 0;
			const clans = shipCargoTimeline(s, s.id, null, null)
				.filter((e) => e.turn === turn && !e.ignored)
				.reduce((most, e) => Math.max(most, e.after.clans), s.clans);
			return clans + sent >= 1;
		});
	}

	/**
	 * True when the planet's starbase forces the ship to surrender this turn: the starbase is on the
	 * Force a Surrender mission, the ship belongs to another player and is in orbit, and its friendly
	 * code matches the planet's or it has no fuel. The starbase's mission is only seen for the
	 * player's own starbases.
	 */
	function forcedToSurrender(ship, planet) {
		const starbase = findStarbase(planet.id);
		if (!ship || !starbase || starbase.mission !== 6 || ship.ownerid === planet.ownerid || ship.x !== planet.x || ship.y !== planet.y) {
			return false;
		}
		const code = String(ship.friendlycode || "");
		return (code !== "" && code === String(planet.friendlycode || "")) || ship.neutronium === 0;
	}

	/** The turns with a ship build or clone that can't be carried out, with why. */
	function shortBuildTurns(planet) {
		const turns = new Map();
		for (const [id, reason] of shipBuildProblems(planet)) {
			const order = store.getOrder(id);
			if (order) {
				turns.set(order.turn, (turns.has(order.turn) ? turns.get(order.turn) + "\n" : "") + reason);
			}
		}
		return turns;
	}

	/** The forecast row for a turn, leaving out one order (the one being edited). */
	function forecastRowAt(planet, turn, excludeId, taxTurns) {
		const target = Math.max(turn == null ? currentTurn() : turn, currentTurn());
		const rows = buildForecastRows(
			planet,
			target - currentTurn(),
			forecastTransfers(planet, excludeId),
			taxTurns || store.taxTurnsForPlanet(planet.id)
		);
		return rows[rows.length - 1];
	}

	/** Forecast resources on hand to build with during a turn, leaving out one order. */
	function availableAt(planet, turn, excludeId) {
		return availableResources(forecastRowAt(planet, turn, excludeId));
	}

	/**
	 * Forecast structures at the end of a turn and the funds on hand to build with during it, leaving
	 * out one order. Defense is not in the forecast rows, so it is the planet's defense plus what
	 * earlier Build Structures orders add.
	 */
	function structuresAt(planet, turn, excludeId) {
		const row = forecastRowAt(planet, turn, excludeId);
		const defense = forecastTransfers(planet, excludeId)
			.filter((t) => t.type === OrderType.Structures && t.turn <= turn)
			// planets.nu reports -1 defense on an unowned planet, or one whose defense the player can't see.
			.reduce((sum, t) => sum + t.defense, planet.ownerid > 0 ? Math.max(0, planet.defense || 0) : 0);
		return {
			factories: row.factories.total,
			mines: row.mines.total,
			defense: defense,
			megacredits: row.megacredits.total,
			supplies: row.supplies.total,
			clans: row.population.clans,
		};
	}

	/**
	 * Forecasts a planet and works out what it will be short of to build a starbase on the given
	 * turn: the planned Construct Starbase type there, or a normal one.
	 */
	function starbaseNeedsAt(planetId, turn) {
		const planet = findPlanet(planetId);
		if (!planet) {
			return null;
		}
		const planned = store.ordersForPlanet(planetId).find((o) => o.type === OrderType.BuildBase) || null;
		const type = starbaseType(planned ? planned.starbaseType : 0);
		// Leave out the planet's own starbase construction so its cost isn't counted twice.
		const transfers = forecastTransfers(planet, null).filter((t) => t.type !== OrderType.BuildBase);
		const rows = buildForecastRows(planet, Math.max(0, turn - currentTurn()), transfers, store.taxTurnsForPlanet(planetId));
		const available = availableResources(rows[rows.length - 1]);
		const short = (cost, have) => Math.max(0, cost - Math.max(0, have));
		return {
			starbase: type,
			planned: planned,
			available: available,
			needed: {
				duranium: short(type.duranium, available.duranium),
				tritanium: short(type.tritanium, available.tritanium),
				molybdenum: short(type.molybdenum, available.molybdenum),
				supplies: 0,
				megacredits: short(type.megacredits, available.megacredits),
			},
		};
	}

	/** The tax forecast for a turn with that turn's tax events replaced by `record` (or none). */
	function taxForecastAt(planet, turn, record) {
		const target = Math.max(turn, currentTurn());
		const taxTurns = store.taxTurnsForPlanet(planet.id).filter((r) => r.turn !== target);
		if (record) {
			taxTurns.push(Object.assign({}, record, { turn: target }));
		}
		const rows = buildForecastRows(planet, target - currentTurn(), forecastTransfers(planet, null), taxTurns);
		return rows[rows.length - 1].tax;
	}

	/** The Tax To Growth rate for a group on a turn whose tax events are replaced by `record`. */
	function taxToGrowthAt(planet, turn, record, group) {
		const target = Math.max(turn, currentTurn());
		const taxTurns = store.taxTurnsForPlanet(planet.id).filter((r) => r.turn !== target);
		if (record) {
			taxTurns.push(Object.assign({}, record, { turn: target }));
		}
		let rate = 0;
		buildForecastRows(planet, target - currentTurn(), forecastTransfers(planet, null), taxTurns, (forTurn, now, env, state, hissing) => {
			if (forTurn === target) {
				rate = taxToGrowthRate(group, now, env, state, hissing);
			}
			return state;
		});
		return rate;
	}

	/**
	 * Runs an auto-tax method over a range of turns. The group's rate is taken off the tax turns in
	 * the range (the method sets it instead), then the rate is set on each turn where the method's
	 * rate differs from the rate carried in, so the saved tax turns replay to the same forecast.
	 */
	function bulkTaxPlan(planet, plan) {
		const rateKey = plan.group === "native" ? "nativeTaxRate" : "colonistTaxRate";
		const inRange = (turn) => turn >= plan.fromTurn && turn <= plan.toTurn;

		let replacedEvents = 0;
		const records = store.taxTurnsForPlanet(planet.id).map((r) => {
			const copy = Object.assign({}, r, { events: (r.events || []).slice() });
			if (inRange(r.turn) && r[rateKey] != null) {
				replacedEvents++;
				copy[rateKey] = null;
			}
			return copy;
		});

		const methodRates = new Map();
		const rows = buildForecastRows(
			planet,
			Math.max(0, plan.toTurn - currentTurn()),
			forecastTransfers(planet, null),
			records,
			(turn, now, env, state, hissing) => {
				if (!inRange(turn)) {
					return state;
				}
				const rate = autoTaxRate(plan.method, plan.group, now, env, state, hissing);
				if (rate !== state[rateKey]) {
					methodRates.set(turn, rate);
				}
				return Object.assign({}, state, { [rateKey]: rate });
			}
		);

		for (const [turn, rate] of methodRates) {
			let record = records.find((r) => r.turn === turn);
			if (!record) {
				record = { planetId: planet.id, turn: turn, nativeTaxRate: null, colonistTaxRate: null, hissing: 0, ladyRoyale: null, events: [] };
				records.push(record);
			}
			record[rateKey] = rate;
		}

		const affectedTurns = new Set(records.filter((r) => inRange(r.turn)).map((r) => r.turn));
		return {
			rows: rows.filter((r) => inRange(r.turn)).map((r) => r.tax),
			eventTurns: Array.from(methodRates.keys()).sort((a, b) => a - b),
			replacedEvents: replacedEvents,
			records: records.filter((r) => affectedTurns.has(r.turn)),
			affectedTurns: Array.from(affectedTurns),
		};
	}

	/**
	 * The ship the planet's starbase has queued in the loaded turn, or null when it isn't building
	 * one. Uses the current turn's Construct Ship order when there is one, otherwise the hull's name.
	 */
	function queuedShipBuild(planet) {
		const starbase = findStarbase(planet.id);
		if (!starbase || !starbase.isbuilding) {
			return null;
		}
		const saved = store.ordersForPlanet(planet.id).find((o) => o.turn === currentTurn() && o.type === OrderType.BuildShip);
		if (saved) {
			return buildShipDescription(saved);
		}
		const hull = findHull(starbase.buildhullid);
		return hull ? hull.name : "Ship";
	}

	/**
	 * The planned ship build or clone on the current turn at a world another player owns, or null.
	 * The player can't see or set that starbase's build, so the plan stands in for it: it is shown as
	 * the ship the world builds this turn.
	 */
	function plannedBuildThisTurn(planet) {
		if (!ownedByOther(planet)) {
			return null;
		}
		return (
			store.ordersForPlanet(planet.id).find((o) => (o.type === OrderType.BuildShip || o.type === OrderType.Clone) && o.turn === currentTurn()) || null
		);
	}

	/** What the planet's starbase builds this turn: its own queued ship, or the plan for another player's world. */
	function buildingThisTurn(planet) {
		const queued = queuedShipBuild(planet);
		if (queued) {
			return queued;
		}
		const planned = plannedBuildThisTurn(planet);
		if (!planned) {
			return null;
		}
		return planned.type === OrderType.Clone ? cloneSummary(planned) : buildShipDescription(planned);
	}

	// =============================================================================================
	// Turn start: queued ships for this turn become the starbases' builds
	// =============================================================================================

	/**
	 * What building the ship costs at the starbase now, as the client works it out
	 * (vgap.sb.costToBuildShip): parts in stock are free, missing parts are bought, and tech the
	 * parts need is paid for. Null when a stock record the build needs is missing from the turn.
	 */
	function clientBuildCost(starbase, order, hull) {
		const bld = { mc: 0, dur: 0, trit: 0, moly: 0, tech: 0, hup: 0, eup: 0, bup: 0, lup: 0, counts: [] };
		const part = (stockType, item, wanted, cost, techField, upField) => {
			const stock = vgap.getStock(starbase.id, stockType, item.id);
			if (!stock) {
				return false;
			}
			const buy = stockType === StockType.Hull ? (stock.amount === 0 ? 1 : 0) : Math.max(0, wanted - stock.amount);
			bld.mc += cost * buy;
			bld.dur += item.duranium * buy;
			bld.trit += item.tritanium * buy;
			bld.moly += item.molybdenum * buy;
			if (buy > 0 || stockType === StockType.Hull) {
				bld.tech += techCost(starbase[techField], item.techlevel);
				bld[upField] = Math.max(item.techlevel - starbase[techField], 0);
			}
			if (buy > 0) {
				bld.counts.push({ stock: stock, buy: buy });
			}
			return true;
		};
		const engine = vgap.getEngine(order.engineId);
		const beam = order.beamCount > 0 ? vgap.getBeam(order.beamId) : null;
		const torpedo = order.launcherCount > 0 ? vgap.getTorpedo(order.torpedoId) : null;
		const ok =
			part(StockType.Hull, hull, 1, hull.cost, "hulltechlevel", "hup") &&
			(!engine || hull.engines <= 0 || part(StockType.Engine, engine, hull.engines, engine.cost, "enginetechlevel", "eup")) &&
			(!beam || part(StockType.Beam, beam, order.beamCount, beam.cost, "beamtechlevel", "bup")) &&
			(!torpedo || part(StockType.Launcher, torpedo, order.launcherCount, torpedo.launchercost, "torptechlevel", "lup"));
		if (!ok) {
			return null;
		}
		bld.mc += bld.tech;
		return bld;
	}

	/** Why the queued ship can't be set as the starbase's build this turn, or null. Mirrors the client's canBuild. */
	function noBuildReason(planet, starbase, order) {
		const hull = findHull(order.hullId);
		if (!hull || !availableHulls(planet).some((h) => h.id === hull.id)) {
			return "the planet's owner can't build that hull";
		}
		if (hull.engines > 0 && !vgap.getEngine(order.engineId)) {
			return "no engines are chosen";
		}
		if (order.beamCount > hull.beams || order.launcherCount > hull.launchers) {
			return "it has more weapons than the hull holds";
		}
		if (order.beamCount > 0 && !vgap.getBeam(order.beamId)) {
			return "no beam type is chosen";
		}
		if (order.launcherCount > 0 && !vgap.getTorpedo(order.torpedoId)) {
			return "no torpedo type is chosen";
		}
		if (order.launcherCount > 0 && order.torpedoId === 11 && vgap.q && vgap.q.haveQuantumTorps && !vgap.q.haveQuantumTorps()) {
			return "Quantum torpedoes can't be built";
		}
		const bld = clientBuildCost(starbase, order, hull);
		if (!bld) {
			return "the starbase's parts stock isn't in the turn";
		}
		const sellSupplies = !!(vgap.accountsettings && vgap.accountsettings.sellsuppliesforships);
		const missing = [];
		if (planet.megacredits + (sellSupplies ? planet.supplies : 0) < bld.mc) {
			missing.push(bld.mc + " MC");
		}
		if (planet.duranium < bld.dur) {
			missing.push(bld.dur + " Dur");
		}
		if (planet.tritanium < bld.trit) {
			missing.push(bld.trit + " Trit");
		}
		if (planet.molybdenum < bld.moly) {
			missing.push(bld.moly + " Moly");
		}
		if (missing.length) {
			return "the planet doesn't have the " + missing.join(", ") + " it costs";
		}
		const overSeven = (up, level) => up > 1 && level + up > 7 && vgap.player.isregistered == false && planet.flag != 1;
		if (overSeven(bld.hup, starbase.hulltechlevel) || overSeven(bld.eup, starbase.enginetechlevel) || overSeven(bld.bup, starbase.beamtechlevel) || overSeven(bld.lup, starbase.torptechlevel)) {
			return "it needs tech over 7, which needs a registered account";
		}
		return null;
	}

	/** Sets the queued ship as the starbase's build, paying for it as the client's startBuild does. */
	function startQueuedBuild(planet, starbase, order) {
		const hull = findHull(order.hullId);
		const bld = clientBuildCost(starbase, order, hull);
		starbase.buildhullid = hull.id;
		starbase.buildengineid = hull.engines > 0 ? order.engineId : 0;
		starbase.buildbeamid = order.beamCount > 0 ? order.beamId : 0;
		starbase.buildbeamcount = order.beamCount > 0 ? order.beamCount : 0;
		starbase.buildtorpedoid = order.launcherCount > 0 ? order.torpedoId : 0;
		starbase.buildtorpcount = order.launcherCount > 0 ? order.launcherCount : 0;
		for (const [level, up, value] of [["hulltechlevel", "hulltechup", bld.hup], ["enginetechlevel", "enginetechup", bld.eup], ["beamtechlevel", "beamtechup", bld.bup], ["torptechlevel", "torptechup", bld.lup]]) {
			starbase[level] += value;
			starbase[up] = (starbase[up] || 0) + value;
		}
		for (const c of bld.counts) {
			c.stock.builtamount = (c.stock.builtamount || 0) + c.buy;
			c.stock.amount += c.buy;
			c.stock.changed = 1;
		}
		const supplyCost = bld.mc - planet.megacredits;
		if (supplyCost > 0) {
			planet.supplies -= supplyCost;
			planet.suppliessold = (planet.suppliessold || 0) + supplyCost;
		}
		planet.megacredits -= Math.min(bld.mc, planet.megacredits);
		planet.duranium -= bld.dur;
		planet.tritanium -= bld.trit;
		planet.molybdenum -= bld.moly;
		starbase.isbuilding = true;
		starbase.changed = 1;
		planet.changed = 1;
	}

	/** Why the ship can't be cloned at the planet this turn, or null. Mirrors the client's "cln" checks. */
	function noCloneNowReason(planet, starbase, order) {
		const race = noCloneReason(planet);
		if (race) {
			return race.replace(/\.$/, "").toLowerCase();
		}
		const ship = findShip(order.shipId);
		if (!ship) {
			return "ship S" + order.shipId + " isn't in this turn";
		}
		if (ship.ownerid !== playerId()) {
			return "ship S" + ship.id + " isn't yours";
		}
		if (ship.x !== planet.x || ship.y !== planet.y) {
			return "ship S" + ship.id + " isn't over the planet";
		}
		if (starbase.isbuilding && !(vgap.advActive && vgap.advActive(52))) {
			return "the starbase is already building a ship";
		}
		if (vgap.cloneCheck) {
			const check = vgap.cloneCheck(ship);
			if (check && check.success === false) {
				return "the host won't clone it" + (check.message ? " (" + check.message + ")" : "");
			}
		}
		return null;
	}

	/**
	 * When the latest turn loads, each ship queued for this turn at one of the player's starbases
	 * becomes that starbase's build: a ship build is set and paid for as in the space dock, and a
	 * clone sets the ship's friendly code to "cln". A queued ship that can't be built or cloned is
	 * taken out of the queue, with the tech upgrade saved with it. Returns what was done, for a notice.
	 */
	function applyQueuedBuilds() {
		const done = { started: [], removed: [] };
		if (!isLatestTurn() || vgap.readOnly || vgap.isMentorView || vgap.isAdminView || vgap.editmode) {
			return done;
		}
		const turn = currentTurn();
		const queued = store
			.orders()
			.filter((o) => o.turn === turn && (o.type === OrderType.BuildShip || o.type === OrderType.Clone))
			.sort((a, b) => a.id - b.id);
		const remove = [];
		let changed = false;
		for (const order of queued) {
			const planet = findPlanet(order.planetId);
			// Another player's world: the plan only stands in for a build that can't be seen or set.
			if (planet && ownedByOther(planet)) {
				continue;
			}
			const starbase = planet ? findStarbase(planet.id) : null;
			const name = order.type === OrderType.Clone ? cloneSummary(order) : buildShipDescription(order);
			const where = planet ? planet.name : "planet " + order.planetId;
			let reason = null;
			if (!planet || planet.ownerid !== playerId()) {
				reason = "you don't own " + where;
			} else if (!starbase) {
				reason = where + " has no starbase";
			} else if (order.type === OrderType.Clone) {
				const ship = findShip(order.shipId);
				if (ship && String(ship.friendlycode || "").toLowerCase() === "cln" && ship.x === planet.x && ship.y === planet.y) {
					continue; // Already set to clone.
				}
				reason = noCloneNowReason(planet, starbase, order);
				if (!reason) {
					ship.friendlycode = "cln";
					ship.changed = 1;
					changed = true;
					done.started.push(name + " at " + where);
					continue;
				}
			} else if (starbase.isbuilding) {
				if (starbase.buildhullid === order.hullId) {
					// Already set, e.g. by an earlier load of this turn: the starbase holds the build now.
					remove.push(order.id);
					remove.push.apply(remove, store.linkedOrders(order.id).map((o) => o.id));
					continue;
				}
				reason = where + " is already building another ship";
			} else {
				reason = noBuildReason(planet, starbase, order);
				if (!reason) {
					startQueuedBuild(planet, starbase, order);
					// The starbase now holds the build and the turn its cost, so the order (and the tech
					// upgrade saved with it, which the build pays for) leaves the queue and the forecast.
					remove.push(order.id);
					remove.push.apply(remove, store.linkedOrders(order.id).map((o) => o.id));
					changed = true;
					done.started.push(name + " at " + where);
					continue;
				}
			}
			remove.push(order.id);
			remove.push.apply(remove, store.linkedOrders(order.id).map((o) => o.id));
			done.removed.push(name + " at " + where + ": " + reason + ".");
		}
		if (remove.length) {
			store.saveOrders([], remove);
		}
		if (changed && vgap.save) {
			vgap.save();
		}
		return done;
	}

	/** A dismissable notice of the queued ships set as builds this turn and those taken out of the queue. */
	function showQueueNotice(done) {
		$("#PlanetForecastQueueNotice").remove();
		if (!done.started.length && !done.removed.length) {
			return;
		}
		const box = $("<div id='PlanetForecastQueueNotice' class='pf-notice'></div>").appendTo("body");
		$("<span class='pf-icon pf-notice-close' title='Close'>✕</span>").on("click", () => box.remove()).appendTo(box);
		$("<div class='pf-section'></div>").text("Build queue, turn " + currentTurn()).appendTo(box);
		if (done.started.length) {
			$("<div></div>").text("Set as this turn's build:").appendTo(box);
			const list = $("<ul></ul>").appendTo(box);
			done.started.forEach((s) => $("<li></li>").text(s).appendTo(list));
		}
		if (done.removed.length) {
			$("<div class='pf-warn'></div>").text("Taken out of the queue, as they can't be built this turn:").appendTo(box);
			const list = $("<ul></ul>").appendTo(box);
			done.removed.forEach((s) => $("<li></li>").text(s).appendTo(list));
		}
	}

	/**
	 * Forecasts each planet with orders up to its last order and finds the first turn any resource
	 * on hand goes negative, with how much is missing. Ordered by that turn, then planet id.
	 */
	function planetDeficits() {
		const planetIds = Array.from(new Set(store.orders().filter((o) => o.turn >= currentTurn()).map((o) => o.planetId)));
		const deficits = [];
		for (const planetId of planetIds) {
			const planet = findPlanet(planetId);
			if (!planet) {
				continue;
			}
			const transfers = forecastTransfers(planet, null);
			const lastTurn = Math.max.apply(null, [currentTurn()].concat(transfers.map(shipTransferTurn)));
			const rows = buildForecastRows(planet, lastTurn - currentTurn(), transfers, store.taxTurnsForPlanet(planetId));
			const row = rows.find((r) => Object.values(availableResources(r)).some((amount) => amount < 0));
			if (!row) {
				continue;
			}
			const resources = availableResources(row);
			deficits.push({
				planetId: planetId,
				planetName: planet.name,
				turn: row.turn,
				build: [row.build, shipTransferSummary(transfers.filter((t) => shipTransferTurn(t) === row.turn))].filter((s) => !!s).join(", "),
				missing: {
					duranium: Math.max(0, -resources.duranium),
					tritanium: Math.max(0, -resources.tritanium),
					molybdenum: Math.max(0, -resources.molybdenum),
					supplies: Math.max(0, -resources.supplies),
					megacredits: Math.max(0, -resources.megacredits),
				},
			});
		}
		return {
			checked: planetIds.length,
			deficits: deficits.sort((a, b) => a.turn - b.turn || a.planetId - b.planetId),
		};
	}

	/** "Ship transfers: S12, S40" for a turn's ship transfers, or "" when there are none. */
	function shipTransferSummary(turnTransfers) {
		const ships = turnTransfers.filter((t) => t.type === OrderType.ShipTransfer).map((t) => "S" + t.entityId);
		return ships.length ? "Ship transfers: " + ships.join(", ") : "";
	}

	/** One turn's starbase orders as the Build column shows them, naming starbase construction. */
	function starbaseOrdersText(turnTransfers) {
		return buildDescription(
			turnTransfers.map((t) => (t.type === OrderType.BuildBase ? Object.assign({}, t, { text: "Construct " + t.text }) : t))
		);
	}

	/**
	 * The player's starbases (and those under construction) plus every planet given starbase orders,
	 * each with what it does this turn and its next later orders. Ordered by planet name.
	 */
	function starbaseSummaries() {
		const turn = currentTurn();
		const orders = store.orders().filter((o) => o.turn >= turn && STARBASE_ORDER_TYPES.includes(o.type));
		const planetIds = new Set(
			vgap.starbases
				.filter((s) => {
					const planet = findPlanet(s.planetid);
					return planet && planet.ownerid === playerId();
				})
				.map((s) => s.planetid)
				.concat(vgap.planets.filter((p) => p.ownerid === playerId() && p.buildingstarbase).map((p) => p.id))
				.concat(orders.map((o) => o.planetId))
		);

		const summaries = [];
		for (const planetId of planetIds) {
			const planet = findPlanet(planetId);
			if (!planet) {
				continue;
			}
			const starbase = findStarbase(planetId);
			const planetOrders = orders.filter((o) => o.planetId === planetId).map(toTransfer);
			const constructTurns = planetOrders
				.filter((t) => t.type === OrderType.BuildBase)
				.map((t) => t.turn)
				.sort((a, b) => a - b);
			const thisTurn = [
				queuedShipBuild(planet),
				planet.buildingstarbase ? "Constructing starbase" : null,
				starbaseOrdersText(planetOrders.filter((t) => t.turn === turn && ignoredReason(t, planet) == null)),
			]
				.filter((s) => !!s)
				.join(", ");
			const nextTurn = planetOrders
				.map((t) => t.turn)
				.filter((t) => t > turn)
				.sort((a, b) => a - b)[0];
			summaries.push({
				planetId: planetId,
				planetName: planet.name,
				status: starbase ? "Starbase" : planet.buildingstarbase ? "Under construction" : constructTurns.length ? "Planned turn " + constructTurns[0] : "No starbase",
				tech: starbase ? "H " + starbase.hulltechlevel + " · E " + starbase.enginetechlevel + " · B " + starbase.beamtechlevel + " · T " + starbase.torptechlevel : "",
				thisTurn: thisTurn,
				next: nextTurn == null ? null : { turn: nextTurn, orders: starbaseOrdersText(planetOrders.filter((t) => t.turn === nextTurn)) },
			});
		}
		return summaries.sort((a, b) => a.planetName.localeCompare(b.planetName) || a.planetId - b.planetId);
	}

	/**
	 * A ship's cargo events as rows, as the ship's gain (positive) or loss (negative), in the order
	 * they happen (see shipCargoTimeline), flagging turns with transfers at more than one planet.
	 * Each row has the ship's projected cargo after it (`after`); rows made from the turn itself (a
	 * transfer set in the client, or this turn's alchemy) have no order to edit.
	 */
	function shipOrderRows(shipId) {
		const ship = findShip(shipId);
		const hull = ship ? findHull(ship.hullid) : null;
		const events = shipCargoTimeline(ship, shipId, null, null);
		const planetsByTurn = new Map();
		for (const e of events.filter((e) => e.kind === "transfer" && e.order.type === OrderType.ShipTransfer)) {
			const ids = planetsByTurn.get(e.turn) || new Set();
			ids.add(e.order.planetId);
			planetsByTurn.set(e.turn, ids);
		}
		return events.map((e) => {
			const o = e.order;
			let place;
			let placeNote;
			if (e.kind === "alchemy") {
				place = alchemyName(hull, e.mode);
				placeNote = e.auto ? "friendly code " + String(ship.friendlycode || "").toLowerCase() : o.toTurn > o.turn ? "planned T" + o.turn + "–" + o.toTurn : "planned";
			} else if (o.type === OrderType.ShipToShip) {
				place = (e.kind === "inGame" ? "Set in client: " : "") + transferPartnerName(o, shipId);
				placeNote = "S" + transferPartnerId(o, shipId);
			} else {
				place = planetName(o.planetId);
				placeNote = "#" + o.planetId;
			}
			const row = {
				order: e.kind === "inGame" || e.auto ? null : o,
				event: e,
				turn: e.turn,
				atTurnEnd: e.atTurnEnd,
				place: place,
				placeNote: placeNote,
				conflict: e.kind === "transfer" && o.type === OrderType.ShipTransfer && planetsByTurn.get(e.turn).size > 1,
				// Over deep space, or too far away to reach the planet in time: shaded red.
				location: e.kind === "transfer" ? transferLocationProblem(o) : null,
				ignored: e.ignored || null,
				note: e.note || "",
				after: e.after,
			};
			return Object.assign(row, e.shown);
		});
	}

	/** Cargo with nothing in it, by cargo key. */
	function emptyCargo() {
		const cargo = {};
		for (const c of CARGO) {
			cargo[c.key] = 0;
		}
		return cargo;
	}

	/** transfertargettype of a ship's cargo set in the client to go to another player's ship. */
	const TRANSFER_TO_SHIP = 2;

	/**
	 * Cargo the player's ships are set in the client to transfer to another player's ship this turn,
	 * as current-turn ship to ship transfers at turn end (the host moves it before alchemy and
	 * movement). Only the transfers to or from `shipId`, or every one when it is null. The client
	 * has already taken the cargo off the giving ship; the host hands back what the other ship has
	 * no room for.
	 */
	function inGameShipTransfers(shipId) {
		return vgap.ships
			.filter((s) => s.ownerid === playerId() && s.transfertargettype === TRANSFER_TO_SHIP && s.transfertargetid > 0)
			.filter((s) => shipId == null || s.id === shipId || s.transfertargetid === shipId)
			.map((s) => ({
				id: null,
				inGame: true,
				type: OrderType.ShipToShip,
				planetId: null,
				turn: currentTurn(),
				shipId: s.transfertargetid,
				fromShipId: s.id,
				atTurnEnd: true,
				cargo: {
					neutronium: Math.max(0, s.transferneutronium || 0),
					duranium: Math.max(0, s.transferduranium || 0),
					tritanium: Math.max(0, s.transfertritanium || 0),
					molybdenum: Math.max(0, s.transfermolybdenum || 0),
					supplies: Math.max(0, s.transfersupplies || 0),
					megacredits: Math.max(0, s.transfermegacredits || 0),
					clans: Math.max(0, s.transferclans || 0),
				},
			}))
			.filter((o) => CARGO.some((c) => o.cargo[c.key] > 0));
	}

	// =============================================================================================
	// Alchemy
	// =============================================================================================

	/** Hulls that turn cargo into other cargo at turn end (Hull.IsAlchemyShip in the client). */
	const AlchemyHull = { Aries: 97, Refinery: 104, Merlin: 105 };

	function isAlchemyHull(hullId) {
		return hullId === AlchemyHull.Aries || hullId === AlchemyHull.Refinery || hullId === AlchemyHull.Merlin;
	}

	/** What a Merlin makes, by the friendly code that sets it. "all" is any other code. */
	const MERLIN_MODES = [
		{ id: "all", name: "Dur, Trit and Moly", detail: "9 supplies → 1 Dur + 1 Trit + 1 Moly" },
		{ id: "ald", name: "Duranium only (ald)", detail: "9 supplies → 3 Dur" },
		{ id: "alt", name: "Tritanium only (alt)", detail: "9 supplies → 3 Trit" },
		{ id: "alm", name: "Molybdenum only (alm)", detail: "9 supplies → 3 Moly" },
		{ id: "nad", name: "Trit and Moly (nad)", detail: "6 supplies → 1 Trit + 1 Moly", extended: true },
		{ id: "nat", name: "Dur and Moly (nat)", detail: "6 supplies → 1 Dur + 1 Moly", extended: true },
		{ id: "nam", name: "Dur and Trit (nam)", detail: "6 supplies → 1 Dur + 1 Trit", extended: true },
	];

	/** True when the game has the extended Merlin friendly codes (nad, nat, nam). */
	function extendedAlchemy() {
		return !!(vgap.settings && vgap.settings.fcodesextraalchemy);
	}

	/** The Merlin modes this game has. */
	function merlinModes() {
		return MERLIN_MODES.filter((m) => !m.extended || extendedAlchemy());
	}

	/** The alchemy a friendly code sets for the hull: "nal" for none, a Merlin mode, or "all". */
	function alchemyModeForCode(hullId, friendlyCode) {
		const code = String(friendlyCode || "").toLowerCase();
		if (code === "nal") {
			return "nal";
		}
		if (hullId === AlchemyHull.Merlin && merlinModes().some((m) => m.id === code)) {
			return code;
		}
		return "all";
	}

	/** "Alchemy: Duranium only (ald)" or "Refinery: minerals to fuel". */
	function alchemyName(hull, mode) {
		if (hull && hull.id !== AlchemyHull.Merlin) {
			return hull.id === AlchemyHull.Refinery ? "Refinery: minerals + supplies to fuel" : "Refinery: minerals to fuel";
		}
		const m = MERLIN_MODES.find((x) => x.id === mode) || MERLIN_MODES[0];
		return "Alchemy: " + m.name;
	}

	/**
	 * What one turn's alchemy does to the ship's cargo, by cargo key, as the host does it (the
	 * client's host Alchemy step):
	 *  - Merlin: every 9 supplies make 1 Dur, 1 Trit and 1 Moly, or 3 of one with ald, alt or alm;
	 *    with the extended codes, every 6 supplies make 1 each of the two minerals nad, nat or nam leave.
	 *  - Neutronic Refinery: 1 supply and 1 mineral make 1 fuel, Dur first, then Moly, then Trit,
	 *    as far as the fuel tank has room.
	 *  - Aries: 1 mineral makes 1 fuel, without supplies, in the same order.
	 */
	function alchemyGain(hull, cargo, mode) {
		const gain = emptyCargo();
		if (!hull || mode === "nal") {
			return gain;
		}
		const have = (key) => Math.max(0, cargo[key] || 0);
		if (hull.id === AlchemyHull.Merlin) {
			if (mode === "nad" || mode === "nat" || mode === "nam") {
				const made = Math.floor(have("supplies") / 6);
				gain.supplies = -6 * made;
				const left = { nad: "duranium", nat: "tritanium", nam: "molybdenum" }[mode];
				for (const mineral of MINERALS) {
					if (mineral !== left) {
						gain[mineral] = made;
					}
				}
			} else {
				const made = Math.floor(have("supplies") / 9);
				gain.supplies = -9 * made;
				const only = { ald: "duranium", alt: "tritanium", alm: "molybdenum" }[mode];
				for (const mineral of MINERALS) {
					gain[mineral] = only ? (mineral === only ? 3 * made : 0) : made;
				}
			}
		} else if (hull.id === AlchemyHull.Refinery || hull.id === AlchemyHull.Aries) {
			let room = Math.max(0, hull.fueltank - have("neutronium"));
			let supplies = have("supplies");
			for (const mineral of ["duranium", "molybdenum", "tritanium"]) {
				let fuel = Math.min(room, have(mineral));
				if (hull.id === AlchemyHull.Refinery) {
					fuel = Math.min(fuel, supplies);
					supplies -= fuel;
					gain.supplies -= fuel;
				}
				gain[mineral] -= fuel;
				gain.neutronium += fuel;
				room -= fuel;
			}
		}
		return gain;
	}

	/** Most turns one planned alchemy order covers. */
	const MAX_ALCHEMY_TURNS = 200;

	/**
	 * The turns a ship's alchemy happens on, from the current turn on: { turn, mode, auto, order }.
	 * This turn's alchemy on the player's own alchemy ship is set by its friendly code (nal stops it)
	 * and is counted automatically. Later turns, and this turn for another player's ship, only have
	 * the alchemy planned for them; a planned order covers turn to toTurn. `excludeId` is left out and
	 * `draft` (an order being edited) added.
	 */
	function alchemyTurns(ship, shipId, excludeId, draft) {
		const result = [];
		const taken = new Set();
		const hull = ship ? findHull(ship.hullid) : null;
		if (ship && hull && isAlchemyHull(hull.id) && ship.ownerid === playerId()) {
			taken.add(currentTurn());
			const mode = alchemyModeForCode(hull.id, ship.friendlycode);
			if (mode !== "nal") {
				result.push({ turn: currentTurn(), mode: mode, auto: true, order: null });
			}
		}
		const orders = store.alchemyOrders(shipId).filter((o) => o.id !== excludeId);
		if (draft) {
			orders.unshift(draft);
		}
		for (const o of orders) {
			const last = Math.min(o.toTurn != null ? o.toTurn : o.turn, o.turn + MAX_ALCHEMY_TURNS);
			for (let turn = Math.max(o.turn, currentTurn()); turn <= last; turn++) {
				if (!taken.has(turn)) {
					taken.add(turn);
					result.push({ turn: turn, mode: o.mode, auto: false, order: o });
				}
			}
		}
		return result;
	}

	/**
	 * Everything that changes a ship's cargo from the current turn on, in the order it happens, with
	 * the ship's projected cargo after each: { kind, order, turn, atTurnEnd, phase, gain (counted),
	 * shown (displayed), after, ignored, note, mode, auto }. On a turn, transfers made in the client
	 * come first, then those at turn end (planned ones and those set in the client to another player's
	 * ship), then alchemy, as in the host order. `kind` is "transfer" (a planned transfer), "inGame"
	 * (set in the client this turn) or "alchemy". Planet transfers the loaded turn already reflects
	 * are ignored. `excludeId` is left out; `draftAlchemy` is an alchemy order being edited.
	 */
	function shipCargoTimeline(ship, shipId, excludeId, draftAlchemy) {
		const id = ship ? ship.id : shipId;
		const hull = ship ? findHull(ship.hullid) : null;
		const events = [];
		for (const o of store.shipTransfers(id)) {
			if (o.id !== excludeId) {
				events.push({ kind: "transfer", order: o, turn: o.turn, atTurnEnd: !!o.atTurnEnd, phase: o.atTurnEnd ? 1 : 0 });
			}
		}
		for (const o of inGameShipTransfers(id)) {
			events.push({ kind: "inGame", order: o, turn: o.turn, atTurnEnd: true, phase: 1 });
		}
		for (const a of alchemyTurns(ship, id, excludeId, draftAlchemy)) {
			events.push(Object.assign({ kind: "alchemy", atTurnEnd: true, phase: 2 }, a));
		}
		const orderId = (e) => (e.order && e.order.id) || 0;
		events.sort((a, b) => a.turn - b.turn || a.phase - b.phase || orderId(a) - orderId(b));

		const cargo = shipCargo(ship);
		for (const e of events) {
			let gain;
			let shown = null;
			if (e.kind === "alchemy") {
				gain = alchemyGain(hull, cargo, e.mode);
				e.note = e.auto
					? "This turn's alchemy, set by the ship's friendly code. Use nal to stop it."
					: "Planned alchemy: everything the ship can convert is converted.";
			} else if (e.kind === "inGame") {
				gain = shipCargoGain(e.order, id);
				if (e.order.fromShipId === id) {
					const sent = e.order.cargo;
					shown = emptyCargo();
					for (const c of CARGO) {
						shown[c.key] = -sent[c.key];
					}
					e.note = "Set in the client this turn: the client has already taken this cargo off the ship. The host hands back anything the other ship has no room for.";
				} else {
					e.note = "Set in the client this turn by ship S" + e.order.fromShipId + "; it arrives at turn end if the ship has room and isn't cloaked.";
				}
			} else {
				const planet = findPlanet(e.order.planetId);
				e.ignored = e.order.type === OrderType.ShipTransfer && planet ? ignoredReason(toTransfer(e.order), planet) : null;
				gain = shipCargoGain(e.order, id);
				if (e.ignored) {
					shown = gain;
					gain = emptyCargo();
				}
			}
			for (const c of CARGO) {
				cargo[c.key] += gain[c.key];
			}
			e.gain = gain;
			e.shown = shown || gain;
			e.after = Object.assign({}, cargo);
		}
		return events;
	}

	/** The other ship in a ship to ship transfer, seen from `shipId`. */
	function transferPartnerId(order, shipId) {
		return order.shipId === shipId ? order.fromShipId : order.shipId;
	}

	/** "Ship S12 Freighter", the other ship in a ship to ship transfer, seen from `shipId`. */
	function transferPartnerName(order, shipId) {
		const other = findShip(transferPartnerId(order, shipId));
		return "Ship " + (other ? other.name : "S" + transferPartnerId(order, shipId));
	}

	/**
	 * What a ship transfer adds to the ship's cargo, by cargo key (negative is taken off it). A
	 * planet transfer's cargo is the planet's gain; a ship to ship transfer's is the receiving ship's.
	 */
	function shipCargoGain(order, shipId) {
		// A transfer set in the client has already been taken off the giving ship.
		if (order.inGame && order.fromShipId === shipId) {
			return emptyCargo();
		}
		const sign = order.type === OrderType.ShipToShip && order.shipId === shipId ? 1 : -1;
		const gain = {};
		for (const c of CARGO) {
			gain[c.key] = sign * ((order.cargo && order.cargo[c.key]) || 0);
		}
		return gain;
	}

	/**
	 * What the ship is projected to carry just before a transfer on `turn` (at its end when
	 * `atTurnEnd`): its cargo now plus its other transfers that happen first, on an earlier turn or
	 * at the start of the same turn, with transfers set in the client and alchemy (see
	 * shipCargoTimeline). The transfer with `excludeId` and transfers already done are left out.
	 * `projected` lists the timeline events counted.
	 */
	function projectedShipCargo(ship, turn, atTurnEnd, excludeId) {
		const now = shipCargo(ship);
		const before = Object.assign({}, now);
		if (!ship || turn == null) {
			return { projected: [], now: now, before: before };
		}
		const phase = atTurnEnd ? 1 : 0;
		const projected = shipCargoTimeline(ship, ship.id, excludeId, null).filter(
			(e) => !e.ignored && (e.turn < turn || (e.turn === turn && e.phase < phase))
		);
		for (const e of projected) {
			for (const c of CARGO) {
				before[c.key] += e.gain[c.key];
			}
		}
		return { projected: projected, now: now, before: before };
	}

	/** Where a cargo event happens, seen from `shipId`: the planet, the other ship, or the alchemy. */
	function cargoEventPlace(e, shipId) {
		if (e.kind === "alchemy") {
			const ship = findShip(shipId);
			return alchemyName(ship ? findHull(ship.hullid) : null, e.mode);
		}
		if (e.order.type === OrderType.ShipToShip) {
			return (e.kind === "inGame" ? "Set in client: " : "") + transferPartnerName(e.order, shipId);
		}
		return planetName(e.order.planetId);
	}

	// =============================================================================================
	// UI helpers
	// =============================================================================================

	function esc(value) {
		return String(value == null ? "" : value)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&#39;");
	}

	function signed(value) {
		return value > 0 ? "+" + value : "" + value;
	}

	/** The change in brackets, e.g. " (+30)"; empty when unchanged. */
	function changeSuffix(change) {
		return change === 0 ? "" : " (" + signed(change) + ")";
	}

	/** A signed amount, or "" for 0. */
	function signedOrBlank(value) {
		return value ? signed(value) : "";
	}

	/** Happiness bands: 70-100 good, 40-69 uneasy, below 40 unhappy. */
	function happinessClass(happiness) {
		return happiness >= 70 ? "pf-happy-high" : happiness >= 40 ? "pf-happy-mid" : "pf-happy-low";
	}

	function signClass(value) {
		return value > 0 ? "pf-pos" : value < 0 ? "pf-neg" : "";
	}

	/** A number input's value, or null when empty. */
	function num(input) {
		const value = $(input).val();
		if (value === "" || value == null) {
			return null;
		}
		const n = Number(value);
		return isNaN(n) ? null : n;
	}

	function count(value) {
		return Math.max(0, value || 0);
	}

	function addStyles() {
		if (document.getElementById("PlanetForecastStyles")) {
			return;
		}
		const css = [
			".pf-panel { position: fixed; z-index: 30; transform-origin: top left; width: 560px; display: flex; flex-direction: column; background: rgba(8, 10, 14, 0.94); color: #ddd; border: 1px solid #556; border-left: 0; font: 12px Arial, Helvetica, sans-serif; box-shadow: 4px 0 10px rgba(0,0,0,0.6); }",
			".pf-panel.pf-collapsed { width: auto; }",
			".pf-panel-head { display: flex; align-items: center; gap: 8px; padding: 5px 8px; background: #1b2230; border-bottom: 1px solid #556; }",
			".pf-panel-title { flex: 1; font-weight: bold; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
			".pf-panel-head input { width: 42px; }",
			".pf-toggle { cursor: pointer; color: #9cf; padding: 0 4px; font-weight: bold; }",
			".pf-panel > .dashboard-filters { margin: 6px 6px 2px; }",
			".pf-panel-body { overflow: auto; padding: 4px 6px; flex: 1 1 auto; }",
			// The planet forecast's turn tables show 10 turns (height set in limitTurnRows) and scroll the rest.
			".pf-turn-scroll { max-height: 230px; overflow-y: auto; }",
			".pf-panel-foot { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px; border-top: 1px solid #445; }",
			".pf-note { color: #99a; padding: 4px 2px; }",
			".pf-warn { color: #ffb347; }",
			".pf-error { color: #ff6b6b; }",
			".pf-table { border-collapse: collapse; width: 100%; }",
			".pf-table th { position: sticky; top: 0; background: #1b2230; color: #cde; font-weight: normal; text-align: right; padding: 2px 4px; white-space: nowrap; }",
			".pf-table td { text-align: right; padding: 2px 4px; border-bottom: 1px solid #22293a; white-space: nowrap; }",
			".pf-table th.pf-left, .pf-table td.pf-left { text-align: left; }",
			".pf-table td.pf-wrap { white-space: normal; }",
			".pf-table tfoot td { border-top: 1px solid #556; font-weight: bold; }",
			".pf-table tr.pf-ignored td { color: #667; text-decoration: line-through; }",
			".pf-table tr.pf-problem td { color: #ffb347; }",
			".pf-table tr.pf-conflict td { color: #ff6b6b; }",
			".pf-table tr.pf-highlight td { background: #26304a; }",
			".pf-table td.pf-negcell { color: #ff6b6b; }",
			".pf-pos { background: rgba(60, 160, 60, 0.18); }",
			".pf-neg { background: rgba(200, 60, 60, 0.2); }",
			".pf-happy-high { color: #7ddc7d; }",
			".pf-happy-mid { color: #e8d35a; }",
			".pf-happy-low { color: #ff6b6b; }",
			".pf-has-tip { cursor: help; }",
			".pf-icon { cursor: pointer; color: #9cf; padding: 0 3px; }",
			".pf-icon:hover { color: #fff; }",
			// Edit, copy and delete stay on one line; the column widens to fit them.
			".pf-actions { display: inline-flex; flex-wrap: nowrap; white-space: nowrap; gap: 2px; }",
			".pf-actions .pf-icon { flex: 0 0 auto; }",
			".pf-button { cursor: pointer; background: #2a3550; color: #fff; border: 1px solid #5a6a90; border-radius: 3px; padding: 3px 10px; font-size: 12px; }",
			".pf-button:hover { background: #34436a; }",
			".pf-button[disabled] { opacity: 0.45; cursor: default; }",
			".pf-button.pf-primary { background: #2f6b3a; border-color: #4a9a58; }",
			// Removes something; sits on the left of a dialog's footer, away from Save.
			".pf-button.pf-danger { background: #5a2424; border-color: #9a4a4a; margin-right: auto; }",
			".pf-button.pf-danger:hover { background: #723030; }",
			".pf-link { cursor: pointer; color: #9cf; background: none; border: 0; padding: 0; font: inherit; text-decoration: underline; }",
			".pf-link[disabled] { color: #667; cursor: default; text-decoration: none; }",
			".pf-modal-back { position: fixed; inset: 0; z-index: 100000; background: rgba(0,0,0,0.55); display: flex; align-items: center; justify-content: center; }",
			".pf-modal { max-width: 95vw; max-height: 92vh; display: flex; flex-direction: column; background: #10141c; color: #ddd; border: 1px solid #667; border-radius: 4px; font: 12px Arial, Helvetica, sans-serif; box-shadow: 0 6px 30px rgba(0,0,0,0.8); }",
			".pf-modal-title { padding: 8px 12px; font-size: 15px; color: #fff; background: #1b2230; border-bottom: 1px solid #556; }",
			".pf-modal-body { padding: 10px 12px; overflow: auto; }",
			".pf-modal-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 8px 12px; border-top: 1px solid #445; }",
			// Form controls: a lighter edge than the panel's own lines, brighter on hover and focus, so they read as
			// things to click or type in. Drop downs get an arrow on the right.
			".pf-modal input[type=number], .pf-modal input[type=text], .pf-modal select, .pf-panel input[type=number], .pf-panel input[type=text], .pf-panel select { background: #1a2333; color: #fff; border: 1px solid #6f82ad; border-radius: 3px; padding: 3px 5px; font-size: 12px; box-shadow: inset 0 1px 2px rgba(0,0,0,0.5); }",
			".pf-modal select, .pf-panel select { appearance: none; -webkit-appearance: none; cursor: pointer; padding-right: 20px; background-image: url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'><path d='M0 0 L5 6 L10 0 Z' fill='%2399ccff'/></svg>\"); background-repeat: no-repeat; background-position: right 6px center; }",
			".pf-modal input:hover:not([disabled]), .pf-modal select:hover:not([disabled]), .pf-panel input:hover:not([disabled]), .pf-panel select:hover:not([disabled]) { border-color: #9fc3ff; background-color: #202b3f; }",
			".pf-modal input:focus, .pf-modal select:focus, .pf-panel input:focus, .pf-panel select:focus { outline: none; border-color: #9fc3ff; box-shadow: 0 0 0 2px rgba(120, 170, 255, 0.35); }",
			".pf-modal input[type=checkbox], .pf-modal input[type=radio], .pf-panel input[type=checkbox] { cursor: pointer; accent-color: #5fb4ff; }",
			".pf-modal input[type=number] { width: 70px; }",
			// Parts that are seen can't be changed: no arrow, a dashed edge, and dimmed.
			".pf-modal select[disabled], .pf-modal input[disabled], .pf-panel select[disabled], .pf-panel input[disabled] { opacity: 0.55; cursor: default; border-style: dashed; background-image: none; box-shadow: none; padding-right: 5px; }",
			".pf-panel-body input[type=number] { width: 56px; }",
			".pf-mv-table td { white-space: normal; }",
			".pf-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin: 6px 0; }",
			".pf-row label { display: inline-flex; align-items: center; gap: 5px; }",
			".pf-section { margin: 10px 0 4px; color: #cde; font-weight: bold; }",
			".pf-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 18px; margin: 6px 0; }",
			".pf-grid .pf-res { display: flex; align-items: center; gap: 6px; }",
			".pf-grid .pf-res > span:first-child { width: 40px; }",
			// Build queue: shown while the forecast is hidden, as a column to the left of the Forecast button.
			".pf-panel.pf-collapsed { flex-direction: row; align-items: stretch; }",
			// Collapsed, the Forecast button is a narrow vertical strip as tall as the queue beside it.
			".pf-collapsed .pf-panel-head { flex-direction: row; align-items: stretch; justify-content: center; gap: 3px; padding: 8px 4px; border-bottom: 0; cursor: pointer; }",
			".pf-collapsed .pf-panel-title { align-self: center; }",
			// One » stretched over the middle half of the strip's height, however tall the build queue beside
			// it makes it. The chevrons stretch with the strip; their lines keep the same thickness.
			".pf-toggle-column { width: 12px; min-height: 16px; background: url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 100' preserveAspectRatio='none'><polyline points='1,25 5.5,50 1,75' fill='none' stroke='%2399ccff' stroke-width='2' vector-effect='non-scaling-stroke'/><polyline points='6,25 10.5,50 6,75' fill='none' stroke='%2399ccff' stroke-width='2' vector-effect='non-scaling-stroke'/></svg>\") no-repeat center / 100% 100%; }",
			".pf-collapsed .pf-panel-head:hover { background: #26304a; }",
			".pf-collapsed .pf-panel-title { flex: 0 0 auto; writing-mode: vertical-rl; overflow: visible; text-overflow: clip; }",
			".pf-collapsed .pf-toggle { padding: 0; }",
			// Cut off at the starbase screen's height (set in ui.position), scrolling past it; the title stays put.
			".pf-queue { width: 120px; max-height: 85vh; overflow-y: auto; overflow-x: hidden; box-sizing: border-box; border-right: 1px solid #445; }",
			".pf-queue-title { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; padding: 5px 6px; background: #1b2230; border-bottom: 1px solid #556; color: #fff; font-weight: bold; }",
			// The + that queues a ship while the forecast is minimized.
			".pf-quick-add { cursor: pointer; width: 20px; height: 20px; padding: 0; line-height: 18px; text-align: center; font: bold 15px Arial, Helvetica, sans-serif; color: #fff; background: #2f6b3a; border: 1px solid #4a9a58; border-radius: 3px; }",
			".pf-quick-add:hover { background: #3a8048; }",
			".pf-quick-add-strip { padding: 5px 4px; border-right: 1px solid #445; background: #1b2230; }",
			".pf-queue-item { padding: 4px 6px; text-align: center; border-bottom: 1px solid #22293a; }",
			".pf-queue-item img { width: 64px; height: 64px; display: block; margin: 0 auto 2px; }",
			".pf-queue-hull { color: #fff; font-size: 11px; line-height: 1.2; }",
			".pf-queue-item .pf-note { padding: 0; font-size: 11px; }",
			".pf-queue-edit { cursor: pointer; }",
			".pf-queue-edit:hover { background: #26304a; }",
			// A queued ship that lacks the starbase or resources to be built: a faint red tint.
			".pf-table tr.pf-short td { background: rgba(220, 60, 60, 0.14); }",
			".pf-queue-item.pf-short { background: rgba(220, 60, 60, 0.16); }",
			".pf-queue-item.pf-short:hover { background: rgba(220, 60, 60, 0.28); }",
			// The starbase screen's Build Ship slot, when the ship planned for this turn can't be built.
			// The ship's picture is tinted red with a red edge; the parts listed under it keep their colours.
			"#BuildShipPic.pf-dock-short { filter: sepia(1) saturate(5) hue-rotate(-45deg) brightness(0.85); background-color: rgba(220, 60, 60, 0.35); outline: 2px solid rgba(230, 80, 80, 0.9); outline-offset: -2px; }",
			// What the turn start did with the queued ships: set them as builds or took them out of the queue.
			".pf-notice { position: fixed; z-index: 1000; right: 12px; bottom: 12px; max-width: 420px; max-height: 50vh; overflow: auto; padding: 8px 12px; background: rgba(8, 10, 14, 0.96); color: #ddd; border: 1px solid #556; border-radius: 4px; font: 12px Arial, Helvetica, sans-serif; box-shadow: 0 4px 16px rgba(0,0,0,0.7); }",
			".pf-notice ul { margin: 2px 0 6px; padding-left: 18px; }",
			".pf-notice-close { float: right; }",
			".pf-results { max-height: 180px; overflow: auto; border: 1px solid #445; border-radius: 3px; margin: 0 0 6px; }",
			".pf-pick { cursor: pointer; padding: 3px 6px; border-bottom: 1px solid #22293a; }",
			".pf-pick:hover { background: #26304a; }",
			// Queue Starship: laid out like the client's Space Dock, under a banner naming the queued turn.
			".pf-dock-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 6px 8px; margin: 0 0 10px; background: #17251b; border: 1px solid #4a9a58; border-radius: 3px; }",
			".pf-dock-badge { font-weight: bold; color: #8fdc8f; text-transform: uppercase; letter-spacing: 1px; }",
			".pf-dock-banner label { display: inline-flex; align-items: center; gap: 5px; font-weight: bold; color: #fff; }",
			".pf-dock-queue { flex: 1 1 100%; line-height: 1.4; }",
			".pf-dock-main { display: flex; gap: 12px; align-items: flex-start; }",
			".pf-dock-pic { flex: 0 0 200px; width: 200px; height: 200px; display: flex; align-items: center; justify-content: center; background: #05070a; border: 1px solid #445; border-radius: 3px; color: #667; }",
			".pf-dock-pic img { width: 200px; height: 200px; display: block; }",
			".pf-dock-data { flex: 1 1 auto; display: flex; flex-direction: column; gap: 6px; min-width: 0; }",
			".pf-dock-row { padding: 5px 8px; background: #141a24; border: 1px solid #445; border-radius: 3px; white-space: nowrap; }",
			".pf-dock-row > span:first-child { display: block; margin-bottom: 3px; color: #9cf; font-size: 11px; }",
			".pf-dock-row select { max-width: 230px; }",
			".pf-dock-row input[type=number] { width: 46px !important; }",
			".pf-dock-row.pf-off { opacity: 0.4; }",
			".pf-dock-name { margin: 10px 0 0; color: #fff; font-size: 14px; font-weight: bold; }",
			// A Friendly Requests table's title, with its Copy button beside it.
			".pf-copy-bar { display: flex; align-items: center; gap: 8px; margin: 8px 0 3px; }",
			".pf-table-title { color: #cde; font-weight: bold; }",
			".pf-copy-bar .pf-button { padding: 1px 8px; font-size: 11px; }",
			// The new UI's page scrolls its tables' headers away; inside a scrolling table they stay put.
			".pf-mobile .pf-turn-scroll .pf-table th { position: sticky; }",
			".pf-box { border: 1px solid #445; border-radius: 3px; padding: 6px 8px; margin: 6px 0; }",
			// The Forecast item in the dashboard's left menu is blue, so it stands out from the client's own.
			"#PlanetForecastMenuItem, #PlanetForecastMenuItem * { color: #5fb4ff !important; }",
			"#PlanetForecastMenuItem:hover, #PlanetForecastMenuItem:hover * { color: #9fd4ff !important; }",
			".pf-dash { padding: 10px; color: #ddd; overflow: auto; }",
			".pf-dash .pf-table { width: auto; min-width: 60%; }",
			// New UI: views shown inside the client's full-screen page, which scrolls them.
			".pf-mobile { padding: 4px 2px 60px; color: #ddd; font: 12px Arial, Helvetica, sans-serif; }",
			".pf-panel.pf-inline { position: static; width: auto; max-height: none; transform: none; background: transparent; border: 0; box-shadow: none; }",
			".pf-inline .pf-panel-head { background: transparent; border: 0; padding: 2px 4px; }",
			".pf-inline .pf-panel-body { overflow: visible; }",
			".pf-mobile .pf-table th { position: static; }",
			".pf-mobile .pf-button { padding: 6px 12px; }",
			".pf-mobile .pf-dash { padding: 4px; }",
			".pf-mobile .pf-dash .pf-table { min-width: 0; width: 100%; }",
			// Friendly Requests tables that are only as wide as their content.
			".pf-dash .pf-table.pf-fit, .pf-mobile .pf-dash .pf-table.pf-fit { width: auto; min-width: 0; }",
		].join("\n");
		$("<style id='PlanetForecastStyles' type='text/css'></style>").text(css).appendTo("head");
	}

	/** A modal dialog over the game. Keys typed into it don't reach the client's hotkeys. */
	function Modal(title, width) {
		this.hotkeys = vgap.hotkeysOn;
		vgap.hotkeysOn = false;
		this.back = $("<div class='pf-modal-back'></div>").appendTo("body");
		this.box = $("<div class='pf-modal'></div>").css("width", width + "px").appendTo(this.back);
		$("<div class='pf-modal-title'></div>").text(title).appendTo(this.box);
		this.body = $("<div class='pf-modal-body'></div>").appendTo(this.box);
		this.foot = $("<div class='pf-modal-foot'></div>").appendTo(this.box);
		this.back.on("keydown keyup keypress", (e) => {
			e.stopPropagation();
			if (e.type === "keydown" && e.key === "Escape") {
				this.close();
			}
		});
		this.back.on("mousedown mouseup click wheel", (e) => e.stopPropagation());
	}

	Modal.prototype.button = function (label, onClick, primary) {
		return $("<button type='button' class='pf-button" + (primary ? " pf-primary" : "") + "'></button>")
			.text(label)
			.on("click", onClick)
			.appendTo(this.foot);
	};

	Modal.prototype.close = function () {
		this.back.remove();
		vgap.hotkeysOn = this.hotkeys !== false;
	};

	/**
	 * A dialog with Cancel and Save. `update` is called whenever an input changes and returns the
	 * validation message (null when the form can be saved); `save` is called on Save. The caller
	 * fills in the inputs and then calls modal.refresh() to show the first state.
	 */
	function formDialog(title, width, html, update, save, saveLabel) {
		const modal = new Modal(title, width);
		modal.body.html(html);
		modal.button("Cancel", () => modal.close());
		const saveButton = modal.button(saveLabel || "Save", () => {
			if (!saveButton.prop("disabled") && save() !== false) {
				modal.close();
				ui.refresh();
			}
		}, true);
		saveButton.prop("disabled", true);
		modal.refresh = () => {
			const message = update();
			saveButton.prop("disabled", !!message);
		};
		modal.body.on("input change", "input, select", () => modal.refresh());
		setTimeout(() => modal.body.find("input:visible").first().trigger("focus"), 0);
		return modal;
	}

	/** The form inputs of a dialog, by their data-f name. */
	function fields(root) {
		return {
			el: (name) => root.find("[data-f='" + name + "']"),
			num: (name) => num(root.find("[data-f='" + name + "']")),
			bool: (name) => root.find("[data-f='" + name + "']").prop("checked"),
			text: (name) => root.find("[data-f='" + name + "']").val(),
			set: (name, value) => {
				const el = root.find("[data-f='" + name + "']");
				if (el.is(":checkbox")) {
					el.prop("checked", !!value);
				} else {
					el.val(value == null ? "" : value);
				}
			},
		};
	}

	/** <option>s for parts or hulls, with "None" first when `noneLabel` is given. */
	function partOptions(parts, selected, noneLabel, withTech) {
		let html = noneLabel != null ? "<option value=''>" + esc(noneLabel) + "</option>" : "";
		for (const p of parts) {
			html += "<option value='" + p.id + "'" + (p.id === selected ? " selected" : "") + ">" + esc(p.name) + (withTech ? " (tech " + p.techlevel + ")" : "") + "</option>";
		}
		return html;
	}

	/** A cost table for part lines, with optional extra footer rows. */
	function costTableHtml(lines, total, showStock, extraFoot) {
		let html = "<table class='pf-table'><thead><tr><th class='pf-left'>Part</th><th>Qty</th>" + (showStock ? "<th>Stock</th>" : "") + "<th>MC</th><th>Dur</th><th>Trit</th><th>Moly</th></tr></thead><tbody>";
		for (const l of lines) {
			html += "<tr><td class='pf-left'>" + esc(l.label) + "</td><td>" + l.count + "</td>" + (showStock ? "<td>" + l.fromStock + "</td>" : "") +
				"<td>" + l.megacredits + "</td><td>" + l.duranium + "</td><td>" + l.tritanium + "</td><td>" + l.molybdenum + "</td></tr>";
		}
		const span = showStock ? 3 : 2;
		html += "</tbody><tfoot><tr><td class='pf-left' colspan='" + span + "'>" + esc(total.label) + "</td><td>" + total.megacredits + "</td><td>" + total.duranium + "</td><td>" + total.tritanium + "</td><td>" + total.molybdenum + "</td></tr>";
		for (const row of extraFoot || []) {
			html += "<tr><td class='pf-left' colspan='" + span + "'>" + esc(row.label) + "</td><td>" + row.megacredits + "</td><td>" + row.duranium + "</td><td>" + row.tritanium + "</td><td>" + row.molybdenum + "</td></tr>";
		}
		return html + "</tfoot></table>";
	}

	/** Footer rows for tech upgrades and the total with them. */
	function techFootRows(upgrades, total) {
		if (!upgrades.length) {
			return [];
		}
		const techTotal = upgrades.reduce((sum, u) => sum + u.megacredits, 0);
		return upgrades
			.map((u) => ({ label: "Upgrade " + u.area + " tech " + u.from + " → " + u.to, megacredits: u.megacredits, duranium: 0, tritanium: 0, molybdenum: 0 }))
			.concat([{ label: "Total with tech upgrades", megacredits: total.megacredits + techTotal, duranium: total.duranium, tritanium: total.tritanium, molybdenum: total.molybdenum }]);
	}

	// =============================================================================================
	// Order actions shared by the panels and dashboard
	// =============================================================================================

	function editOrder(order) {
		if (order.type === OrderType.Alchemy) {
			openAlchemyDialog({ order: order });
			return;
		}
		if (order.type === OrderType.ShipToShip) {
			openShipTransferDialog({ order: order });
			return;
		}
		const planet = findPlanet(order.planetId);
		if (!planet) {
			alert("Planet " + order.planetId + " is not in this turn.");
			return;
		}
		switch (order.type) {
			case OrderType.ShipTransfer:
				openShipTransferDialog({ order: order });
				break;
			case OrderType.Structures:
				openStructuresDialog(planet, order);
				break;
			case OrderType.BuildBase:
				openStarbaseDialog(planet, order);
				break;
			case OrderType.UpgradeBase:
				openUpgradeDialog(planet, order);
				break;
			case OrderType.BuildShip:
				openShipBuildDialog(planet, order, null);
				break;
			case OrderType.Clone:
				openCloneDialog(planet, order, null);
				break;
			case OrderType.Refit:
				openRefitDialog(planet, order);
				break;
		}
	}

	function isCopyable(order) {
		return order.type === OrderType.BuildShip || order.type === OrderType.Clone;
	}

	/** Opens a new ship build or clone prefilled from the order, on the next free turn. */
	function copyOrder(order) {
		const planet = findPlanet(order.planetId);
		if (!planet) {
			return;
		}
		if (order.type === OrderType.Clone) {
			if (noCloneReason(planet)) {
				alert(noCloneReason(planet));
				return;
			}
			openCloneDialog(planet, null, order);
		} else {
			openShipBuildDialog(planet, null, order);
		}
	}

	/**
	 * Adds a "Remove from Queue" button, on the left of the dialog's footer, to a dialog editing a
	 * queued ship build or clone. It asks for confirmation, then deletes the order and the tech
	 * upgrade saved with it, and closes the dialog.
	 */
	function addRemoveFromQueueButton(modal, order) {
		modal
			.button("Remove from Queue", () => {
				const linked = store.linkedOrders(order.id);
				const name = order.type === OrderType.Clone ? cloneSummary(order) : buildShipDescription(order);
				const message =
					"Remove the " + name + " from the build queue on turn " + order.turn + "?" +
					(linked.length ? "\n\nThe starbase tech upgrade saved with it is removed too." : "") +
					"\n\nThis can't be undone.";
				if (confirm(message)) {
					store.removeOrder(order.id);
					modal.close();
					ui.refresh();
				}
			})
			.addClass("pf-danger")
			.prependTo(modal.foot);
	}

	function deleteOrder(order) {
		const linked = store.linkedOrders(order.id);
		const message =
			"Delete the turn " + order.turn + " " + orderLabel(order) + " order" +
			(linked.length ? " and the starbase tech upgrade saved with it" : "") + "?";
		if (confirm(message)) {
			store.removeOrder(order.id);
			ui.refresh();
		}
	}

	/** Edit, copy and delete links for an order row. */
	function orderActionsHtml(order) {
		return (
			"<span class='pf-actions'>" +
			"<span class='pf-icon' data-act='edit' data-id='" + order.id + "' title='Edit'>✎</span>" +
			(isCopyable(order) ? "<span class='pf-icon' data-act='copy' data-id='" + order.id + "' title='Copy to a later turn'>⧉</span>" : "") +
			"<span class='pf-icon' data-act='delete' data-id='" + order.id + "' title='Delete'>✕</span>" +
			"</span>"
		);
	}

	/**
	 * A row of view tabs built like the client's own on the Reports, Planets and Starships pages
	 * (src/ui/shared/filter-buttons.js), so they share its style: tabs are { id, label, icon, count }.
	 */
	function viewTabs(name, tabs, current, open) {
		const bar = $("<div class='dashboard-filters' role='group'></div>").attr("aria-label", name);
		for (const tab of tabs) {
			const button = $("<button type='button'></button>")
				.attr("aria-pressed", String(tab.id === current))
				.on("click", () => open(tab.id))
				.appendTo(bar);
			$("<i aria-hidden='true'></i>").addClass("fas fa-" + tab.icon).appendTo(button);
			$("<span></span>").text(tab.label).appendTo(button);
			if (tab.count != null) {
				$("<b></b>").text(tab.count).appendTo(button);
			}
		}
		return bar;
	}

	/** Wires the order action links inside `root` (once, however often `root` is refilled). */
	function bindOrderActions(root) {
		root.off("click.pfActions").on("click.pfActions", "[data-act]", function (e) {
			e.stopPropagation();
			const order = store.getOrder(Number($(this).attr("data-id")));
			if (!order) {
				return;
			}
			const act = $(this).attr("data-act");
			if (act === "edit") {
				editOrder(order);
			} else if (act === "copy") {
				copyOrder(order);
			} else if (act === "delete") {
				deleteOrder(order);
			}
		});
	}

	// =============================================================================================
	// Panels next to the planet, starbase and ship screens
	// =============================================================================================

	/**
	 * The plugin's screen views. In the classic desktop UI they are a panel next to the planet,
	 * starbase or ship screen. In the new UI ("Use Mobile UI" in the client's settings) screens are
	 * a HUD over the map with a button bar at the bottom: a Forecast button is added to that bar,
	 * and it opens the view as one of the client's full-screen pages.
	 */
	const ui = {
		panel: null,
		/** Classic UI: the Movement panel next to the forecast panel, for another player's ship. */
		movePanel: null,
		/** The ship whose waypoints map clicks add, or null. */
		pickingFor: null,
		/** What the view shows: { kind: "planet" | "starbase" | "ship", id }. */
		subject: null,
		refreshTimer: null,
		/** The dashboard view being shown, or null. */
		dashView: null,
		/** New UI: the full-screen page showing the plugin, { kind: "screen" | "dash", pane, inner }. */
		overlay: null,

		/** True when the client uses the new (mobile style) UI, on a phone or on the desktop. */
		isNewUI() {
			return !!(vgap.useMobileUI && vgap.useMobileUI());
		},

		/** Shows the view for a screen the client just loaded. */
		show(kind, id) {
			this.subject = { kind: kind, id: id };
			if (this.isNewUI()) {
				this.addScreenButton();
			} else {
				this.render();
			}
		},

		hide() {
			this.subject = null;
			this.removePanels();
			if (this.pickingFor != null) {
				this.pickingFor = null;
				$("body").css("cursor", "");
			}
		},

		removePanels() {
			if (this.panel) {
				this.panel.remove();
				this.panel = null;
			}
			if (this.movePanel) {
				this.movePanel.remove();
				this.movePanel = null;
			}
		},

		/**
		 * Classic UI: a panel showing `content`, minimized to a vertical strip named `label` while the
		 * setting `collapsedKey` is set. Opening it minimizes the panel whose setting is `otherKey`, so
		 * only one is open at a time. Returns the panel; its body is kept as the "pfBody" data.
		 */
		makePanel(content, collapsedKey, label, otherKey) {
			const panel = $("<div class='pf-panel'></div>");
			placeUnderHover(panel);
			panel.on("keydown keyup keypress", (e) => e.stopPropagation());
			const collapsed = settings.get(collapsedKey);
			panel.toggleClass("pf-collapsed", !!collapsed);
			const body = fillPanel(panel, content, {
				showTitle: true,
				collapsed: collapsed,
				label: label,
				onToggle: () => {
					settings.set(collapsedKey, !collapsed);
					if (collapsed && otherKey) {
						settings.set(otherKey, true);
					}
					this.render();
				},
			});
			panel.data("pfBody", body);
			return panel;
		},

		/** Re-renders the view and any plugin dashboard view, after plans or the turn change. */
		refresh() {
			if (this.subject) {
				this.render();
			}
			if (this.dashView && this.dashShown()) {
				showDashboard(this.dashView);
			}
		},

		/** True while one of the plugin's dashboard views is on screen. */
		dashShown() {
			if (this.isNewUI()) {
				return this.overlayOpen() && this.overlay.kind === "dash";
			}
			return !!vgap.dashboardOpen && $(".pf-dash").length > 0;
		},

		/**
		 * Called after the client refreshes the screen the view belongs to. The new UI rebuilds the
		 * screen's button bar on every refresh, so the Forecast button goes back at once; the view
		 * itself re-renders soon, as the client often refreshes several times in a row.
		 */
		scheduleRefresh() {
			if (this.isNewUI()) {
				this.addScreenButton();
			}
			clearTimeout(this.refreshTimer);
			this.refreshTimer = setTimeout(() => {
				if (this.subject) {
					this.render();
				}
			}, 150);
		},

		render() {
			const subject = this.subject;
			if (!subject || !store.data) {
				return;
			}
			if (this.isNewUI()) {
				if (this.overlayOpen() && this.overlay.kind === "screen") {
					const content = this.overlay.view === "movement" ? movementPanel(findShip(subject.id)) : buildContent(subject);
					if (content) {
						fillPanel(this.overlay.inner, content, {});
						this.reflowOverlay();
					}
				} else {
					this.addScreenButton();
				}
				return;
			}

			const scroll = this.panel ? this.panel.find(".pf-panel-body").scrollTop() : 0;
			const turnScroll = this.panel ? this.panel.find(".pf-turn-scroll").scrollTop() || 0 : 0;
			const moveScroll = this.movePanel ? this.movePanel.find(".pf-panel-body").scrollTop() : 0;
			this.removePanels();
			// The dashboard covers the map; the panel comes back with the map.
			if (vgap.dashboardOpen) {
				return;
			}
			const content = buildContent(subject);
			if (!content) {
				this.hide();
				return;
			}
			// Another player's ship also gets the Movement panel. Minimized, its strip sits below the
			// Forecast strip; while either panel is open the other is hidden.
			const ship = subject.kind === "ship" ? findShip(subject.id) : null;
			const movement = ship ? movementPanel(ship) : null;
			const forecastOpen = !settings.get("collapsed");
			const movementOpen = !!movement && !forecastOpen && !settings.get("moveCollapsed");
			if (!movementOpen) {
				this.panel = this.makePanel(content, "collapsed", "Forecast", movement ? "moveCollapsed" : null);
				const body = this.panel.data("pfBody");
				if (body) {
					body.scrollTop(scroll);
					body.find(".pf-turn-scroll").scrollTop(turnScroll);
				}
			}
			if (movement && !forecastOpen) {
				this.movePanel = this.makePanel(movement, "moveCollapsed", "Movement", "collapsed");
				const moveBody = this.movePanel.data("pfBody");
				if (moveBody) {
					moveBody.scrollTop(moveScroll);
				}
			}
			this.position();
			if (subject.kind === "starbase") {
				showPlannedBuildInSpaceDock(findPlanet(subject.id));
			}
		},

		/** New UI: adds the Forecast button to the open screen's button bar, if it isn't there yet. */
		addScreenButton() {
			if (!this.subject || this.overlayOpen() || typeof commonui === "undefined" || !commonui.leftBottomButtons) {
				return;
			}
			const bar = commonui.leftBottomButtons;
			if (!document.body.contains(bar[0]) || !subjectAllowed(this.subject)) {
				return;
			}
			if (!bar.find(".pf-hud-button").length) {
				const button = commonui.getBottomButtonNew(commonui.fontAwesomeChar("fas fa-chart-line", 18, "#7fd0ff"), () => this.openScreenOverlay("forecast"));
				button.addClass("pf-hud-button").attr("title", "Forecast");
				commonui.addLeftBottom(button);
			}
			// Another player's ship also gets a Movement button.
			const ship = this.subject.kind === "ship" ? findShip(this.subject.id) : null;
			if (ship && ship.ownerid !== playerId() && !bar.find(".pf-hud-move").length) {
				const button = commonui.getBottomButtonNew(commonui.fontAwesomeChar("fas fa-route", 18, "#ffcf70"), () => this.openScreenOverlay("movement"));
				button.addClass("pf-hud-move").attr("title", "Movement");
				commonui.addLeftBottom(button);
			}
		},

		/** New UI: opens the forecast (or, for another player's ship, the movement) view for the current screen as a full-screen page. */
		openScreenOverlay(view) {
			const content = !this.subject ? null : view === "movement" ? movementPanel(findShip(this.subject.id)) : buildContent(this.subject);
			if (content) {
				this.showOverlay("screen", content.title, (inner) => fillPanel(inner, content, {}));
				this.overlay.view = view;
			}
		},

		/**
		 * New UI: shows plugin content as one of the client's full-screen pages. Going back returns
		 * to the screen it was opened from, or to the map.
		 */
		showOverlay(kind, title, fill) {
			const pane = $("<div class='pf-mobile'></div>");
			const inner = $("<div class='pf-panel pf-inline'></div>").appendTo(pane);
			inner.on("keydown keyup keypress", (e) => e.stopPropagation());
			fill(inner);
			const back = () => {
				this.overlay = null;
				const screen = vgap.activeScreen ? vgap.activeScreen() : null;
				if (screen && screen.refresh) {
					screen.refresh();
				} else if (vgap.map && vgap.map.deselect) {
					vgap.map.deselect();
				}
			};
			commonui.showMoreOverScreen(title, pane, back, back);
			this.overlay = { kind: kind, pane: pane, inner: inner };
		},

		overlayOpen() {
			return !!this.overlay && !!vgap.moreOpen && document.body.contains(this.overlay.inner[0]);
		},

		/** Lets the client's scroll pane pick up content that changed size. */
		reflowOverlay() {
			const jsp = this.overlay && this.overlay.pane.data("jsp");
			if (jsp) {
				jsp.reinitialise();
			}
		},

		/** Places the panel to the right of the screen, or of the client's side panel when it is open. */
		position() {
			const first = this.panel || this.movePanel;
			if (!first || !vgap.lc || this.isNewUI()) {
				return;
			}
			const scale = vgap.scale || 1;
			const lcRect = vgap.lc[0].getBoundingClientRect();
			// The screen may still be sliding in, so use where it ends up: against the left edge.
			let left = vgap.lc.outerWidth() * scale;
			if (vgap.moreOpen && vgap.more && vgap.more.is(":visible")) {
				// Where the side panel ends up, as the client's openPanel places it, not where it is now:
				// screens such as the cargo transfer call showMore again on every click, which slides the
				// panel back in, so its on-screen position at that moment moves the strip around.
				const moreLeft = vgap.landscape && vgap.lcOpen ? vgap.lc.width() * scale : 0;
				left = Math.max(left, moreLeft + vgap.more.outerWidth() * scale);
			}
			const top = Math.max(0, lcRect.top);
			const maxHeight = Math.max(200, (window.innerHeight - top - 8) / scale);
			first.css({
				left: left + "px",
				top: top + "px",
				transform: "scale(" + scale + ")",
				"max-height": maxHeight + "px",
			});
			// The build queue stops at the bottom of the starbase screen and scrolls past that.
			const screenHeight = vgap.lc.outerHeight() || maxHeight;
			first.find(".pf-queue").css("max-height", Math.max(120, Math.min(maxHeight, screenHeight)) + "px");
			// Both minimized: the Movement strip sits below the Forecast strip.
			if (this.panel && this.movePanel) {
				const below = top + this.panel.outerHeight() * scale;
				this.movePanel.css({
					left: left + "px",
					top: below + "px",
					transform: "scale(" + scale + ")",
					"max-height": Math.max(100, (window.innerHeight - below - 8) / scale) + "px",
				});
			}
		},
	};

	/**
	 * Classic UI: puts a panel under the client's hover popup (#HoverContent). The popup lives in the
	 * game's container (#PlanetsContainer), so a panel on the body sits in a different layer and draws
	 * over it. The panel goes into the same container, just before the popup, at the popup's z-index:
	 * the popup comes later in the same layer and draws over it, while the map, earlier, stays under
	 * it. Without the popup the panel goes on the body.
	 */
	function placeUnderHover(panel) {
		const hover = document.getElementById("HoverContent");
		if (!hover || !hover.parentElement || hover.parentElement === document.body) {
			panel.appendTo("body");
			return;
		}
		hover.parentElement.insertBefore(panel[0], hover);
		const z = parseInt(getComputedStyle(hover).zIndex, 10);
		panel.css("z-index", isNaN(z) ? "auto" : z);
	}

	/** The view for a screen: title, optional header input, tabs, body and footer buttons; null when there is none. */
	function buildContent(subject) {
		if (subject.kind === "planet") {
			return planetPanel(findPlanet(subject.id));
		}
		if (subject.kind === "starbase") {
			return starbasePanel(findPlanet(subject.id));
		}
		return shipPanel(findShip(subject.id));
	}

	/** True when the screen has a view: any planet, starbase or ship in the turn, whoever owns it. */
	function subjectAllowed(subject) {
		return subject.kind === "ship" ? !!findShip(subject.id) : !!findPlanet(subject.id);
	}

	/**
	 * Fills `target` with a view: a header (the title, when `showTitle`; the header input; a
	 * collapse toggle, when `onToggle`), the tabs, the body and the footer. Returns the body, or
	 * null when collapsed.
	 */
	function fillPanel(target, content, options) {
		target.empty();
		// The build queue shows only while the forecast is hidden, to the left of the Forecast button.
		if (options.collapsed && content.side) {
			target.append(content.side);
		}
		// Collapsed, a + button queues a ship without opening the forecast: in the build queue's
		// title, or on its own beside the Forecast strip when nothing is queued yet.
		if (options.collapsed && content.quickAdd) {
			const add = $("<button type='button' class='pf-quick-add'>+</button>")
				.attr("title", content.quickAdd.title)
				.on("click", (e) => {
					e.stopPropagation();
					content.quickAdd.open();
				});
			const title = content.side ? content.side.find(".pf-queue-title") : $();
			if (title.length) {
				title.append(add);
			} else {
				$("<div class='pf-quick-add-strip'></div>").append(add).appendTo(target);
			}
		}
		if (options.showTitle || options.onToggle || content.headExtra) {
			const head = $("<div class='pf-panel-head'></div>").appendTo(target);
			$("<span class='pf-panel-title'></span>")
				.text(options.collapsed ? options.label || "Forecast" : options.showTitle ? content.title : "")
				.attr("title", content.title)
				.appendTo(head);
			if (!options.collapsed && content.headExtra) {
				head.append(content.headExtra);
			}
			if (options.onToggle) {
				const toggle = $("<span class='pf-toggle'></span>")
					.text(options.collapsed ? "»" : "«")
					.attr("title", (options.collapsed ? "Show the " : "Hide the ") + String(options.label || "Forecast").toLowerCase() + " panel");
				if (options.collapsed) {
					// Collapsed, the whole vertical strip expands the panel. A column of » arrows runs
					// right of the text from the top of the strip to the bottom.
					toggle.text("").addClass("pf-toggle-column").appendTo(head);
					head.attr("title", "Show the " + String(options.label || "Forecast").toLowerCase() + " panel").on("click", options.onToggle);
				} else {
					toggle.on("click", options.onToggle).appendTo(head);
				}
			}
		}
		if (options.collapsed) {
			bindOrderActions(target);
			return null;
		}
		if (content.tabs) {
			target.append(content.tabs);
		}
		const body = $("<div class='pf-panel-body'></div>").appendTo(target).append(content.body);
		if (content.foot && content.foot.children().length) {
			target.append(content.foot);
		}
		bindOrderActions(target);
		limitTurnRows(body, TURN_ROWS_SHOWN);
		return body;
	}

	/** Turn rows the planet forecast's tables show before the rest scroll. */
	const TURN_ROWS_SHOWN = 10;

	/**
	 * Cuts each turn table in `root` (.pf-turn-scroll) off after `rows` rows, scrolling past them
	 * under the table's header. Measured once the table is on the page.
	 */
	function limitTurnRows(root, rows) {
		const fit = () => {
			root.find(".pf-turn-scroll").each(function () {
				const box = $(this);
				const head = box.find("thead").outerHeight() || 0;
				const row = box.find("tbody tr").first().outerHeight() || 0;
				if (row > 0) {
					box.css("max-height", Math.ceil(head + row * rows + 1) + "px");
				}
			});
		};
		fit();
		// Not yet on the page (the new UI fills its page before showing it): measure once it is.
		setTimeout(fit, 0);
	}

	/** The note shown instead of plans when an older turn is loaded. */
	function olderTurnNote() {
		return $("<div class='pf-note'></div>").text(
			"Turn " + currentTurn() + " is an older turn. Plans are made against the latest turn (" + vgap.nowTurn + ")."
		);
	}

	/** Planned orders with why each is ignored or can't happen, for an order table. */
	function orderRows(planet, orders) {
		const short = shipBuildProblems(planet);
		return orders.map((order) => {
			const t = toTransfer(order);
			return {
				order: order,
				transfer: t,
				ignored: ignoredReason(t, planet),
				problem: order.type === OrderType.BuildShip || order.type === OrderType.Clone || order.type === OrderType.Refit ? noStarbaseReason(order.turn, planet) : null,
				// A queued ship that lacks the starbase or resources to be built.
				short: short.get(order.id) || transferLocationProblem(order),
			};
		});
	}

	/** A table of a planet's orders, with edit, copy and delete links. */
	function orderTableHtml(rows, showStructures) {
		let html = "<table class='pf-table'><thead><tr><th></th><th>T#</th><th class='pf-left'>Ship</th><th class='pf-left'>Order</th><th>Dur</th><th>Trit</th><th>Moly</th><th>MC</th><th>Sup</th>";
		html += showStructures ? "<th>ΔF</th><th>ΔM</th><th>ΔD</th><th>Clans</th><th>End</th>" : "";
		html += "</tr></thead><tbody>";
		for (const r of rows) {
			const t = r.transfer;
			const cls = r.ignored ? "pf-ignored" : r.short ? "pf-short" : r.problem ? "pf-problem" : "";
			const label = t.type === OrderType.ShipTransfer ? "Ship Transfer S" + t.entityId : orderLabel(r.order);
			html += "<tr class='" + cls + "' title='" + esc(r.ignored || r.short || r.problem || t.text) + "'><td class='pf-left'>" + orderActionsHtml(r.order) + "</td>";
			// The ship a Super Refit is for; a refit that only builds stock has none.
			const ship = t.type === OrderType.Refit && r.order.shipId > 0 ? String(r.order.shipId) : "";
			html += "<td>" + t.turn + "</td><td class='pf-left'>" + ship + "</td><td class='pf-left pf-wrap'>" + esc(label) + "</td>";
			for (const key of ["duranium", "tritanium", "molybdenum", "megacredits", "supplies"]) {
				html += "<td class='" + signClass(t[key]) + "'>" + t[key] + "</td>";
			}
			if (showStructures) {
				for (const key of ["factories", "mines", "defense", "clans"]) {
					html += "<td class='" + signClass(t[key]) + "'>" + t[key] + "</td>";
				}
				html += "<td>" + (t.atTurnEnd ? "Yes" : "No") + "</td>";
			}
			html += "</tr>";
		}
		if (!rows.length) {
			html += "<tr><td class='pf-left pf-note' colspan='" + (showStructures ? 14 : 9) + "'>No orders planned.</td></tr>";
		}
		return html + "</tbody></table>";
	}

	function forecastCellHtml(cell, highlightNegative) {
		const negative = highlightNegative && cell.total < 0;
		return "<td class='" + (negative ? "pf-negcell " : "") + (cell.tooltip ? "pf-has-tip" : "") + "' title='" + esc(cell.tooltip) + "'><b>" + cell.total + "</b>" + changeSuffix(cell.change) + "</td>";
	}

	/**
	 * The resource forecast table. Turns in `shortTurns` (turn → why) have a queued ship that lacks
	 * the starbase or resources to be built; their rows are tinted red, with the reason on hover.
	 */
	function forecastTableHtml(rows, shortTurns) {
		let html = "<table class='pf-table'><thead><tr><th>T#</th><th class='pf-left'>Build</th><th>Dur</th><th>Trit</th><th>Moly</th><th>MC</th><th>Sup</th><th>Fact</th><th>Mines</th></tr></thead><tbody>";
		for (const r of rows) {
			const short = shortTurns ? shortTurns.get(r.turn) : null;
			const tip = [short, r.buildTooltip].filter((s) => !!s).join("\n");
			html += "<tr class='" + (short ? "pf-short" : "") + "'><td>" + r.turn + "</td><td class='pf-left pf-wrap" + (tip ? " pf-has-tip" : "") + "' title='" + esc(tip) + "'>" + esc(r.build) + "</td>";
			html += forecastCellHtml(r.duranium, true) + forecastCellHtml(r.tritanium, true) + forecastCellHtml(r.molybdenum, true);
			html += forecastCellHtml(r.megacredits, true) + forecastCellHtml(r.supplies, true);
			html += forecastCellHtml(r.factories, false) + forecastCellHtml(r.mines, false) + "</tr>";
		}
		return html + "</tbody></table>";
	}

	/** The planet panel: resource forecast, the planet's orders, tax events and population. */
	function planetPanel(planet) {
		if (!planet) {
			return null;
		}
		const title = "Forecast: " + planet.name + " (#" + planet.id + ")";
		if (!isLatestTurn()) {
			return { title: title, body: olderTurnNote() };
		}

		const turnsInput = $("<label>Turns <input type='number' min='1' max='200'></label>");
		turnsInput
			.find("input")
			.val(settings.get("turnsToForecast"))
			.on("change", function () {
				const value = num(this);
				if (value != null && value >= 1) {
					settings.set("turnsToForecast", Math.min(200, Math.round(value)));
					ui.render();
				}
			});

		const tab = settings.get("planetTab");
		const orders = store.ordersForPlanet(planet.id);
		const tabs = viewTabs(
			"Forecast views",
			[
				{ id: "forecast", label: "Forecast", icon: "chart-line" },
				{ id: "orders", label: "Orders", icon: "list-check", count: orders.length || null },
				{ id: "taxes", label: "Taxes", icon: "coins" },
				{ id: "population", label: "Population", icon: "users" },
			],
			tab,
			(id) => {
				settings.set("planetTab", id);
				ui.render();
			}
		);

		const rows = planetForecast(planet, settings.get("turnsToForecast"));
		const body = $("<div></div>");
		const foot = $("<div class='pf-panel-foot'></div>");

		if (tab === "orders") {
			body.html(orderTableHtml(orderRows(planet, orders), true));
			$("<button type='button' class='pf-button'>Build Structures</button>").on("click", () => openStructuresDialog(planet, null)).appendTo(foot);
			$("<button type='button' class='pf-button'>Construct Starbase</button>")
				.prop("disabled", !!findStarbase(planet.id))
				.attr("title", findStarbase(planet.id) ? "This planet already has a starbase." : "")
				.on("click", () => openStarbaseDialog(planet, null))
				.appendTo(foot);
			$("<span class='pf-note'></span>").text("Ship transfers are planned on the ship screen, starbase orders on the starbase screen.").appendTo(foot);
		} else if (tab === "taxes") {
			const records = store.taxTurnsForPlanet(planet.id);
			let html = "<table class='pf-table'><thead><tr><th></th><th>T#</th><th class='pf-left'>Event</th><th>N Tax</th><th>N ΔHappy</th><th>N Happy</th><th>C Tax</th><th>C ΔHappy</th><th>C Happy</th><th>MC</th></tr></thead><tbody>";
			for (const r of rows) {
				const tax = r.tax;
				const has = records.some((e) => e.turn === tax.turn);
				html += "<tr><td class='pf-left'><span class='pf-icon' data-tax='edit' data-turn='" + tax.turn + "' title='Edit tax events for this turn'>✎</span>" +
					(has ? "<span class='pf-icon' data-tax='delete' data-turn='" + tax.turn + "' title='Delete tax events for this turn'>✕</span>" : "") + "</td>";
				html += "<td>" + tax.turn + "</td><td class='pf-left pf-wrap'>" + esc(tax.events) + "</td>";
				html += "<td>" + tax.nativeTaxRate + "</td><td>" + signed(tax.nativeHappyChange) + "</td><td class='" + happinessClass(tax.nativeHappy) + "'>" + tax.nativeHappy + "</td>";
				html += "<td>" + tax.colonistTaxRate + "</td><td>" + signed(tax.colonistHappyChange) + "</td><td class='" + happinessClass(tax.colonistHappy) + "'>" + tax.colonistHappy + "</td>";
				html += "<td>" + (tax.megacredits + tax.ladyRoyale) + "</td></tr>";
			}
			body.html("<div class='pf-turn-scroll'>" + html + "</tbody></table></div>");
			body.on("click", "[data-tax]", function () {
				const turn = Number($(this).attr("data-turn"));
				if ($(this).attr("data-tax") === "edit") {
					openTaxEventDialog(planet, turn);
				} else if (confirm("Delete all tax events on turn " + turn + "?")) {
					store.replaceTaxTurns(planet.id, [turn], []);
					ui.refresh();
				}
			});
			$("<button type='button' class='pf-button'>Add Tax Event</button>").on("click", () => openTaxEventDialog(planet, null)).appendTo(foot);
			$("<button type='button' class='pf-button'>Bulk Tax</button>").on("click", () => openBulkTaxDialog(planet)).appendTo(foot);
		} else if (tab === "population") {
			let html = "<table class='pf-table'><thead><tr><th>T#</th><th>C Tax</th><th>C Happy</th><th>Clans / Max</th><th>N Tax</th><th>N Happy</th><th>Natives / Max</th></tr></thead><tbody>";
			for (const r of rows) {
				const p = r.population;
				html += "<tr><td>" + p.turn + "</td><td>" + p.colonistTaxRate + "</td><td class='" + happinessClass(p.colonistHappy) + "'>" + p.colonistHappy + "</td>";
				html += "<td>" + p.clans + " / " + p.colonistMax + changeSuffix(p.clansChange) + "</td>";
				html += "<td>" + p.nativeTaxRate + "</td><td class='" + happinessClass(p.nativeHappy) + "'>" + p.nativeHappy + "</td>";
				html += "<td>" + p.nativeClans + " / " + p.nativeMax + changeSuffix(p.nativeClansChange) + "</td></tr>";
			}
			body.html("<div class='pf-turn-scroll'>" + html + "</tbody></table></div>");
		} else {
			body.html("<div class='pf-turn-scroll'>" + forecastTableHtml(rows, shortBuildTurns(planet)) + "</div>");
		}

		return { title: title, headExtra: turnsInput, tabs: tabs, body: body, foot: foot };
	}

	/** The starbase panel: the starbase's orders and what the planet has on hand for them. */
	function starbasePanel(planet) {
		if (!planet) {
			return null;
		}
		const title = "Starbase Orders: " + planet.name + " (#" + planet.id + ")";
		if (!isLatestTurn()) {
			return { title: title, body: olderTurnNote() };
		}
		const orders = store.ordersForPlanet(planet.id).filter((o) => STARBASE_ORDER_TYPES.includes(o.type));
		const body = $("<div></div>");
		const queued = buildingThisTurn(planet);
		const starbase = findStarbase(planet.id);
		let html = "";
		if (starbase) {
			html += "<div class='pf-note'>Tech: Hull " + starbase.hulltechlevel + ", Engine " + starbase.enginetechlevel + ", Beam " + starbase.beamtechlevel + ", Torp " + starbase.torptechlevel +
				(queued ? ". Building this turn: " + esc(queued) : "") + ".</div>";
		} else if (queued) {
			html += "<div class='pf-note'>Building this turn: " + esc(queued) + ".</div>";
		}
		html += orderTableHtml(orderRows(planet, orders), false);

		// What the planet has on hand on each turn with starbase orders, and the first shortfall.
		const lastTurn = Math.max.apply(null, [currentTurn()].concat(orders.map((o) => o.turn)));
		const rows = planetForecast(planet, lastTurn - currentTurn());
		const orderTurns = new Set([currentTurn()].concat(orders.map((o) => o.turn)));
		html += "<div class='pf-section'>On hand when the orders are carried out</div>";
		html += forecastTableHtml(rows.filter((r) => orderTurns.has(r.turn)), shortBuildTurns(planet));
		const short = rows.find((r) => Object.values(availableResources(r)).some((v) => v < 0));
		if (short) {
			const missing = RESOURCES.filter((res) => availableResources(short)[res.key] < 0)
				.map((res) => -availableResources(short)[res.key] + " " + res.label)
				.join(", ");
			html += "<p class='pf-warn'>The planet runs short on turn " + short.turn + ": " + esc(missing) + " missing. See the planet's forecast for the details.</p>";
		}
		body.html(html);

		const foot = $("<div class='pf-panel-foot'></div>");
		const side = buildQueueHtml(planet);
		$("<button type='button' class='pf-button'>Queue Ship</button>")
			.attr("title", "Add a ship to the build queue for a later turn. This turn's build is set on the starbase screen.")
			.on("click", () => openShipBuildDialog(planet, null, null))
			.appendTo(foot);
		// Disabled, with the reason on hover, for races that can't clone or Super Refit.
		const noClone = noCloneReason(planet);
		const noRefit = noRefitReason(planet);
		$("<button type='button' class='pf-button'>Clone Ship</button>")
			.prop("disabled", !!noClone)
			.attr("title", noClone || "")
			.on("click", () => openCloneDialog(planet, null, null))
			.appendTo(foot);
		$("<button type='button' class='pf-button'>Refit Ship</button>")
			.prop("disabled", !!noRefit)
			.attr("title", noRefit || "")
			.on("click", () => openRefitDialog(planet, null))
			.appendTo(foot);
		$("<button type='button' class='pf-button'>Upgrade Starbase</button>").on("click", () => openUpgradeDialog(planet, null)).appendTo(foot);
		const quickAdd = { title: "Queue a ship for a later turn", open: () => openShipBuildDialog(planet, null, null) };
		return { title: title, body: body, foot: foot, side: side, quickAdd: quickAdd };
	}

	/**
	 * A ship design's full loadout for a hover, one part per line, e.g. "Missouri Class Battleship
	 * / Engines: 6 × Transwarp Drive / Beams: 8 × Heavy Disruptor / Torp tubes: 6 × Mark 7 Photon /
	 * Cost: 1215 MC, 351 Dur, 154 Trit, 425 Moly".
	 */
	function loadoutTooltip(order) {
		const hull = findHull(order.hullId);
		const engine = vgap.getEngine(order.engineId);
		const beam = vgap.getBeam(order.beamId);
		const torpedo = vgap.getTorpedo(order.torpedoId);
		const engines = order.engineCount || 0;
		const beams = order.beamCount || 0;
		const tubes = order.type === OrderType.Clone ? order.torpCount || 0 : order.launcherCount || 0;
		const cost = order.cost || {};
		const lines = [];
		if (order.type === OrderType.Clone) {
			lines.push("Clone of S" + order.shipId + (order.shipName ? " " + order.shipName : ""));
		}
		lines.push(hull ? hull.name : "Unknown hull");
		lines.push("Engines: " + (engine && engines > 0 ? engines + " × " + engine.name : "none"));
		if (!hull || hull.beams > 0) {
			lines.push("Beams: " + (beam && beams > 0 ? beams + " × " + beam.name : "none"));
		}
		if (!hull || hull.launchers > 0) {
			lines.push("Torp tubes: " + (torpedo && tubes > 0 ? tubes + " × " + torpedo.name : "none"));
		}
		if (hull && hull.fighterbays > 0) {
			lines.push("Fighter bays: " + hull.fighterbays);
		}
		lines.push("Cost: " + (cost.megacredits || 0) + " MC, " + (cost.duranium || 0) + " Dur, " + (cost.tritanium || 0) + " Trit, " + (cost.molybdenum || 0) + " Moly");
		lines.push("Turn " + order.turn + ". Click to edit.");
		return lines.join("\n");
	}

	/**
	 * The starbase's queue of planned ship builds after this turn, top to bottom: each Construct Ship
	 * and Clone Ship order by turn, with the hull's picture as the client shows it and the full
	 * loadout on hover. This turn's build is left out; it is set on the starbase screen. Null when
	 * nothing is queued. Clicking a build opens it for editing.
	 */
	function buildQueueHtml(planet) {
		const entries = [];
		const problems = shipBuildProblems(planet);
		for (const order of store.ordersForPlanet(planet.id)) {
			if ((order.type !== OrderType.BuildShip && order.type !== OrderType.Clone) || order.turn <= currentTurn()) {
				continue;
			}
			const short = problems.get(order.id) || null;
			entries.push({
				hullId: order.hullId,
				beams: order.beamCount,
				turn: order.turn,
				label: order.type === OrderType.Clone ? "Clone of S" + order.shipId : null,
				tip: (short ? short + "\n\n" : "") + loadoutTooltip(order),
				short: short,
				order: order,
			});
		}
		if (!entries.length) {
			return null;
		}
		const queue = $("<div class='pf-queue'></div>");
		$("<div class='pf-queue-title'></div>").text("Build queue").appendTo(queue);
		for (const e of entries) {
			const hull = findHull(e.hullId);
			const item = $("<div class='pf-queue-item pf-queue-edit'></div>")
				.toggleClass("pf-short", !!e.short)
				.attr({ title: e.tip, "data-act": "edit", "data-id": e.order.id })
				.appendTo(queue);
			$("<img alt=''>").attr("src", vgap.hullImg(e.hullId, false, e.beams)).appendTo(item);
			$("<div class='pf-queue-hull'></div>").text(hull ? hull.name : "Unknown hull").appendTo(item);
			$("<div class='pf-note'></div>")
				.text("Turn " + e.turn + (e.label ? " · " + e.label : ""))
				.appendTo(item);
		}
		return queue;
	}

	/**
	 * Classic UI: on another player's starbase, shows the ship planned for this turn in the starbase
	 * screen's own Build Ship slot (the client's Space Dock section, #SpaceDockbar), laid out as the
	 * client shows a ship being built: the hull's picture, then its hull and parts. The client leaves
	 * that slot as an empty "Build Ship" there, since it can't see the other player's build. Clicking
	 * the ship opens the plan for editing. Called whenever the client draws the starbase screen.
	 */
	function showPlannedBuildInSpaceDock(planet) {
		const bar = $("#SpaceDockbar");
		if (!planet || !bar.length) {
			return;
		}
		bar.find(".pf-dock-planned").remove();
		bar.removeClass("pf-dock-short");
		const pic = bar.find("#BuildShipPic");
		pic.removeClass("pf-dock-short").removeAttr("title");
		// Put back the client's own picture (the empty dock) if a planned ship replaced it, so a plan
		// removed since leaves the slot as the client drew it.
		if (pic.attr("data-pf-src")) {
			pic.attr("src", pic.attr("data-pf-src")).removeAttr("data-pf-src");
		}
		const order = plannedBuildThisTurn(planet);
		const starbase = findStarbase(planet.id);
		if (!order || (starbase && starbase.isbuilding)) {
			bar.find("#NoBuildYet").show();
			return;
		}
		// Tinted red, with the reason on hover, when the ship can't be built or cloned this turn.
		const problem = shipBuildProblems(planet).get(order.id) || null;
		const hull = findHull(order.hullId);
		const engine = vgap.getEngine(order.engineId);
		const beam = vgap.getBeam(order.beamId);
		const torpedo = vgap.getTorpedo(order.torpedoId);
		const tubes = order.type === OrderType.Clone ? order.torpCount : order.launcherCount;
		// The red goes on the ship's picture, not the slot around it. The client's picture is kept to
		// put back when the plan is gone.
		pic.each(function () {
			$(this).attr("data-pf-src", $(this).attr("src") || "");
		});
		pic
			.attr("src", vgap.hullImg(order.hullId, false, order.beamCount))
			.toggleClass("pf-dock-short", !!problem)
			.attr("title", problem || null);
		bar.find("#NoBuildYet").hide();
		const data = $("<div id='SpacedockData' class='pf-dock-planned'></div>")
			.attr(
				"title",
				(problem ? problem + "\n\n" : "") + "Planned in the forecast: shown as this world's build this turn. Click to edit.\n\n" + loadoutTooltip(order)
			)
			.on("click", (e) => {
				e.stopPropagation();
				editOrder(order);
			});
		if (order.type === OrderType.Clone) {
			$("<div id='StarbaseClone'></div>").text("Clone").appendTo(data);
		}
		$("<span></span>").text(hull ? hull.name : "Unknown hull").appendTo(data);
		if (hull && hull.engines > 0 && engine) {
			$("<span></span>").text(engine.name).appendTo(data);
		}
		if (hull && hull.beams > 0 && beam && order.beamCount > 0) {
			$("<span></span>").text(order.beamCount + " " + beam.name).appendTo(data);
		}
		if (hull && hull.launchers > 0 && torpedo && tubes > 0) {
			$("<span></span>").text(tubes + " " + torpedo.name).appendTo(data);
		} else if (hull && hull.fighterbays > 0) {
			$("<span></span>").text(hull.fighterbays + " fighter bays").appendTo(data);
		}
		bar.find("#BuildShipPic").first().after(data);
	}

	/** The ship panel: the ship's planned transfers at every planet, with its projected cargo. */
	function shipPanel(ship) {
		if (!ship) {
			return null;
		}
		const hull = findHull(ship.hullid);
		const title = "Ship Transfers: " + ship.name + " (#" + ship.id + ")";
		if (!isLatestTurn()) {
			return { title: title, body: olderTurnNote() };
		}
		const rows = shipOrderRows(ship.id);
		let cargo = shipCargo(ship);
		const weight = (c) => c.duranium + c.tritanium + c.molybdenum + c.supplies + c.clans;
		let html = "<div class='pf-note'>" + esc(hull ? hull.name : "") + ". Amounts are the ship's view: positive is loaded onto the ship, negative is dropped off.</div>";
		if (rows.some((r) => r.conflict)) {
			html += "<p class='pf-error'>Rows in red are turns where the ship has transfers at more than one planet.</p>";
		}
		html += "<table class='pf-table'><thead><tr><th></th><th>Turn</th><th class='pf-left'>Planet or ship</th>";
		for (const c of CARGO) {
			html += "<th>" + c.label + "</th>";
		}
		html += "<th>Cargo</th></tr></thead><tbody>";
		html += "<tr><td></td><td>" + currentTurn() + "</td><td class='pf-left'>On ship now</td>";
		for (const c of CARGO) {
			html += "<td>" + cargo[c.key] + "</td>";
		}
		html += "<td>" + (weight(cargo) + shipAmmo(ship)) + (hull ? " / " + hull.cargo : "") + "</td></tr>";
		for (const r of rows) {
			const ignored = r.ignored;
			cargo = r.after;
			const over = hull && weight(cargo) + shipAmmo(ship) > hull.cargo;
			const negative = CARGO.some((c) => cargo[c.key] < 0);
			const tooRich = cargo.megacredits > MAX_SHIP_MEGACREDITS;
			const overFuel = hull && cargo.neutronium > hull.fueltank;
			const located = ignored ? null : r.location;
			const cls =
				(ignored ? "pf-ignored" : r.conflict ? "pf-conflict" : negative || over || tooRich || overFuel ? "pf-problem" : "") + (located ? " pf-short" : "");
			const tip =
				ignored ||
				[located, r.note].concat(
				negative
					? "The ship drops off more than it is projected to carry."
					: over
					? "The ship is projected to carry more than its hull holds."
					: tooRich
					? "The ship is projected to carry " + cargo.megacredits + " MC, more than the " + MAX_SHIP_MEGACREDITS + " MC a ship can hold."
					: overFuel
					? "The ship is projected to carry " + cargo.neutronium + " fuel, more than its " + hull.fueltank + " fuel tank holds."
					: "").filter((t) => !!t).join("\n");
			// The giving side of a transfer set in the client: shown, but already off the ship's cargo.
			const alreadyOff = r.event.kind === "inGame" && r.event.order.fromShipId === ship.id;
			html += "<tr class='" + cls + "' title='" + esc(tip) + "'><td class='pf-left'>" + (r.order ? orderActionsHtml(r.order) : "") + "</td>";
			html += "<td>" + r.turn + (r.atTurnEnd ? " end" : "") + "</td><td class='pf-left'>" + esc(r.place) + " <span class='pf-note'>" + esc(r.placeNote) + "</span></td>";
			for (const c of CARGO) {
				html += alreadyOff
					? "<td class='pf-note'>" + (r[c.key] ? "(" + r[c.key] + ")" : "") + "</td>"
					: "<td class='" + signClass(r[c.key]) + "'>" + signedOrBlank(r[c.key]) + "</td>";
			}
			html += "<td>" + (weight(cargo) + shipAmmo(ship)) + "</td></tr>";
		}
		if (!rows.length) {
			html += "<tr><td></td><td class='pf-left pf-note' colspan='" + (CARGO.length + 3) + "'>No transfers planned from turn " + currentTurn() + " on.</td></tr>";
		}
		html += "</tbody></table>";
		if (rows.some((r) => r.event.kind === "inGame")) {
			html += "<p class='pf-note'>Transfers marked \"Set in client\" are the cargo set this turn to go to another player's ship; it moves at turn end. Amounts in brackets have already been taken off this ship.</p>";
		}
		if (hull && isAlchemyHull(hull.id) && ship.ownerid === playerId()) {
			const mode = alchemyModeForCode(hull.id, ship.friendlycode);
			html += "<p class='pf-note'>" +
				(mode === "nal"
					? "Friendly code nal: no alchemy this turn."
					: "This turn's alchemy (" + esc(alchemyName(hull, mode)) + ", from the friendly code) is counted at turn end.") +
				" Later turns only count alchemy planned with the Alchemy button.</p>";
		}
		const body = $("<div></div>").html(html);

		const foot = $("<div class='pf-panel-foot'></div>");
		$("<button type='button' class='pf-button'>Planet to Ship Transfer</button>")
			.on("click", () => openShipTransferDialog({ shipId: ship.id, planetId: defaultTransferPlanet(ship) }))
			.appendTo(foot);
		$("<button type='button' class='pf-button'>Ship to Ship Transfer</button>")
			.on("click", () => openShipTransferDialog({ shipId: ship.id, fromShipId: defaultTransferShip(ship), withShip: true }))
			.appendTo(foot);
		if (hull && isAlchemyHull(hull.id)) {
			$("<button type='button' class='pf-button'>Alchemy</button>")
				.attr("title", "Plan alchemy for later turns. This turn's alchemy is set by the ship's friendly code.")
				.on("click", () => openAlchemyDialog({ shipId: ship.id }))
				.appendTo(foot);
		}
		return { title: title, body: body, foot: foot };
	}

	/** Another of the player's ships at the same place as the ship, or null. */
	function defaultTransferShip(ship) {
		const other = vgap.ships
			.filter((s) => s.id !== ship.id && s.ownerid === playerId() && s.x === ship.x && s.y === ship.y)
			.sort((a, b) => a.id - b.id)[0];
		return other ? other.id : null;
	}

	/**
	 * The ship's course turn by turn, from the course set for it now: each turn it moves its speed
	 * (warp², doubled for gravitonic hulls) towards its target, stops there, then heads for the next
	 * waypoint the next turn, and is pulled onto a planet whose warp well it ends in, as the client's
	 * getNextLoc does. An intercepting ship heads for its target's position now. A towed ship follows
	 * its tower, so another player's ship towed by one of the player's ships follows that ship's
	 * course; another player's ship given a movement plan follows the plan. Fuel, hyperjumps and
	 * chunnels aren't followed. One step per turn up to `toTurn` (or until the course ends, when
	 * `untilArrival`): { turn, x, y, dist, speed }, where turn is the turn it starts there and dist the
	 * light years moved to get there. Null for a ship whose course isn't known.
	 */
	function courseSteps(ship, toTurn, untilArrival) {
		if (!courseKnown(ship)) {
			return null;
		}
		const mover = towingShip(ship) || plannedShip(ship);
		let x = ship.x;
		let y = ship.y;
		// The course: the target, then each waypoint after it.
		let stops = [];
		const intercepted = mover.mission === 7 && mover.mission1target ? findShip(mover.mission1target) : null;
		if (intercepted) {
			stops = [{ x: intercepted.x, y: intercepted.y }];
		} else if (mover.targetx !== mover.x || mover.targety !== mover.y) {
			stops.push({ x: mover.targetx, y: mover.targety });
			for (const wp of mover.waypoints || []) {
				stops.push({ x: wp.x, y: wp.y });
			}
		}
		const steps = [];
		for (let t = currentTurn(); t < toTurn; t++) {
			if (untilArrival && (!stops.length || !(mover.warp > 0))) {
				break;
			}
			const speed = vgap.getShipSpeedAt ? vgap.getShipSpeedAt(mover, x, y) : vgap.getSpeed(mover.warp, mover.hullid);
			let nx = x;
			let ny = y;
			if (stops.length && mover.warp > 0) {
				const target = stops[0];
				const dist = distance(x, y, target.x, target.y);
				nx = target.x;
				ny = target.y;
				if (dist > speed) {
					nx = x + Math.round(((target.x - x) / dist) * speed);
					ny = y + Math.round(((target.y - y) / dist) * speed);
				} else {
					stops.shift();
				}
				const well = vgap.warpWell ? vgap.warpWell(nx, ny) : null;
				if (speed > 1 && (nx !== x || ny !== y) && well) {
					nx = well.x;
					ny = well.y;
					if (target.x === well.x && target.y === well.y && stops[0] === target) {
						stops.shift();
					}
				}
			}
			steps.push({ turn: t + 1, x: nx, y: ny, dist: distance(x, y, nx, ny), speed: speed });
			x = nx;
			y = ny;
		}
		return steps;
	}

	function distance(x1, y1, x2, y2) {
		return Math.sqrt((x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1));
	}

	/**
	 * Where the ship is forecast to be on a turn, from its course (see courseSteps). Returns { x, y,
	 * planet } (planet null in deep space), or null for a ship whose course isn't known.
	 */
	function shipLocationOnTurn(ship, turn) {
		const steps = courseSteps(ship, turn, false);
		if (!steps) {
			return null;
		}
		const at = steps.length ? steps[steps.length - 1] : ship;
		return { x: at.x, y: at.y, planet: vgap.planetAt(at.x, at.y) || null };
	}

	/** The player's ship towing the ship (it must be at the same place), or null. */
	function towingShip(ship) {
		return ship && vgap.isTowTarget ? vgap.isTowTarget(ship.id) || null : null;
	}

	/**
	 * True when the ship's course is known: it is the player's, one of the player's ships tows it, or
	 * it is another player's ship given a movement plan.
	 */
	function courseKnown(ship) {
		return !!ship && (ship.ownerid === playerId() || !!towingShip(ship) || !!store.movePlan(ship.id));
	}

	/** Warp wells reach this far around a planet, so a ship this close arrives at it. */
	const WARP_WELL_RADIUS = 3;
	/** The fastest any engine goes. */
	const MAX_WARP = 9;

	/**
	 * Why a planned ship transfer at a planet can't happen where it is planned, or null:
	 *  - the planet is further from the ship than it can fly by that turn at warp 9 straight to it;
	 *  - the ship's set course leaves it in deep space on that turn.
	 * Only the player's own ships, other players' ships they tow, and other players' ships given a
	 * movement plan are checked; other players' courses aren't known. A towed ship can only go as fast as its tower.
	 */
	function transferLocationProblem(order) {
		if (order.type !== OrderType.ShipTransfer) {
			return null;
		}
		const ship = findShip(order.shipId);
		const planet = findPlanet(order.planetId);
		if (!planet || !courseKnown(ship)) {
			return null;
		}
		const mover = towingShip(ship) || ship;
		const turns = Math.max(0, order.turn - currentTurn());
		const dist = Math.sqrt((planet.x - ship.x) * (planet.x - ship.x) + (planet.y - ship.y) * (planet.y - ship.y));
		const perTurn = vgap.getSpeed(MAX_WARP, mover.hullid);
		const reach = turns * perTurn;
		if (dist > 0 && dist > reach + WARP_WELL_RADIUS) {
			const needed = Math.ceil((dist - WARP_WELL_RADIUS) / perTurn);
			return (
				planet.name + " is " + Math.round(dist) + " ly from the ship, too far to reach by turn " + order.turn +
				" even at warp " + MAX_WARP + " straight there" + (turns > 0 ? " (" + Math.round(reach) + " ly in " + turns + " turn(s))" : "") +
				". The earliest it can be there is turn " + (currentTurn() + needed) + "."
			);
		}
		const where = shipLocationOnTurn(ship, order.turn);
		if (where && !where.planet) {
			return "On its set course the ship is in deep space at " + where.x + ", " + where.y + " on turn " + order.turn + ", not at " + planet.name + ".";
		}
		return null;
	}

	/** The planet the ship is over, or the one it is headed for, or null. */
	function defaultTransferPlanet(ship) {
		const here = vgap.planetAt(ship.x, ship.y);
		if (here) {
			return here.id;
		}
		const there = vgap.planetAt(ship.targetx, ship.targety);
		return there ? there.id : null;
	}

	// =============================================================================================
	// Movement plans for other players' ships
	// =============================================================================================

	/** Turns of a planned course that are followed and shown. */
	const MAX_PLANNED_TURNS = 30;

	/** A new movement plan for another player's ship: where it is, at the warp it is seen at. */
	function newMovePlan(ship) {
		return {
			shipId: ship.id,
			turn: currentTurn(),
			warp: Math.max(0, ship.warp || 0),
			waypoints: [],
		};
	}

	/**
	 * Another player's ship as its movement plan has it: its warp and course filled in, with no
	 * mission. The player's own ships, and ships with no plan, are returned as they are.
	 */
	function plannedShip(ship, plan) {
		if (!ship || ship.ownerid === playerId()) {
			return ship;
		}
		plan = plan || store.movePlan(ship.id);
		if (!plan) {
			return ship;
		}
		const wps = plan.waypoints || [];
		return Object.assign({}, ship, {
			warp: plan.warp,
			targetx: wps.length ? wps[0].x : ship.x,
			targety: wps.length ? wps[0].y : ship.y,
			waypoints: wps.slice(1),
			mission: 0,
			mission1target: 0,
		});
	}

	/**
	 * Fuel the ship burns along its planned course, a turn at a time as the client works it out
	 * (vgap.getFuelUsage): xv × mass / 10 × distance / speed / 10000, the mass going down with the fuel
	 * burnt. The most fuel the ship can carry is what its mass leaves once its hull, the weapons and
	 * ammo seen on it are taken off, no more than its fuel tank. Only the parts and mass seen in the
	 * turn are used. Each step gets fuel and fuelTotal. Returns { mass, equipMass, maxFuel, total,
	 * runsOut (the first step past maxFuel, or null) }, or { reason } when it can't be worked out.
	 */
	function plannedFuel(ship, steps) {
		const p = plannedShip(ship);
		const hull = findHull(ship.hullid);
		if (vgap.gameUsesFuel && !vgap.gameUsesFuel()) {
			return { reason: "This game doesn't use fuel." };
		}
		if (towingShip(ship)) {
			return { reason: "The ship is towed, so its tower burns the fuel." };
		}
		const engine = p.engineid > 0 ? vgap.getEngine(p.engineid) : null;
		if (!hull || !engine) {
			return { reason: "The ship's engines aren't seen, so the fuel it burns can't be checked." };
		}
		const mass = ship.mass > 0 ? ship.mass : null;
		if (mass == null) {
			return { reason: "The ship's mass isn't seen, so the fuel it burns can't be checked." };
		}
		const beam = p.beamid > 0 && p.beams > 0 ? vgap.getBeam(p.beamid) : null;
		const launcher = p.torpedoid > 0 && p.torps > 0 ? vgap.getTorpedo(p.torpedoid) : null;
		const equipMass =
			hull.mass + (beam ? beam.mass * p.beams : 0) + (launcher ? launcher.mass * p.torps : 0) + Math.max(0, Number(p.ammo) || 0);
		const maxFuel = Math.max(0, Math.min(hull.fueltank, mass - equipMass));
		const xv = vgap.getXV(engine, p.warp) || 0;
		const mods = vgap.getFuelEfficiencyMods ? vgap.getFuelEfficiencyMods(p) : null;
		let left = mass;
		let total = 0;
		let runsOut = null;
		for (const step of steps) {
			const fuel = (step.dist > 0 && step.speed > 0 ? vgap.turnFuel(step.dist, left, xv, step.speed, 0, mods) : 0);
			total += fuel;
			left -= fuel;
			step.fuel = fuel;
			step.fuelTotal = total;
			if (runsOut == null && total > maxFuel) {
				runsOut = step;
			}
		}
		return { mass: mass, equipMass: equipMass, maxFuel: maxFuel, total: total, runsOut: runsOut };
	}

	/** "Planet (#12)" or "deep space" for a point. */
	function placeName(x, y) {
		const planet = vgap.planetAt(x, y);
		return planet ? planet.name + " (#" + planet.id + ")" : "deep space";
	}

	/**
	 * The Movement view for another player's ship, allied or enemy: plan its predicted warp and course,
	 * with its course a turn at a time and the fuel it burns. Planned courses are drawn on the map.
	 */
	function movementPanel(ship) {
		if (!ship || ship.ownerid === playerId()) {
			return null;
		}
		const title = "Movement: " + ship.name + " (#" + ship.id + ")";
		if (!isLatestTurn()) {
			return { title: title, body: olderTurnNote() };
		}
		const hull = findHull(ship.hullid);
		const saved = store.movePlan(ship.id);
		const plan = saved || newMovePlan(ship);
		const picking = ui.pickingFor === ship.id;

		let html = "<div class='pf-note'>Plan where you predict this ship will move. Only you see the plan; it is drawn on the map as a dotted line and is cleared when the next turn loads." +
			(saved ? "" : " Nothing is planned yet: change the speed or add a waypoint to start.") + "</div>";

		const warps = [];
		for (let w = 0; w <= MAX_WARP; w++) {
			warps.push("<option value='" + w + "'" + (w === plan.warp ? " selected" : "") + ">Warp " + w + (hull ? " (" + vgap.getSpeed(w, hull.id) + " ly)" : "") + "</option>");
		}
		html += "<div class='pf-row'><label>Speed <select data-mv='warp'>" + warps.join("") + "</select></label></div>";

		// The course: waypoints, the first being the target.
		html += "<div class='pf-section'>Course</div>";
		const wps = plan.waypoints || [];
		if (wps.length) {
			html += "<table class='pf-table pf-mv-table'><tbody>";
			wps.forEach((wp, i) => {
				html += "<tr><td>" + (i + 1) + "</td><td class='pf-left'>" + wp.x + ", " + wp.y + " <span class='pf-note'>" + esc(placeName(wp.x, wp.y)) + "</span></td>" +
					"<td><span class='pf-icon' data-mvact='remove' data-i='" + i + "' title='Remove this waypoint'>✕</span></td></tr>";
			});
			html += "</tbody></table>";
		} else {
			html += "<p class='pf-note'>No waypoints: the ship stays at " + ship.x + ", " + ship.y + ".</p>";
		}
		html += "<div class='pf-row'>";
		if (!ui.isNewUI()) {
			html += "<button type='button' class='pf-button" + (picking ? " pf-primary" : "") + "' data-mvact='pick' title='Click the map to add waypoints, one per click'>" + (picking ? "Done picking" : "Pick on map") + "</button>";
		}
		// Takes the last waypoint off the course.
		html += "<button type='button' class='pf-button' data-mvact='removeLast'" + (wps.length ? "" : " disabled") + " title='Remove the last waypoint of the course'>✕ Remove last</button></div>";
		if (picking) {
			html += "<p class='pf-warn'>Click the map to add waypoints; a click near a planet goes to the planet. Press Done picking to stop. The circle on the map is how far the ship gets in one turn at warp " + plan.warp + ".</p>";
		}

		// The course a turn at a time, with the fuel it burns.
		const steps = saved ? courseSteps(ship, currentTurn() + MAX_PLANNED_TURNS, true) || [] : [];
		const fuel = saved ? plannedFuel(ship, steps) : null;
		if (steps.length) {
			html += "<table class='pf-table'><thead><tr><th>Turn</th><th class='pf-left'>At</th><th>ly</th><th>Fuel</th><th>Total</th></tr></thead><tbody>";
			for (const step of steps) {
				const out = fuel && fuel.runsOut && step.turn >= fuel.runsOut.turn;
				html += "<tr class='" + (out ? "pf-short" : "") + "'" + (out ? " title='The ship can&#39;t carry the fuel to get this far.'" : "") + "><td>" + step.turn + "</td>" +
					"<td class='pf-left'>" + step.x + ", " + step.y + " <span class='pf-note'>" + esc(placeName(step.x, step.y)) + "</span></td>" +
					"<td>" + Math.round(step.dist * 10) / 10 + "</td><td>" + (step.fuel != null ? step.fuel : "") + "</td><td>" + (step.fuelTotal != null ? step.fuelTotal : "") + "</td></tr>";
			}
			html += "</tbody></table>";
			if (steps.length >= MAX_PLANNED_TURNS) {
				html += "<p class='pf-note'>Only the first " + MAX_PLANNED_TURNS + " turns of the course are shown.</p>";
			}
		}
		if (fuel) {
			if (fuel.reason) {
				html += "<p class='pf-note'>" + esc(fuel.reason) + "</p>";
			} else if (fuel.runsOut) {
				html += "<p class='pf-error'>This course burns " + fuel.total + " fuel, but at " + fuel.mass + " kt the ship can carry at most " + fuel.maxFuel +
					" (its hull, weapons and ammo weigh " + fuel.equipMass + " kt" + (hull && fuel.maxFuel === hull.fueltank ? ", and its tank holds " + hull.fueltank : "") +
					"). It runs out on the way to turn " + fuel.runsOut.turn + ".</p>";
			} else if (steps.length) {
				html += "<p class='pf-note'>Burns " + fuel.total + " fuel; at " + fuel.mass + " kt the ship can carry up to " + fuel.maxFuel + ".</p>";
			}
		}

		const body = $("<div></div>").html(html);
		const foot = $("<div class='pf-panel-foot'></div>");
		$("<button type='button' class='pf-button'>Clear Plan</button>")
			.prop("disabled", !saved)
			.attr("title", "Remove this turn's movement plan for the ship.")
			.on("click", () => {
				ui.pickingFor = null;
				store.removeMovePlan(ship.id);
				movementChanged();
			})
			.appendTo(foot);

		// Any change saves the plan, then redraws the view and the map.
		const read = () => Object.assign({}, plan, { warp: num(body.find("[data-mv='warp']")) || 0 });
		const commit = (next) => {
			store.saveMovePlan(next);
			movementChanged();
		};
		body.on("change", "[data-mv]", () => commit(read()));
		body.on("click", "[data-mvact]", function () {
			const act = $(this).attr("data-mvact");
			const next = read();
			const waypoints = (next.waypoints || []).slice();
			if (act === "remove") {
				waypoints.splice(Number($(this).attr("data-i")), 1);
			} else if (act === "removeLast") {
				if (!waypoints.length) {
					return;
				}
				waypoints.pop();
			} else if (act === "pick") {
				ui.pickingFor = picking ? null : ship.id;
				$("body").css("cursor", ui.pickingFor != null ? "crosshair" : "");
				if (!saved) {
					commit(next);
				} else {
					movementChanged();
				}
				return;
			}
			next.waypoints = waypoints;
			commit(next);
		});
		return { title: title, body: body, foot: foot };
	}

	/** Re-renders the views and the map after a movement plan changes. */
	function movementChanged() {
		$("body").css("cursor", ui.pickingFor != null ? "crosshair" : "");
		ui.refresh();
		if (vgap.map && vgap.map.draw) {
			vgap.map.draw();
		}
	}

	/** A map click while picking waypoints: adds one where it was, or at the planet it was next to. */
	function addPickedWaypoint(e) {
		const ship = findShip(ui.pickingFor);
		const map = vgap.map;
		if (!ship || !map) {
			ui.pickingFor = null;
			return;
		}
		let mx = map.x;
		let my = map.y;
		if (e && e.clientX != null && !isNaN(e.clientX)) {
			mx = map.mapX(e.clientX);
			my = map.mapY(e.clientY);
		}
		// A click within a few pixels of a planet goes to the planet.
		const reach = Math.max(WARP_WELL_RADIUS, 8 / (map.zoom || 1));
		let best = null;
		for (const planet of vgap.planets) {
			const d = distance(mx, my, planet.x, planet.y);
			if (d <= reach && (!best || d < best.d)) {
				best = { planet: planet, d: d };
			}
		}
		const plan = store.movePlan(ship.id) || newMovePlan(ship);
		plan.waypoints = (plan.waypoints || []).concat([best ? { x: best.planet.x, y: best.planet.y } : { x: Math.round(mx), y: Math.round(my) }]);
		store.saveMovePlan(plan);
		movementChanged();
	}

	/** Takes map clicks while waypoints are being picked, so the client doesn't act on them. */
	function watchMapClicks() {
		if (typeof vgapMap === "undefined" || !vgapMap.prototype.click || vgapMap.prototype.pfWatched) {
			return;
		}
		vgapMap.prototype.pfWatched = true;
		const click = vgapMap.prototype.click;
		vgapMap.prototype.click = function (e) {
			if (ui.pickingFor != null && !ui.isNewUI()) {
				addPickedWaypoint(e);
				return;
			}
			return click.apply(this, arguments);
		};
	}

	/** The colour the client draws the player's ships' courses in: the relation's colour, or the enemy or ally course colour. */
	function shipPathColor(ownerId) {
		const sets = vgap.accountsettings || {};
		let color = sets.enemyshipto || "#ff6060";
		if (vgap.allied && vgap.allied(ownerId) && sets.allyshipto) {
			color = sets.allyshipto;
		}
		const relation = vgap.getRelation ? vgap.getRelation(ownerId) : null;
		if (relation && relation.color) {
			color = "#" + relation.color;
		}
		return color;
	}

	/**
	 * Draws each planned course on the map so it stands out from the client's own lines: a faint
	 * dark band along the course with bold dots in its owner's colour every few pixels (each dot
	 * outlined in black, so they show over any background), a ring with the turn number where the
	 * ship ends each turn, and an arrowhead at the end.
	 */
	function drawMovementPlans() {
		const map = vgap.map;
		if (!store.data || !isLatestTurn() || !map || !map.ctx || !map.screenX) {
			return;
		}
		const ctx = map.ctx;
		for (const plan of store.movePlans()) {
			const ship = findShip(plan.shipId);
			if (!ship || ship.ownerid === playerId()) {
				continue;
			}
			const steps = (courseSteps(ship, currentTurn() + MAX_PLANNED_TURNS, true) || []).filter((s) => s.dist > 0);
			if (!steps.length) {
				continue;
			}
			const color = shipPathColor(ship.ownerid);
			const pts = [{ x: ship.x, y: ship.y }].concat(steps).map((p) => ({ x: map.screenX(p.x), y: map.screenY(p.y) }));
			// Zoomed far in, the client spreads out ships at the same place by a random offset that grows
			// with the zoom, and starts their course lines from there: start from the same place.
			if (map.zoom > 40 && ship.rndX) {
				const rnd = map.zoom / 1.5;
				pts[0].x += ship.rndX * rnd - rnd / 2;
				pts[0].y += ship.rndY * rnd - rnd / 2;
			}
			ctx.save();
			ctx.setLineDash([]);
			// A dark band under the course, so it reads over minefields, nebulas and other lines.
			ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
			ctx.lineWidth = 7;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			// The band stops under the arrowhead, so its round end doesn't stick out past the arrow's tip.
			const endA = pts[pts.length - 2];
			const endB = pts[pts.length - 1];
			const endLen = Math.hypot(endB.x - endA.x, endB.y - endA.y);
			const trim = endLen > 0 ? Math.min(8, endLen) / endLen : 0;
			ctx.beginPath();
			ctx.moveTo(pts[0].x, pts[0].y);
			for (const p of pts.slice(1, -1)) {
				ctx.lineTo(p.x, p.y);
			}
			ctx.lineTo(endB.x - (endB.x - endA.x) * trim, endB.y - (endB.y - endA.y) * trim);
			ctx.stroke();
			// Bold dots every 9 pixels along the course.
			ctx.fillStyle = color;
			ctx.strokeStyle = "#000";
			ctx.lineWidth = 1;
			const spacing = 9;
			let carry = 0;
			for (let i = 1; i < pts.length; i++) {
				const a = pts[i - 1];
				const b = pts[i];
				const len = Math.hypot(b.x - a.x, b.y - a.y);
				// none in the last few pixels, under the arrowhead
				const until = i === pts.length - 1 ? len - 6 : len;
				for (let d = carry; d < until; d += spacing) {
					ctx.beginPath();
					ctx.arc(a.x + ((b.x - a.x) * d) / len, a.y + ((b.y - a.y) * d) / len, 2.4, 0, Math.PI * 2);
					ctx.fill();
					ctx.stroke();
				}
				carry = Math.max(0, spacing - ((len - carry) % spacing)) % spacing;
			}
			// Where the ship ends each turn: a ring with the turn number.
			ctx.font = "bold 11px Arial, Helvetica, sans-serif";
			ctx.textBaseline = "middle";
			steps.forEach((step, i) => {
				const p = pts[i + 1];
				// The last one is marked by the arrowhead's tip instead.
				if (i < steps.length - 1) {
					ctx.beginPath();
					ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
					ctx.fillStyle = "#000";
					ctx.fill();
					ctx.lineWidth = 2.5;
					ctx.strokeStyle = color;
					ctx.stroke();
				}
				ctx.lineWidth = 3;
				ctx.strokeStyle = "#000";
				ctx.strokeText("T" + step.turn, p.x + 8, p.y - 8);
				ctx.fillStyle = "#fff";
				ctx.fillText("T" + step.turn, p.x + 8, p.y - 8);
			});
			// An arrowhead pointing the way the ship goes, its tip exactly on the end of the course.
			const last = pts[pts.length - 1];
			const prev = pts[pts.length - 2];
			const angle = Math.atan2(last.y - prev.y, last.x - prev.x);
			const back = 12;
			const half = 6;
			const bx = last.x - Math.cos(angle) * back;
			const by = last.y - Math.sin(angle) * back;
			ctx.beginPath();
			ctx.moveTo(last.x, last.y);
			ctx.lineTo(bx - Math.sin(angle) * half, by + Math.cos(angle) * half);
			ctx.lineTo(bx + Math.sin(angle) * half, by - Math.cos(angle) * half);
			ctx.closePath();
			ctx.lineJoin = "miter";
			ctx.fillStyle = color;
			ctx.fill();
			ctx.lineWidth = 1.5;
			ctx.strokeStyle = "#000";
			ctx.stroke();
			// The distance travelled and where the course ends, as the client labels a ship's own course:
			// white text 20px below the end, or above it when the course heads up the map.
			const end = steps[steps.length - 1];
			const travelled = steps.reduce((sum, s) => sum + s.dist, 0);
			const endPlanet = vgap.planetAt(end.x, end.y);
			let label = travelled.toFixed(1) + " to ";
			label += (endPlanet ? endPlanet.name + " " : "") + "(" + end.x + "," + end.y + ")";
			const fontSize = map.getFontsize ? map.getFontsize() : 11;
			ctx.font = fontSize + "px Arial";
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			const labelY = last.y < pts[0].y ? last.y - 20 : last.y + 20;
			ctx.lineWidth = 3;
			ctx.strokeStyle = "#000";
			ctx.strokeText(label, last.x, labelY);
			ctx.fillStyle = "#ffffff";
			ctx.fillText(label, last.x, labelY);
			ctx.restore();
		}
		drawWarpRadius(map, ctx);
	}

	/**
	 * While waypoints are picked on the map, a dashed circle around the end of the
	 * ship's course (where the next waypoint starts from, or the ship itself) shows how far it gets in
	 * one turn at the planned warp, for its hull (gravitonic hulls go twice as far).
	 */
	function drawWarpRadius(map, ctx) {
		const ship = findShip(ui.pickingFor);
		if (!ship || ship.ownerid === playerId()) {
			return;
		}
		const plan = store.movePlan(ship.id) || newMovePlan(ship);
		const wps = plan.waypoints || [];
		const from = wps.length ? wps[wps.length - 1] : ship;
		const radius = vgap.getSpeed(plan.warp, ship.hullid);
		const color = shipPathColor(ship.ownerid);
		const sx = map.screenX(from.x);
		const sy = map.screenY(from.y);
		ctx.save();
		ctx.strokeStyle = color;
		ctx.fillStyle = color;
		ctx.globalAlpha = 0.9;
		ctx.lineWidth = 1.5;
		ctx.setLineDash([4, 4]);
		ctx.beginPath();
		ctx.arc(sx, sy, Math.max(1, radius * map.zoom), 0, Math.PI * 2);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.globalAlpha = 0.08;
		ctx.fill();
		ctx.globalAlpha = 1;
		ctx.font = "11px Arial, Helvetica, sans-serif";
		ctx.fillText("Warp " + plan.warp + ": " + radius + " ly", sx + 4, sy - radius * map.zoom - 4);
		ctx.restore();
	}

	// =============================================================================================
	// Dialog: ship transfer (from a planet or another ship)
	// =============================================================================================

	/**
	 * Plans a ship transfer with a planet, or with another ship: cargo the ship takes (positive) or
	 * gives (negative), shown against what the planet is forecast to have, or the other ship is
	 * projected to carry, and what the ship is projected to carry after its earlier transfers. A ship
	 * holds at most 10000 MC, so a transfer that would leave either ship with more can't be saved.
	 * Can also drop everything taken at a planet later, and load a "base in a box": what the
	 * drop-off planet will be short of to build its starbase.
	 * opts: { order } to edit, { shipId, planetId } to start a pickup from a planet, or
	 * { shipId, fromShipId, withShip: true } to start a ship to ship transfer.
	 */
	function openShipTransferDialog(opts) {
		const order = opts.order || null;
		const editingId = order ? order.id : null;
		const turnNow = currentTurn();
		// With another ship instead of a planet.
		const withShip = order ? order.type === OrderType.ShipToShip : !!opts.withShip;
		const source = withShip ? "the other ship" : "the planet";

		let html = "<div class='pf-row'>";
		html += "<label>Turn <input type='number' data-f='turn' min='" + turnNow + "'></label>";
		html += "<label>Ship ID <input type='number' data-f='shipId'></label>";
		html += withShip ? "<label>From ship ID <input type='number' data-f='fromShipId'></label>" : "<label>Planet ID <input type='number' data-f='planetId'></label>";
		html += "</div><div data-d='names'></div>";
		html += "<p class='pf-note'>" +
			(withShip
				? "Positive amounts are moved from the other ship onto this one; negative amounts are moved onto the other ship."
				: "Positive amounts are picked up from the planet; negative amounts are dropped off.") +
			" A ship holds at most " + MAX_SHIP_MEGACREDITS + " MC. Fuel (Neu) goes in the fuel tank and takes no cargo space.</p>";
		html += "<div class='pf-grid'>";
		for (const c of CARGO) {
			html += "<div class='pf-res'><span>" + c.label + "</span><input type='number' data-f='load-" + c.key + "'><span data-d='avail-" + c.key + "'></span><span data-d='ship-" + c.key + "'></span></div>";
		}
		html += "</div><div data-d='cargo'></div>";
		html += "<div class='pf-row'><label><input type='checkbox' data-f='atTurnEnd'> " + (withShip ? "Transfer occurs on turn end" : "Pickup occurs on turn end") + "</label></div>";
		html += "<div class='pf-row'><label><input type='checkbox' data-f='baseInBox'> Load base in a box</label></div>";
		html += "<div class='pf-row'><label><input type='checkbox' data-f='createDropOff'> Drop all resources and credits at another planet later (fuel stays on the ship)</label></div>";
		html += "<div data-d='dropOff' class='pf-box' style='display:none'><div class='pf-row'>";
		html += "<label>Drop-off turn <input type='number' data-f='dropOffTurn'></label>";
		html += "<label>Target planet ID <input type='number' data-f='dropOffPlanetId'></label>";
		html += "<label><input type='checkbox' data-f='dropOffAtTurnEnd'> Drop-off occurs on turn end</label>";
		html += "</div><div data-d='dropOffInfo'></div></div>";
		html += "<p class='pf-error' data-d='message'></p>";

		let baseNeeds = null;
		let baseNeedsKey = null;

		const weight = (c) => c.duranium + c.tritanium + c.molybdenum + c.supplies + c.clans;
		const sumCargo = (a, b, sign) => {
			const result = {};
			for (const c of CARGO) {
				result[c.key] = a[c.key] + sign * b[c.key];
			}
			return result;
		};

		const read = (f) => {
			const load = {};
			for (const c of CARGO) {
				load[c.key] = f.num("load-" + c.key) || 0;
			}
			const ship = findShip(f.num("shipId"));
			const planet = withShip ? null : findPlanet(f.num("planetId"));
			const other = withShip ? findShip(f.num("fromShipId")) : null;
			const turn = f.num("turn");
			const atTurnEnd = f.bool("atTurnEnd");
			const mine = projectedShipCargo(ship, turn, atTurnEnd, editingId);
			const theirs = withShip && other ? projectedShipCargo(other, turn, atTurnEnd, editingId) : null;
			// What the source has to give: the planet's forecast, or the other ship's projected cargo.
			let available;
			if (withShip) {
				available = theirs ? Object.assign({}, theirs.before) : { neutronium: 0, duranium: 0, tritanium: 0, molybdenum: 0, supplies: 0, megacredits: 0, clans: 0 };
			} else {
				const row = planet && turn != null ? forecastRowAt(planet, Math.max(turn, turnNow), editingId) : null;
				available = row ? availableResources(row) : { duranium: 0, tritanium: 0, molybdenum: 0, supplies: 0, megacredits: 0 };
				available.neutronium = row ? row.neutronium.total : 0;
				available.clans = planet && planet.ownerid > 0 ? planet.clans : 0;
			}
			return {
				load: load,
				ship: ship,
				hull: ship ? findHull(ship.hullid) : null,
				planet: planet,
				other: other,
				otherHull: other ? findHull(other.hullid) : null,
				turn: turn,
				atTurnEnd: atTurnEnd,
				available: available,
				projected: mine.projected,
				now: mine.now,
				before: mine.before,
				after: sumCargo(mine.before, load, 1),
				otherBefore: theirs ? theirs.before : null,
				otherAfter: theirs ? sumCargo(theirs.before, load, -1) : null,
				createDropOff: f.bool("createDropOff"),
				baseInBox: f.bool("baseInBox"),
				dropOffTurn: f.num("dropOffTurn"),
				dropOffPlanet: findPlanet(f.num("dropOffPlanetId")),
				dropOffPlanetId: f.num("dropOffPlanetId"),
				dropOffAtTurnEnd: f.bool("dropOffAtTurnEnd"),
			};
		};

		const update = () => {
			const f = fields(modal.body);
			if (f.bool("baseInBox")) {
				f.set("createDropOff", true);
			}
			f.el("createDropOff").prop("disabled", f.bool("baseInBox"));
			let s = read(f);

			// Base in a box: load what the drop-off planet needs on the turn its starbase is built,
			// recalculated whenever the drop-off planet, turn or timing changes.
			const starbaseTurn = s.dropOffTurn == null ? null : s.dropOffAtTurnEnd ? s.dropOffTurn + 1 : s.dropOffTurn;
			const key = s.baseInBox && s.dropOffPlanet && starbaseTurn != null ? s.dropOffPlanet.id + "|" + starbaseTurn : null;
			if (key !== baseNeedsKey) {
				baseNeedsKey = key;
				baseNeeds = key ? starbaseNeedsAt(s.dropOffPlanet.id, starbaseTurn) : null;
				if (baseNeeds) {
					f.set("load-duranium", baseNeeds.needed.duranium);
					f.set("load-tritanium", baseNeeds.needed.tritanium);
					f.set("load-molybdenum", baseNeeds.needed.molybdenum);
					f.set("load-supplies", 0);
					f.set("load-megacredits", baseNeeds.needed.megacredits);
					s = read(f);
				}
			}

			const names = [];
			if (s.ship) {
				names.push("<strong>" + esc(s.ship.name) + "</strong> <span class='pf-note'>(" + esc(s.hull ? s.hull.name : "") + ")</span>");
			} else {
				names.push(f.num("shipId") != null ? "<span class='pf-error'>Ship " + f.num("shipId") + " is not in this turn.</span>" : "<span class='pf-note'>Enter a ship ID.</span>");
			}
			if (withShip) {
				if (s.other) {
					names.push("with <strong>" + esc(s.other.name) + "</strong> <span class='pf-note'>(S" + s.other.id + ", " + esc(s.otherHull ? s.otherHull.name : "") + ")</span>");
				} else {
					names.push(f.num("fromShipId") != null ? "<span class='pf-error'>Ship " + f.num("fromShipId") + " is not in this turn.</span>" : "<span class='pf-note'>Enter the ID of the ship to transfer with.</span>");
				}
			} else if (s.planet) {
				names.push("at <strong>" + esc(s.planet.name) + "</strong>");
			} else {
				names.push(f.num("planetId") != null ? "<span class='pf-error'>Planet " + f.num("planetId") + " is not in this turn.</span>" : "<span class='pf-note'>Enter a planet ID.</span>");
			}
			// Where the ship's course puts it on the turn, and a warning when that isn't the planet entered.
			const where = !withShip && s.ship && s.turn != null ? shipLocationOnTurn(s.ship, Math.max(s.turn, turnNow)) : null;
			if (where) {
				const place = where.planet ? esc(where.planet.name) + " (#" + where.planet.id + ")" : "deep space at " + where.x + ", " + where.y;
				const elsewhere = s.planet && (s.planet.x !== where.x || s.planet.y !== where.y);
				names.push("<br><span class='" + (elsewhere ? "pf-warn" : "pf-note") + "'>On its set course the ship is at " + place + " on turn " + s.turn + "." +
					(elsewhere ? " That isn't " + esc(s.planet.name) + "." : "") + "</span>");
			}
			const tooFar = !withShip && s.ship && s.planet && s.turn != null
				? transferLocationProblem({ type: OrderType.ShipTransfer, shipId: s.ship.id, planetId: s.planet.id, turn: Math.max(s.turn, turnNow) })
				: null;
			if (tooFar && !/deep space/.test(tooFar)) {
				names.push("<br><span class='pf-error'>" + esc(tooFar) + "</span>");
			}
			modal.body.find("[data-d='names']").html(names.join(" "));

			const cargoNow = s.ship ? weight(s.after) + shipAmmo(s.ship) : 0;
			const maxCargo = s.hull ? s.hull.cargo : 0;
			for (const c of CARGO) {
				const onSource = s.available[c.key];
				const exceeds =
					s.load[c.key] > onSource ||
					(c.key === "megacredits" && s.after.megacredits > MAX_SHIP_MEGACREDITS) ||
					(c.key === "neutronium" && !!s.hull && s.after.neutronium > s.hull.fueltank);
				modal.body.find("[data-d='avail-" + c.key + "']").html(
					"<span class='" + (exceeds ? "pf-warn" : "") + "'>" + s.load[c.key] + " / </span><button type='button' class='pf-link' data-load='" + c.key + "'" +
						(onSource <= 0 ? " disabled" : "") + " title='Load from " + source + " (all of it, or as much as fits)'>" + onSource + "</button>"
				);
				modal.body.find("[data-d='ship-" + c.key + "']").html(
					s.ship
						? "<button type='button' class='pf-link" + (s.after[c.key] < 0 ? " pf-warn" : "") + "' data-unload='" + c.key + "'" + (s.before[c.key] <= 0 ? " disabled" : "") +
								" title='Unload all " + s.before[c.key] + " onto " + source + "'>Ship: " + s.before[c.key] + "</button>"
						: ""
				);
			}

			let cargoHtml = "<p class='" + (s.ship && s.hull && cargoNow > maxCargo ? "pf-warn" : "") + "'>Cargo: " + cargoNow + " / " + maxCargo + "</p>";
			if (s.ship && s.hull) {
				cargoHtml += "<p class='" + (s.after.neutronium > s.hull.fueltank ? "pf-warn" : "") + "'>Fuel: " + s.after.neutronium + " / " + s.hull.fueltank + "</p>";
			}
			if (s.ship) {
				const turnLabel = (turn, end) => "turn " + turn + (end ? " end" : "");
				const mcCell = (mc) => "<td class='" + (mc < 0 || mc > MAX_SHIP_MEGACREDITS ? "pf-negcell" : "") + "'>" + mc + "</td>";
				// Fuel over the tank is red too; `hull` is the ship the amounts are for.
				const cells = (cargo, hull) =>
					CARGO.map((c) => {
						if (c.key === "megacredits") {
							return mcCell(cargo[c.key]);
						}
						const bad = cargo[c.key] < 0 || (c.key === "neutronium" && !!hull && cargo[c.key] > hull.fueltank);
						return "<td class='" + (bad ? "pf-negcell" : "") + "'>" + cargo[c.key] + "</td>";
					}).join("");
				cargoHtml += "<p class='pf-note'>Ship amounts are projected for " + turnLabel(s.turn, s.atTurnEnd) + ", after its earlier transfers. Click one to unload it all.</p>";
				cargoHtml += "<table class='pf-table'><thead><tr><th class='pf-left'>Ship cargo</th>" + CARGO.map((c) => "<th>" + c.label + "</th>").join("") + "<th>kt</th></tr></thead><tbody>";
				cargoHtml += "<tr><td class='pf-left'>On ship, turn " + turnNow + "</td>" + CARGO.map((c) => "<td>" + s.now[c.key] + "</td>").join("") + "<td>" + (weight(s.now) + shipAmmo(s.ship)) + "</td></tr>";
				for (const e of s.projected) {
					const change = e.gain;
					const where = cargoEventPlace(e, s.ship.id);
					cargoHtml += "<tr title='" + esc(e.note || "") + "'><td class='pf-left'>Turn " + e.turn + (e.atTurnEnd ? " end" : "") + ", " + esc(where) + "</td>" +
						CARGO.map((c) => "<td>" + signedOrBlank(change[c.key]) + "</td>").join("") + "<td>" + signedOrBlank(weight(change)) + "</td></tr>";
				}
				cargoHtml += "<tr class='pf-highlight'><td class='pf-left'>On ship, " + turnLabel(s.turn, s.atTurnEnd) + "</td>" + cells(s.before, s.hull) +
					"<td class='" + (s.hull && weight(s.before) + shipAmmo(s.ship) > s.hull.cargo ? "pf-negcell" : "") + "'>" + (weight(s.before) + shipAmmo(s.ship)) + "</td></tr>";
				cargoHtml += "<tr><td class='pf-left'>This transfer</td>" + CARGO.map((c) => "<td>" + signedOrBlank(s.load[c.key]) + "</td>").join("") + "<td>" + signedOrBlank(weight(s.load)) + "</td></tr>";
				cargoHtml += "<tr class='pf-highlight'><td class='pf-left'>After this transfer</td>" + cells(s.after, s.hull) +
					"<td class='" + (s.hull && cargoNow > s.hull.cargo ? "pf-negcell" : "") + "'>" + cargoNow + (s.hull ? " / " + s.hull.cargo : "") + "</td></tr>";
				if (s.other) {
					const otherCargo = (cargo) => weight(cargo) + shipAmmo(s.other);
					const overCell = (cargo) => "<td class='" + (s.otherHull && otherCargo(cargo) > s.otherHull.cargo ? "pf-negcell" : "") + "'>" + otherCargo(cargo) + (s.otherHull ? " / " + s.otherHull.cargo : "") + "</td>";
					cargoHtml += "<tr><td class='pf-left'>Other ship, " + turnLabel(s.turn, s.atTurnEnd) + "</td>" + cells(s.otherBefore, s.otherHull) + overCell(s.otherBefore) + "</tr>";
					cargoHtml += "<tr class='pf-highlight'><td class='pf-left'>Other ship after</td>" + cells(s.otherAfter, s.otherHull) + overCell(s.otherAfter) + "</tr>";
				}
				cargoHtml += "</tbody></table>";
			}
			modal.body.find("[data-d='cargo']").html(cargoHtml);

			modal.body.find("[data-d='dropOff']").toggle(s.createDropOff);
			let dropHtml = "";
			if (s.createDropOff) {
				if (s.dropOffPlanet) {
					dropHtml += "<p><strong>" + esc(s.dropOffPlanet.name) + "</strong></p>";
				} else if (s.dropOffPlanetId != null) {
					dropHtml += "<p class='pf-error'>Planet " + s.dropOffPlanetId + " is not in this turn.</p>";
				}
				if (s.dropOffTurn != null && s.turn != null && s.dropOffTurn <= s.turn) {
					dropHtml += "<p class='pf-error'>The drop-off turn must be after turn " + s.turn + ".</p>";
				}
				if (s.baseInBox) {
					if (baseNeeds) {
						const n = baseNeeds;
						dropHtml += "<div>Loading what <strong>" + esc(s.dropOffPlanet.name) + "</strong> needs on turn " + starbaseTurn + " for a " + esc(n.starbase.name) + ":</div>";
						dropHtml += "<table class='pf-table'><thead><tr><th></th><th>Dur</th><th>Trit</th><th>Moly</th><th>MC</th></tr></thead><tbody>";
						dropHtml += "<tr><td class='pf-left'>Cost</td><td>" + n.starbase.duranium + "</td><td>" + n.starbase.tritanium + "</td><td>" + n.starbase.molybdenum + "</td><td>" + n.starbase.megacredits + "</td></tr>";
						dropHtml += "<tr><td class='pf-left'>Forecast there</td><td>" + n.available.duranium + "</td><td>" + n.available.tritanium + "</td><td>" + n.available.molybdenum + "</td><td>" + n.available.megacredits + "</td></tr>";
						dropHtml += "<tr><td class='pf-left'><strong>Load</strong></td><td><strong>" + n.needed.duranium + "</strong></td><td><strong>" + n.needed.tritanium + "</strong></td><td><strong>" + n.needed.molybdenum + "</strong></td><td><strong>" + n.needed.megacredits + "</strong></td></tr>";
						dropHtml += "</tbody></table><p class='pf-note'>Saving also " + (n.planned ? "moves the planned" : "adds a") + " " + esc(n.starbase.name) + " construction on " + esc(s.dropOffPlanet.name) + " to the end of turn " + starbaseTurn + ".</p>";
					} else {
						dropHtml += "<p class='pf-note'>Enter the drop-off turn and target planet to work out the load.</p>";
					}
				}
			}
			modal.body.find("[data-d='dropOffInfo']").html(dropHtml);

			let message = null;
			if (!s.ship) {
				message = "Enter the ID of a ship in this turn.";
			} else if (withShip && !s.other) {
				message = "Enter the ID of the ship to transfer with.";
			} else if (withShip && s.other.id === s.ship.id) {
				message = "Choose a different ship to transfer with.";
			} else if (!withShip && !s.planet) {
				message = "Enter the ID of a planet in this turn.";
			} else if (s.turn == null || s.turn < turnNow) {
				message = "The turn must be " + turnNow + " or later.";
			} else if (s.baseInBox && !baseNeeds) {
				message = "Enter the drop-off turn and target planet to work out the base in a box.";
			} else if (s.createDropOff && !(s.dropOffTurn != null && s.dropOffTurn > s.turn && s.dropOffPlanet)) {
				message = "Enter a drop-off turn after the pickup and a target planet.";
			} else if (!CARGO.some((c) => s.load[c.key] !== 0)) {
				message = withShip ? "Enter an amount to move between the ships." : "Enter an amount to pick up or drop off.";
			} else if (s.after.megacredits > MAX_SHIP_MEGACREDITS) {
				message = "A ship holds at most " + MAX_SHIP_MEGACREDITS + " MC; this transfer leaves " + s.ship.name + " with " + s.after.megacredits + " MC.";
			} else if (s.otherAfter && s.otherAfter.megacredits > MAX_SHIP_MEGACREDITS) {
				message = "A ship holds at most " + MAX_SHIP_MEGACREDITS + " MC; this transfer leaves " + s.other.name + " with " + s.otherAfter.megacredits + " MC.";
			} else if (s.hull && s.load.neutronium !== 0 && s.after.neutronium > s.hull.fueltank) {
				message = s.ship.name + "'s fuel tank holds " + s.hull.fueltank + "; this transfer leaves it with " + s.after.neutronium + " fuel.";
			} else if (s.otherAfter && s.otherHull && s.load.neutronium !== 0 && s.otherAfter.neutronium > s.otherHull.fueltank) {
				message = s.other.name + "'s fuel tank holds " + s.otherHull.fueltank + "; this transfer leaves it with " + s.otherAfter.neutronium + " fuel.";
			}
			modal.body.find("[data-d='message']").text(message || "");
			state = s;
			return message;
		};

		let state = null;
		const save = () => {
			const s = state;
			let transfer;
			if (withShip) {
				transfer = { id: editingId, type: OrderType.ShipToShip, planetId: null, turn: s.turn, shipId: s.ship.id, fromShipId: s.other.id, atTurnEnd: s.atTurnEnd, cargo: Object.assign({}, s.load) };
			} else {
				const cargo = {};
				for (const c of CARGO) {
					cargo[c.key] = -s.load[c.key];
				}
				transfer = { id: editingId, type: OrderType.ShipTransfer, planetId: s.planet.id, turn: s.turn, shipId: s.ship.id, atTurnEnd: s.atTurnEnd, cargo: cargo };
			}
			const orders = [transfer];
			if (s.createDropOff) {
				// Drop everything taken here onto the target planet.
				const dropped = {};
				for (const c of CARGO) {
					dropped[c.key] = Math.max(0, s.load[c.key]);
				}
				// Fuel stays in the tank; the ship needs it to get there and on.
				dropped.neutronium = 0;
				orders.push({ id: null, type: OrderType.ShipTransfer, planetId: s.dropOffPlanet.id, turn: s.dropOffTurn, shipId: s.ship.id, atTurnEnd: s.dropOffAtTurnEnd, cargo: dropped });
			}
			if (s.baseInBox && baseNeeds) {
				// Construct the starbase at the end of the turn it can be built, moving a planned one.
				orders.push({
					id: baseNeeds.planned ? baseNeeds.planned.id : null,
					type: OrderType.BuildBase,
					planetId: s.dropOffPlanet.id,
					turn: s.dropOffAtTurnEnd ? s.dropOffTurn + 1 : s.dropOffTurn,
					starbaseType: baseNeeds.starbase.id,
				});
			}
			store.saveOrders(orders);
		};

		const title = withShip ? "Ship to Ship Transfer" : "Transfer from Planet to Ship";
		const modal = formDialog((order ? "Edit " : "") + title, 700, html, () => update(), save);
		const f = fields(modal.body);
		if (withShip) {
			f.set("turn", order ? order.turn : defaultOrderTurn(findShip(opts.shipId), findShip(opts.fromShipId)));
			f.set("fromShipId", order ? order.fromShipId : opts.fromShipId);
		} else {
			f.set("turn", order ? order.turn : defaultOrderTurn(findShip(opts.shipId), findPlanet(opts.planetId)));
			f.set("planetId", order ? order.planetId : opts.planetId);
		}
		f.set("shipId", order ? order.shipId : opts.shipId);
		f.set("atTurnEnd", order ? order.atTurnEnd : false);
		for (const c of CARGO) {
			// A planet transfer is stored from the planet's point of view, so a pickup is negative; a ship
			// to ship transfer is stored as the ship's gain.
			const stored = order ? (order.cargo && order.cargo[c.key]) || 0 : 0;
			f.set("load-" + c.key, withShip ? stored : -stored);
		}

		// Load everything the source has of one kind, or as much as fits in the hold and, for credits,
		// as much as keeps the ship at 10000 MC.
		modal.body.on("click", "[data-load]", function () {
			const key = $(this).attr("data-load");
			const s = state;
			let amount = Math.max(0, s.available[key]);
			if (key === "megacredits") {
				amount = Math.min(amount, MAX_SHIP_MEGACREDITS - (s.after.megacredits - s.load.megacredits));
			} else if (key === "neutronium") {
				if (s.hull) {
					amount = Math.min(amount, s.hull.fueltank - (s.after.neutronium - s.load.neutronium));
				}
			} else if (s.ship && s.hull) {
				const cargoAfter = weight(s.after) + shipAmmo(s.ship);
				amount = Math.min(amount, s.hull.cargo - (cargoAfter - s.load[key]));
			}
			f.set("load-" + key, Math.max(0, amount));
			modal.refresh();
		});
		// Unload everything the ship is projected to carry of one kind; onto another ship, only as much
		// as it has room for.
		modal.body.on("click", "[data-unload]", function () {
			const key = $(this).attr("data-unload");
			const s = state;
			let amount = Math.max(0, s.before[key]);
			if (s.other && s.otherBefore) {
				if (key === "megacredits") {
					amount = Math.min(amount, MAX_SHIP_MEGACREDITS - s.otherBefore.megacredits);
				} else if (key === "neutronium") {
					if (s.otherHull) {
						amount = Math.min(amount, s.otherHull.fueltank - s.otherBefore.neutronium);
					}
				} else if (s.otherHull) {
					amount = Math.min(amount, s.otherHull.cargo - (weight(s.otherBefore) + shipAmmo(s.other)));
				}
			}
			f.set("load-" + key, -Math.max(0, amount));
			modal.refresh();
		});
		// Changing a turn fills in the planet the ship's set course puts it at on that turn (left as it
		// is when the ship will be in deep space). These run before the dialog's own refresh.
		const followCourse = (turnField, planetField) => {
			f.el(turnField).on("input change", () => {
				const turn = f.num(turnField);
				const where = turn != null ? shipLocationOnTurn(findShip(f.num("shipId")), Math.max(turn, turnNow)) : null;
				if (where && where.planet) {
					f.set(planetField, where.planet.id);
				}
			});
		};
		if (!withShip) {
			followCourse("turn", "planetId");
		}
		followCourse("dropOffTurn", "dropOffPlanetId");
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: alchemy
	// =============================================================================================

	/**
	 * Plans alchemy on an alchemy ship (Merlin, Neutronic Refinery or Aries) over a range of turns:
	 * each turn the ship converts everything it can, from the cargo it is projected to carry then.
	 * The current turn's alchemy on the player's own ship comes from its friendly code, so planning
	 * starts next turn; another player's ship can be planned from the current turn.
	 * opts: { order } to edit, or { shipId } to plan a new one.
	 */
	function openAlchemyDialog(opts) {
		const order = opts.order || null;
		const ship = findShip(order ? order.shipId : opts.shipId);
		const hull = ship ? findHull(ship.hullid) : null;
		if (!ship || !hull || !isAlchemyHull(hull.id)) {
			alert(ship ? ship.name + " is not an alchemy ship." : "Ship S" + (order ? order.shipId : opts.shipId) + " is not in this turn.");
			return;
		}
		const turnNow = currentTurn();
		const own = ship.ownerid === playerId();
		const firstTurn = own ? turnNow + 1 : turnNow;
		const merlin = hull.id === AlchemyHull.Merlin;
		const modes = merlinModes();

		let html = "<div class='pf-row'><strong>" + esc(ship.name) + "</strong> <span class='pf-note'>(S" + ship.id + ", " + esc(hull.name) + ")</span></div>";
		html += "<div class='pf-row'><label>From turn <input type='number' data-f='fromTurn' min='" + firstTurn + "'></label>";
		html += "<label>To turn <input type='number' data-f='toTurn' min='" + firstTurn + "'></label></div>";
		if (merlin) {
			html += "<div class='pf-row'><label>Make <select data-f='mode'>" +
				modes.map((m) => "<option value='" + m.id + "'>" + esc(m.name) + " — " + esc(m.detail) + "</option>").join("") + "</select></label></div>";
			html += "<p class='pf-note'>Set the friendly code to match on each turn: ald, alt or alm for one mineral" + (extendedAlchemy() ? ", nad, nat or nam for two" : "") + ", any other code (except nal) for all three.</p>";
		} else {
			html += "<p class='pf-note'>" + (hull.id === AlchemyHull.Refinery
				? "1 supply and 1 mineral make 1 fuel (Dur first, then Moly, then Trit), as far as the fuel tank has room."
				: "1 mineral makes 1 fuel (Dur first, then Moly, then Trit), as far as the fuel tank has room.") + "</p>";
		}
		html += "<p class='pf-note'>" + (own
			? "This turn's alchemy is set by the ship's friendly code (now " + esc(String(ship.friendlycode || "").toLowerCase() || "none") + ") and is already in the forecast. "
			: "") + "Each planned turn converts everything the ship is projected to carry, after that turn's transfers.</p>";
		html += "<div data-d='preview'></div><p class='pf-error' data-d='message'></p>";

		let draft = null;
		const update = () => {
			const f = fields(modal.body);
			const from = f.num("fromTurn");
			const to = f.num("toTurn");
			const mode = merlin ? f.text("mode") || "all" : "all";
			let message = null;
			if (from == null || from < firstTurn) {
				message = "The first turn must be " + firstTurn + " or later" + (own ? "; this turn's alchemy is set by the friendly code." : ".");
			} else if (to == null || to < from) {
				message = "The last turn must be on or after the first turn.";
			} else if (to - from >= MAX_ALCHEMY_TURNS) {
				message = "Plan at most " + MAX_ALCHEMY_TURNS + " turns at once.";
			} else {
				const overlap = store
					.alchemyOrders(ship.id)
					.find((o) => (!order || o.id !== order.id) && o.turn <= to && (o.toTurn != null ? o.toTurn : o.turn) >= from);
				if (overlap) {
					message = "Alchemy is already planned for this ship on turns " + overlap.turn + "–" + (overlap.toTurn != null ? overlap.toTurn : overlap.turn) + ".";
				}
			}
			modal.body.find("[data-d='message']").text(message || "");

			let preview = "";
			if (!message) {
				draft = { id: order ? order.id : null, type: OrderType.Alchemy, planetId: null, shipId: ship.id, turn: from, toTurn: to, mode: mode };
				const steps = shipCargoTimeline(ship, ship.id, order ? order.id : null, draft).filter((e) => e.kind === "alchemy" && e.order === draft);
				const keys = ["supplies", "duranium", "tritanium", "molybdenum", "neutronium"];
				const label = { supplies: "Sup", duranium: "Dur", tritanium: "Trit", molybdenum: "Moly", neutronium: "Neu" };
				const total = emptyCargo();
				preview = "<div style='max-height: 300px; overflow: auto;'><table class='pf-table'><thead><tr><th>T#</th><th>Sup on board</th>" +
					keys.map((k) => "<th>" + label[k] + "</th>").join("") + "</tr></thead><tbody>";
				for (const e of steps) {
					for (const k of keys) {
						total[k] += e.gain[k];
					}
					preview += "<tr><td>" + e.turn + "</td><td>" + (e.after.supplies - e.gain.supplies) + "</td>" +
						keys.map((k) => "<td class='" + signClass(e.gain[k]) + "'>" + signedOrBlank(e.gain[k]) + "</td>").join("") + "</tr>";
				}
				preview += "</tbody><tfoot><tr><td class='pf-left' colspan='2'>Total</td>" + keys.map((k) => "<td>" + signedOrBlank(total[k]) + "</td>").join("") + "</tr></tfoot></table></div>";
				if (steps.every((e) => CARGO.every((c) => e.gain[c.key] === 0))) {
					preview += "<p class='pf-warn'>The ship isn't projected to carry anything to convert on these turns. Plan transfers that load it first.</p>";
				}
			}
			modal.body.find("[data-d='preview']").html(preview);
			return message;
		};
		const save = () => {
			store.saveOrders([draft]);
		};

		const modal = formDialog((order ? "Edit Alchemy: " : "Plan Alchemy: ") + ship.name, 560, html, () => update(), save);
		const f = fields(modal.body);
		// An order already running starts again from the first turn that can still be planned.
		const from = order ? Math.max(order.turn, firstTurn) : firstTurn;
		f.set("fromTurn", from);
		f.set("toTurn", order ? Math.max(from, order.toTurn != null ? order.toTurn : order.turn) : from);
		if (merlin) {
			const initial = order ? order.mode : alchemyModeForCode(hull.id, ship.friendlycode);
			f.set("mode", modes.some((m) => m.id === initial) ? initial : "all");
		}
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: build structures
	// =============================================================================================

	function openStructuresDialog(planet, order) {
		const turnNow = currentTurn();
		const editingId = order ? order.id : null;
		let html = "<div class='pf-row'><label>Turn <input type='number' data-f='turn' min='" + turnNow + "'></label></div>";
		html += "<table class='pf-table'><thead><tr><th class='pf-left'>Structure</th><th class='pf-left'>After building</th><th>Max</th><th>MC</th><th>Sup</th></tr></thead><tbody>";
		for (const kind of STRUCTURE_KINDS) {
			html += "<tr><td class='pf-left'>" + STRUCTURES[kind].label + "</td><td class='pf-left'><input type='number' data-f='total-" + kind + "'> <span class='pf-note' data-d='note-" + kind + "'></span></td>";
			html += "<td data-d='max-" + kind + "'></td><td data-d='mc-" + kind + "'></td><td data-d='sup-" + kind + "'></td></tr>";
		}
		html += "</tbody><tfoot data-d='foot'></tfoot></table><div data-d='notes'></div><p class='pf-error' data-d='message'></p>";

		let counts = null;
		const update = () => {
			const f = fields(modal.body);
			const turn = f.num("turn");
			const existing = structuresAt(planet, turn == null ? turnNow : Math.max(turn, turnNow), editingId);
			counts = {};
			let megacredits = 0;
			let supplies = 0;
			for (const kind of STRUCTURE_KINDS) {
				const total = f.num("total-" + kind);
				const built = total == null ? 0 : Math.max(0, total - existing[kind]);
				counts[kind] = built;
				megacredits += built * STRUCTURES[kind].megacredits;
				supplies += built * STRUCTURES[kind].supplies;
				modal.body.find("[data-d='note-" + kind + "']").text(existing[kind] + (built ? " + " + built + " = " + (existing[kind] + built) : ""));
				modal.body.find("[data-d='max-" + kind + "']").text(maxBuilding(existing.clans, STRUCTURES[kind].baseAmount));
				modal.body.find("[data-d='mc-" + kind + "']").text(built * STRUCTURES[kind].megacredits);
				modal.body.find("[data-d='sup-" + kind + "']").text(built * STRUCTURES[kind].supplies);
			}
			// Supplies the forecast sells 1:1 to cover the MC beyond what is available.
			const suppliesSold = Math.max(0, megacredits - Math.max(0, existing.megacredits));
			const shortfall = Math.max(0, megacredits + supplies - (existing.megacredits + existing.supplies));
			let foot = "<tr><td class='pf-left' colspan='3'>Total</td><td class='" + (shortfall > 0 ? "pf-negcell" : "") + "'>" + megacredits + "</td><td class='" + (supplies > existing.supplies ? "pf-negcell" : "") + "'>" + supplies + "</td></tr>";
			if (suppliesSold > 0) {
				foot += "<tr><td class='pf-left' colspan='3'>Supplies sold to cover MC</td><td>−" + suppliesSold + "</td><td>+" + suppliesSold + "</td></tr>";
				foot += "<tr><td class='pf-left' colspan='3'>Paid from stock</td><td>" + (megacredits - suppliesSold) + "</td><td>" + (supplies + suppliesSold) + "</td></tr>";
			}
			foot += "<tr><td class='pf-left' colspan='3'>Forecast available on turn " + esc(turn) + "</td><td>" + existing.megacredits + "</td><td>" + existing.supplies + "</td></tr>";
			modal.body.find("[data-d='foot']").html(foot);

			let notes = "<p class='pf-note'>Factories cost 3 MC, mines 4 MC and defense posts 10 MC, plus 1 supply each. Limits are based on the planet's " + existing.clans + " clans forecast on turn " + esc(turn) + ".</p>";
			if (shortfall > 0) {
				notes += "<p class='pf-warn'>MC and supplies together fall " + shortfall + " short on turn " + esc(turn) + ". No supplies will be sold and the forecast will show negative MC.</p>";
			} else if (suppliesSold > 0) {
				notes += "<p class='pf-note'>" + suppliesSold + " supplies will be sold to cover the MC. The order records the full " + megacredits + " MC cost.</p>";
			}
			modal.body.find("[data-d='notes']").html(notes);

			let message = null;
			if (turn == null || turn < turnNow) {
				message = "The turn must be " + turnNow + " or later.";
			} else {
				for (const kind of STRUCTURE_KINDS) {
					const maxMore = Math.max(0, maxBuilding(existing.clans, STRUCTURES[kind].baseAmount) - existing[kind]);
					if (counts[kind] > maxMore) {
						message = "Only " + maxMore + " more " + STRUCTURES[kind].label.toLowerCase() + " can be built with " + existing.clans + " clans.";
						break;
					}
				}
				if (!message && !STRUCTURE_KINDS.some((k) => counts[k] > 0)) {
					message = "Build at least one structure.";
				}
			}
			modal.body.find("[data-d='message']").text(message || "");
			return message;
		};

		const save = () => {
			const turn = fields(modal.body).num("turn");
			store.saveOrders([{ id: editingId, type: OrderType.Structures, planetId: planet.id, turn: turn, factories: counts.factories, mines: counts.mines, defense: counts.defense }]);
		};

		const modal = formDialog((order ? "Edit Structures: " : "Build Structures: ") + planet.name, 520, html, () => update(), save);
		const f = fields(modal.body);
		const turn = order ? order.turn : defaultOrderTurn(planet);
		f.set("turn", turn);
		const existing = structuresAt(planet, turn, editingId);
		for (const kind of STRUCTURE_KINDS) {
			f.set("total-" + kind, existing[kind] + (order ? order[kind] || 0 : 0));
		}
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: construct starbase
	// =============================================================================================

	function openStarbaseDialog(planet, order) {
		const turnNow = currentTurn();
		let html = "<div class='pf-row'><label>Turn <input type='number' data-f='turn' min='" + turnNow + "'></label></div>";
		for (const type of STARBASE_TYPES) {
			html += "<div class='pf-row'><label><input type='radio' name='pf-sbtype' data-sbtype='" + type.id + "'> " + esc(type.name) +
				" <span class='pf-note'>" + type.duranium + " Dur, " + type.tritanium + " Trit, " + type.molybdenum + " Moly, " + type.megacredits + " MC</span></label></div>";
		}
		html += "<p class='pf-note'>The starbase is constructed at the end of the turn, so it builds ships from the next turn.</p><p class='pf-error' data-d='message'></p>";

		const update = () => {
			const turn = fields(modal.body).num("turn");
			const message = turn == null || turn < turnNow ? "The turn must be " + turnNow + " or later." : null;
			modal.body.find("[data-d='message']").text(message || "");
			return message;
		};
		const save = () => {
			const turn = fields(modal.body).num("turn");
			const typeId = Number(modal.body.find("[data-sbtype]:checked").attr("data-sbtype")) || 0;
			store.saveOrders([{ id: order ? order.id : null, type: OrderType.BuildBase, planetId: planet.id, turn: turn, starbaseType: typeId }]);
		};
		const modal = formDialog((order ? "Edit Starbase Construction: " : "Construct Starbase: ") + planet.name, 440, html, () => update(), save);
		fields(modal.body).set("turn", order ? order.turn : defaultOrderTurn(planet));
		modal.body.find("[data-sbtype='" + (order ? starbaseType(order.starbaseType).id : 0) + "']").prop("checked", true);
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: upgrade starbase
	// =============================================================================================

	function openUpgradeDialog(planet, order) {
		const turnNow = currentTurn();
		const editingId = order ? order.id : null;
		let html = "<div class='pf-row'><label>Turn <input type='number' data-f='turn' min='" + turnNow + "'></label></div>";
		html += "<table class='pf-table'><thead><tr><th class='pf-left'>Tech</th><th>Current</th><th>Upgrade to</th><th>MC</th></tr></thead><tbody>";
		for (const area of TECH_AREAS) {
			html += "<tr><td class='pf-left'>" + area + "</td><td data-d='cur-" + area + "'></td><td><input type='number' min='1' max='" + MAX_TECH_LEVEL + "' data-f='to-" + area + "'></td><td data-d='mc-" + area + "'></td></tr>";
		}
		html += "</tbody><tfoot><tr><td class='pf-left' colspan='3'>Total</td><td data-d='total'></td></tr></tfoot></table>";
		html += "<p class='pf-note'>Each level costs its current level × 100 MC, e.g. tech 1 → 3 costs 100 + 200 MC.</p>";
		if (order && order.linkedTo != null) {
			html += "<p class='pf-note'>This upgrade was saved with a ship build or refit on the same turn.</p>";
		}
		html += "<p class='pf-error' data-d='message'></p>";

		let upgrades = [];
		let lastTurn = null;
		const update = () => {
			const f = fields(modal.body);
			const turn = f.num("turn");
			const current = startingTech(planet, turn == null ? turnNow : turn, editingId);
			// A later turn can start with more tech (other planned upgrades); raise targets below it.
			if (turn !== lastTurn) {
				lastTurn = turn;
				for (const area of TECH_AREAS) {
					if ((f.num("to-" + area) || 0) < current[area]) {
						f.set("to-" + area, current[area]);
					}
				}
			}
			const to = {};
			for (const area of TECH_AREAS) {
				to[area] = f.num("to-" + area) || 0;
			}
			upgrades = techUpgradeLines(current, to);
			for (const area of TECH_AREAS) {
				const u = upgrades.find((x) => x.area === area);
				modal.body.find("[data-d='cur-" + area + "']").text(current[area]);
				modal.body.find("[data-d='mc-" + area + "']").text(u ? u.megacredits : 0);
			}
			modal.body.find("[data-d='total']").text(upgrades.reduce((sum, u) => sum + u.megacredits, 0));

			let message = null;
			if (turn == null || turn < turnNow) {
				message = "The turn must be " + turnNow + " or later.";
			} else {
				for (const area of TECH_AREAS) {
					const level = f.num("to-" + area);
					if (level == null || level < current[area] || level > MAX_TECH_LEVEL) {
						message = area + " tech must be between " + current[area] + " and " + MAX_TECH_LEVEL + ".";
						break;
					}
				}
				if (!message && !upgrades.length) {
					message = "Raise at least one tech level.";
				}
			}
			modal.body.find("[data-d='message']").text(message || "");
			return message;
		};
		const save = () => {
			store.saveOrders([
				{ id: editingId, type: OrderType.UpgradeBase, planetId: planet.id, turn: fields(modal.body).num("turn"), upgrades: upgrades, linkedTo: order ? order.linkedTo : null },
			]);
		};
		const modal = formDialog((order ? "Edit Starbase Upgrade: " : "Upgrade Starbase: ") + planet.name, 420, html, () => update(), save);
		const f = fields(modal.body);
		const turn = order ? order.turn : defaultOrderTurn(planet);
		f.set("turn", turn);
		const current = startingTech(planet, turn, editingId);
		for (const area of TECH_AREAS) {
			const planned = order ? order.upgrades.find((u) => u.area === area) : null;
			f.set("to-" + area, planned ? planned.to : current[area]);
		}
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: construct ship
	// =============================================================================================

	/**
	 * Plans a ship build at the planet's starbase. Parts already in the starbase's stock are not paid
	 * for; tech the parts need is saved as an Upgrade Starbase order linked to the build.
	 * copyFrom: a build to prefill a new one from, placed on the next turn without a ship build.
	 */
	function openShipBuildDialog(planet, order, copyFrom) {
		const turnNow = currentTurn();
		const hulls = availableHulls(planet);
		const engines = byTech(vgap.engines);
		const beams = byTech(vgap.beams);
		const torpedos = byTech(vgap.torpedos);
		const linkedUpgrade = order ? store.linkedOrders(order.id).find((o) => o.type === OrderType.UpgradeBase) || null : null;

		// Laid out like the client's Space Dock (Build Starship): the hull's picture on the left and its
		// hull, engines, beams and torpedo launchers on the right. The banner above says which turn the
		// ship is queued for and that this turn's build, set on the starbase screen, is left alone.
		let html = "<div class='pf-dock-banner'><span class='pf-dock-badge'>Build queue</span>";
		html += "<label>Queue for turn <input type='number' data-f='turn' min='" + turnNow + "'></label>";
		html += "<div class='pf-dock-queue' data-d='queueNote'></div></div>";
		html += "<div class='pf-dock-main'><div class='pf-dock-pic' data-d='pic'></div><div class='pf-dock-data'>";
		html += "<div class='pf-dock-row'><span>Hull</span><select data-f='hullId'>" + partOptions(hulls, null, "Select hull", true) + "</select></div>";
		html += "<div class='pf-dock-row' data-row='engine'><span>Engines</span><b data-d='engineSlots'></b> × <select data-f='engineId'>" + partOptions(engines, null, "Select engines", true) + "</select></div>";
		html += "<div class='pf-dock-row' data-row='beam'><span>Beam Weapons</span><input type='number' min='0' data-f='beamCount'> / <b data-d='beamSlots'></b> × <select data-f='beamId'>" + partOptions(beams, null, "None", true) + "</select></div>";
		html += "<div class='pf-dock-row' data-row='aux'><span data-d='auxLabel'>Torpedo Launchers</span><span data-d='torpControls'><input type='number' min='0' data-f='launcherCount'> / <b data-d='torpSlots'></b> × <select data-f='torpedoId'>" + partOptions(torpedos, null, "None", true) + "</select></span><b data-d='bays'></b></div>";
		html += "</div></div>";
		html += "<div class='pf-dock-name' data-d='shipName'></div><p class='pf-note' data-d='slots'></p>";
		html += "<div data-d='costs'></div><p class='pf-error' data-d='message'></p>";

		let s = null;
		const update = () => {
			const f = fields(modal.body);
			const turn = f.num("turn");
			const hull = hulls.find((h) => h.id === f.num("hullId")) || null;
			const engine = vgap.getEngine(f.num("engineId"));
			const beam = vgap.getBeam(f.num("beamId"));
			const torpedo = vgap.getTorpedo(f.num("torpedoId"));
			// As in the client, every engine slot is filled with the engine chosen.
			const spec = {
				hullId: hull ? hull.id : null,
				engineId: engine ? engine.id : null,
				engineCount: hull && engine ? hull.engines : 0,
				beamId: beam ? beam.id : null,
				beamCount: count(f.num("beamCount")),
				torpedoId: torpedo ? torpedo.id : null,
				launcherCount: count(f.num("launcherCount")),
			};
			for (const [name, slots] of [["engine", hull ? hull.engines : 0], ["beam", hull ? hull.beams : 0], ["torpedo", hull ? hull.launchers : 0]]) {
				f.el(name + "Id").prop("disabled", !slots);
				if (name !== "engine") {
					f.el(name === "torpedo" ? "launcherCount" : name + "Count").prop("disabled", !slots).attr("max", slots);
				}
			}

			// The space dock: the hull's picture and a row per part.
			const pic = modal.body.find("[data-d='pic']");
			if (hull) {
				pic.html("<img alt=''>").find("img").attr({ src: vgap.hullImg(hull.id, false, spec.beamCount), title: hull.name });
			} else {
				pic.text("Select a hull");
			}
			const bays = hull ? hull.fighterbays || 0 : 0;
			modal.body.find("[data-row='engine']").toggleClass("pf-off", !(hull && hull.engines));
			modal.body.find("[data-row='beam']").toggleClass("pf-off", !(hull && hull.beams));
			modal.body.find("[data-row='aux']").toggleClass("pf-off", !(hull && (hull.launchers || bays)));
			modal.body.find("[data-d='engineSlots']").text(hull ? hull.engines : 0);
			modal.body.find("[data-d='beamSlots']").text(hull ? hull.beams : 0);
			modal.body.find("[data-d='torpSlots']").text(hull ? hull.launchers : 0);
			modal.body.find("[data-d='auxLabel']").text(bays > 0 ? "Fighter Bays" : "Torpedo Launchers");
			modal.body.find("[data-d='torpControls']").toggle(bays <= 0);
			modal.body.find("[data-d='bays']").text(bays > 0 ? bays : "");
			modal.body.find("[data-d='shipName']").text(hull ? buildShipDescription(spec) : "");
			modal.body.find("[data-d='slots']").text(
				hull ? hull.name + ": " + hull.engines + " engine(s), up to " + hull.beams + " beam(s), " + (bays > 0 ? bays + " fighter bay(s)" : "up to " + hull.launchers + " torp tube(s)") + ", " + hull.cargo + " cargo." : ""
			);

			// What the starbase builds this turn and what is already queued, so it's plain that this adds
			// to the queue instead of replacing this turn's build.
			const starbase = findStarbase(planet.id);
			// Another player's world: a plan for this turn (other than this one) is its build this turn.
			const thisTurnPlan = plannedBuildThisTurn(planet);
			const buildingNow = thisTurnPlan && order && thisTurnPlan.id === order.id ? queuedShipBuild(planet) : buildingThisTurn(planet);
			const foreign = ownedByOther(planet);
			const queued = store
				.ordersForPlanet(planet.id)
				.filter((o) => (o.type === OrderType.BuildShip || o.type === OrderType.Clone) && o.turn > turnNow && (!order || o.id !== order.id))
				.map((o) => "T" + o.turn + " " + (o.type === OrderType.Clone ? cloneSummary(o) : buildShipDescription(o)));
			let queueNote = "";
			if (turn != null && turn > turnNow) {
				queueNote += "Adds this ship to the build queue for turn " + esc(turn) + ". ";
				queueNote += buildingNow
					? "This turn's build, <b>" + esc(buildingNow) + "</b>, is not changed."
					: "Nothing is being built this turn; that is set on the starbase screen.";
			} else if (turn === turnNow) {
				queueNote += buildingNow
					? "<span class='pf-warn'>Turn " + turnNow + " is this turn, and the starbase is already building <b>" + esc(buildingNow) + "</b>. Queue this ship for a later turn.</span>"
					: foreign
					? "Turn " + turnNow + " is this turn. Another player owns this world, so this ship is shown as the one it builds this turn."
					: "Turn " + turnNow + " is this turn. This plans the ship but doesn't order it: set this turn's build on the starbase screen.";
			}
			if (queued.length) {
				queueNote += "<br><span class='pf-note'>Already queued: " + esc(queued.join(", ")) + "</span>";
			}
			modal.body.find("[data-d='queueNote']").html(queueNote);

			const line = (label, stockType, part, wanted) => costLine(label, wanted, availableStock(planet, stockType, part.id), part);
			const lines = [];
			const required = {};
			if (hull) {
				lines.push(line("Hull", StockType.Hull, hull, 1));
				required.Hull = hull.techlevel;
				if (engine && spec.engineCount > 0) {
					lines.push(line("Engines", StockType.Engine, engine, spec.engineCount));
					required.Engine = engine.techlevel;
				}
				if (beam && spec.beamCount > 0) {
					lines.push(line("Beams", StockType.Beam, beam, spec.beamCount));
					required.Beam = beam.techlevel;
				}
				if (torpedo && spec.launcherCount > 0) {
					lines.push(line("Torp tubes", StockType.Launcher, launcherPart(torpedo), spec.launcherCount));
					required.Torp = torpedo.techlevel;
				}
			}
			const total = costTotal(lines);
			const tech = startingTech(planet, turn == null ? turnNow : turn, linkedUpgrade ? linkedUpgrade.id : null);
			const upgrades = hull ? techUpgradeLines(tech, required) : [];
			let costs = "";
			if (lines.length) {
				costs += costTableHtml(lines, Object.assign({ label: "Ship total" }, total), true, techFootRows(upgrades, total));
				if (upgrades.length) {
					costs += "<p class='pf-note'>The tech upgrades (" + upgrades.reduce((sum, u) => sum + u.megacredits, 0) + " MC) are saved as an Upgrade Starbase order with the build.</p>";
				}
				costs += "<p><strong>" + esc(buildShipDescription(spec)) + "</strong></p>";
			}
			modal.body.find("[data-d='costs']").html(costs);

			let message = null;
			if (turn == null || turn < turnNow) {
				message = "The turn must be " + turnNow + " or later.";
			} else if (noStarbaseReason(turn, planet)) {
				message = noStarbaseReason(turn, planet);
			} else if (turn === turnNow && starbase && starbase.isbuilding) {
				message = "The starbase is already building a ship this turn. Queue this one for turn " + (turnNow + 1) + " or later.";
			} else if (turnHasShipBuild(planet, turn, order ? order.id : null)) {
				message = "A ship is already queued or cloned on this planet on turn " + turn + ".";
			} else if (!hull) {
				message = "Select a hull.";
			} else if (hull.engines > 0 && !engine) {
				message = "Select the engines.";
			} else if (spec.beamCount > hull.beams) {
				message = "The " + hull.name + " takes at most " + hull.beams + " beam(s).";
			} else if (spec.beamCount > 0 && !beam) {
				message = "Choose a beam.";
			} else if (spec.launcherCount > hull.launchers) {
				message = "The " + hull.name + " takes at most " + hull.launchers + " torp tube(s).";
			} else if (spec.launcherCount > 0 && !torpedo) {
				message = "Choose a torpedo type.";
			}
			modal.body.find("[data-d='message']").text(message || "");
			s = { turn: turn, spec: spec, total: total, upgrades: upgrades };
			return message;
		};

		const save = () => {
			const build = Object.assign({ id: order ? order.id : store.nextId(), type: OrderType.BuildShip, planetId: planet.id, turn: s.turn }, s.spec, { cost: s.total });
			const orders = [build];
			const remove = [];
			if (s.upgrades.length) {
				orders.push({ id: linkedUpgrade ? linkedUpgrade.id : null, type: OrderType.UpgradeBase, planetId: planet.id, turn: s.turn, upgrades: s.upgrades, linkedTo: build.id });
			} else if (linkedUpgrade) {
				remove.push(linkedUpgrade.id);
			}
			store.saveOrders(orders, remove);
		};

		const modal = formDialog(
			"Space Dock - " + (order ? "Edit Queued Starship: " : "Queue Starship: ") + planet.name,
			640,
			html,
			() => update(),
			save,
			order ? "Update Queue" : "Add to Queue"
		);
		if (order) {
			addRemoveFromQueueButton(modal, order);
		}
		const f = fields(modal.body);
		const source = order || copyFrom;
		// A new ship goes on the first turn the starbase is free to build it; a copy, on the first free
		// turn after the ship it copies.
		const turn = order ? order.turn : nextFreeBuildTurn(planet, copyFrom ? copyFrom.turn + 1 : defaultOrderTurn(planet));
		f.set("turn", turn);
		if (source) {
			f.set("hullId", source.hullId);
			f.set("engineId", source.engineId);
			f.set("beamId", source.beamId);
			f.set("beamCount", source.beamCount);
			f.set("torpedoId", source.torpedoId);
			f.set("launcherCount", source.launcherCount);
		} else {
			f.set("beamCount", 0);
			f.set("launcherCount", 0);
		}
		// A new hull fills every slot it has.
		f.el("hullId").on("change", () => {
			const hull = findHull(f.num("hullId"));
			f.set("beamCount", hull ? hull.beams : 0);
			f.set("launcherCount", hull ? hull.launchers : 0);
			modal.refresh();
		});
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: clone ship
	// =============================================================================================

	/**
	 * Plans a ship clone: an exact copy of a ship (hull, engines, beams and torp tubes as fitted)
	 * built at the starbase. Any ship can be cloned, including hulls the player can't normally
	 * build, and no starbase tech is needed. One of the player's ships is copied from the turn; any
	 * other ship has its hull and parts entered by hand. Parts are paid in full with the megacredits
	 * doubled; starbase stock is not used.
	 */
	/**
	 * Ships in the turn matching a search, or null when the search is empty. A number matches ship
	 * ids that start with it; text matches the hull or ship name. The player's own ships come first,
	 * then by id; at most 20 are returned.
	 */
	function shipSearch(query) {
		const q = String(query || "").trim().toLowerCase().replace(/^s(?=\d)/, "");
		if (!q) {
			return null;
		}
		const isId = /^\d+$/.test(q);
		return vgap.ships
			.map((ship) => ({ ship: ship, hull: findHull(ship.hullid) }))
			.filter((m) =>
				isId
					? String(m.ship.id).startsWith(q)
					: (m.hull && m.hull.name.toLowerCase().includes(q)) || String(m.ship.name || "").toLowerCase().includes(q)
			)
			.sort((a, b) => Number(b.ship.ownerid === playerId()) - Number(a.ship.ownerid === playerId()) || a.ship.id - b.ship.id)
			.slice(0, 20)
			.map((m) => {
				const owner = findPlayer(m.ship.ownerid);
				return Object.assign(m, {
					owner: m.ship.ownerid === playerId() ? "yours" : owner && owner.username ? owner.username : "player " + m.ship.ownerid,
				});
			});
	}

	function openCloneDialog(planet, order, copyFrom) {
		const turnNow = currentTurn();
		const ownShips = vgap.ships.filter((s) => s.ownerid === playerId()).sort((a, b) => a.id - b.id);
		const allHulls = vgap.hulls.slice().sort((a, b) => a.name.localeCompare(b.name));

		let html = "<div class='pf-row'><label>Turn <input type='number' data-f='turn' min='" + turnNow + "'></label>";
		html += "<label>Your ships <select data-f='ownShip'><option value=''>Another ship…</option>" + ownShips.map((s) => "<option value='" + s.id + "'>" + s.id + ": " + esc(s.name) + "</option>").join("") + "</select></label>";
		html += "<label>Ship ID <input type='number' min='1' data-f='shipId'></label></div>";
		html += "<div class='pf-row'><label>Find a ship <input type='text' data-f='search' placeholder='ID, hull or name' style='width: 220px'></label></div>";
		html += "<div data-d='results'></div>";
		html += "<div data-d='name'></div>";
		html += "<div data-d='manual' class='pf-box' style='display:none'>";
		html += "<div class='pf-row'><label>Hull <select data-f='hullId'>" + partOptions(allHulls, null, "Choose the hull", false) + "</select></label>";
		html += "<label>Engine <select data-f='engineId'>" + partOptions(byTech(vgap.engines), null, "None", true) + "</select></label></div>";
		html += "<div class='pf-row'><label>Beam <select data-f='beamId'>" + partOptions(byTech(vgap.beams), null, "None", true) + "</select></label><label>Beams <input type='number' min='0' data-f='beamCount'></label></div>";
		html += "<div class='pf-row'><label>Torpedo <select data-f='torpedoId'>" + partOptions(byTech(vgap.torpedos), null, "None", true) + "</select></label><label>Torp tubes <input type='number' min='0' data-f='torpCount'></label></div>";
		html += "</div>";
		html += "<p class='pf-note'>A clone is an exact copy of the ship as fitted and can't be changed. Any ship can be cloned, even a hull you can't normally build, and no starbase tech is needed. Parts are paid in full (starbase stock isn't used) and the megacredits are doubled.</p>";
		html += "<div data-d='costs'></div><p class='pf-error' data-d='message'></p>";

		let s = null;
		const update = () => {
			const f = fields(modal.body);
			const turn = f.num("turn");
			const shipId = f.num("shipId");
			const ship = findShip(shipId);
			const isOwn = !!ship && ship.ownerid === playerId();
			const isManual = shipId != null && !isOwn;
			f.set("ownShip", isOwn ? ship.id : "");
			modal.body.find("[data-d='manual']").toggle(isManual);

			const matches = shipSearch(f.text("search"));
			let results = "";
			if (matches) {
				results = matches.length
					? "<div class='pf-results'>" + matches.map((m) =>
						"<div class='pf-pick' data-pick='" + m.ship.id + "'>S" + m.ship.id + " " + esc(m.ship.name) +
						" <span class='pf-note'>" + esc(m.hull ? m.hull.name : "unknown hull") + " · " + esc(m.owner) + "</span></div>").join("") + "</div>"
					: "<p class='pf-note'>No ship in this turn matches.</p>";
			}
			modal.body.find("[data-d='results']").html(results);

			let spec = null;
			if (isOwn) {
				const hull = findHull(ship.hullid);
				spec = hull
					? { hull: hull, engine: vgap.getEngine(ship.engineid), beam: vgap.getBeam(ship.beamid), beamCount: ship.beams, torpedo: vgap.getTorpedo(ship.torpedoid), torpCount: ship.torps }
					: null;
			} else {
				const hull = findHull(f.num("hullId"));
				spec = hull
					? { hull: hull, engine: vgap.getEngine(f.num("engineId")), beam: vgap.getBeam(f.num("beamId")), beamCount: count(f.num("beamCount")), torpedo: vgap.getTorpedo(f.num("torpedoId")), torpCount: count(f.num("torpCount")) }
					: null;
			}

			let name = "";
			if (shipId == null) {
				name = "<span class='pf-note'>Choose one of your ships, or enter the ID of any other ship.</span>";
			} else if (isOwn) {
				name = "<strong>" + esc(ship.name) + "</strong>" + (spec ? " <span class='pf-note'>(" + esc(spec.hull.name) + ")</span>" : "");
				if (ship.x !== planet.x || ship.y !== planet.y) {
					name += "<br><span class='pf-warn'>The ship is not at " + esc(planet.name) + " this turn; it must be there on turn " + esc(turn) + ".</span>";
				}
			} else if (ship) {
				name = "<strong>" + esc(ship.name) + "</strong> <span class='pf-note'>is not under your control. Check its hull and parts below.</span>";
			} else {
				name = "<span class='pf-note'>Ship " + shipId + " is not in this turn. Enter its hull and parts below.</span>";
			}
			modal.body.find("[data-d='name']").html(name);

			const line = (label, n, part) => ({
				label: label + ": " + part.name, count: n, fromStock: 0,
				megacredits: part.cost * n, duranium: part.duranium * n, tritanium: part.tritanium * n, molybdenum: part.molybdenum * n,
			});
			const lines = [];
			if (spec) {
				lines.push(line("Hull", 1, spec.hull));
				if (spec.engine && spec.hull.engines > 0) {
					lines.push(line("Engines", spec.hull.engines, spec.engine));
				}
				if (spec.beam && spec.beamCount > 0) {
					lines.push(line("Beams", spec.beamCount, spec.beam));
				}
				if (spec.torpedo && spec.torpCount > 0) {
					lines.push(line("Torp tubes", spec.torpCount, launcherPart(spec.torpedo)));
				}
			}
			const base = costTotal(lines);
			const total = Object.assign({}, base, { megacredits: Math.round(base.megacredits * CLONE_MC_MULTIPLIER) });
			modal.body.find("[data-d='costs']").html(
				lines.length ? costTableHtml(lines, Object.assign({ label: "Normal build cost" }, base), false, [Object.assign({ label: "Clone cost" }, total)]) : ""
			);

			const starbase = findStarbase(planet.id);
			let message = null;
			if (turn == null || turn < turnNow) {
				message = "The turn must be " + turnNow + " or later.";
			} else if (noStarbaseReason(turn, planet)) {
				message = noStarbaseReason(turn, planet);
			} else if (turnHasShipBuild(planet, turn, order ? order.id : null) || (turn === turnNow && starbase && starbase.isbuilding)) {
				message = "A ship is already being built or cloned on this planet on turn " + turn + ".";
			} else if (shipId == null || shipId <= 0) {
				message = "Choose one of your ships or enter a ship ID.";
			} else if (!spec) {
				message = isManual ? "Choose the hull of the ship." : "The hull of ship " + shipId + " was not found.";
			} else if (isManual) {
				if (spec.hull.engines > 0 && !spec.engine) {
					message = "Choose the engine type.";
				} else if (spec.beamCount > spec.hull.beams) {
					message = "The " + spec.hull.name + " takes at most " + spec.hull.beams + " beam(s).";
				} else if (spec.beamCount > 0 && !spec.beam) {
					message = "Choose the beam type.";
				} else if (spec.torpCount > spec.hull.launchers) {
					message = "The " + spec.hull.name + " takes at most " + spec.hull.launchers + " torp tube(s).";
				} else if (spec.torpCount > 0 && !spec.torpedo) {
					message = "Choose the torpedo type.";
				}
			}
			modal.body.find("[data-d='message']").text(message || "");
			s = { turn: turn, shipId: shipId, ship: ship, spec: spec, total: total };
			return message;
		};

		const save = () => {
			const spec = s.spec;
			store.saveOrders([
				{
					id: order ? order.id : null,
					type: OrderType.Clone,
					planetId: planet.id,
					turn: s.turn,
					shipId: s.shipId,
					shipName: s.ship ? s.ship.name : "",
					hullId: spec.hull.id,
					engineId: spec.engine ? spec.engine.id : null,
					engineCount: spec.engine ? spec.hull.engines : 0,
					beamId: spec.beam ? spec.beam.id : null,
					beamCount: spec.beam ? spec.beamCount : 0,
					torpedoId: spec.torpedo ? spec.torpedo.id : null,
					torpCount: spec.torpedo ? spec.torpCount : 0,
					cost: s.total,
				},
			]);
		};

		const modal = formDialog((order ? "Edit Ship Clone: " : "Clone Ship: ") + planet.name, 760, html, () => update(), save);
		if (order) {
			addRemoveFromQueueButton(modal, order);
		}
		const f = fields(modal.body);

		/** Fills the hand-entered hull and parts from the ship in the turn, or clears them. */
		const prefill = (ship) => {
			f.set("hullId", ship ? ship.hullid : "");
			f.set("engineId", ship ? ship.engineid : "");
			f.set("beamId", ship && ship.beamid ? ship.beamid : "");
			f.set("beamCount", ship ? ship.beams : 0);
			f.set("torpedoId", ship && ship.torpedoid ? ship.torpedoid : "");
			f.set("torpCount", ship ? ship.torps : 0);
		};

		const source = order || copyFrom;
		const turn = order ? order.turn : nextFreeBuildTurn(planet, copyFrom ? copyFrom.turn + 1 : defaultOrderTurn(planet));
		f.set("turn", turn);
		if (source) {
			f.set("shipId", source.shipId);
			f.set("hullId", source.hullId);
			f.set("engineId", source.engineId);
			f.set("beamId", source.beamId);
			f.set("beamCount", source.beamCount);
			f.set("torpedoId", source.torpedoId);
			f.set("torpCount", source.torpCount);
		}
		modal.body.on("click", "[data-pick]", function () {
			const id = Number($(this).attr("data-pick"));
			f.set("shipId", id);
			f.set("search", "");
			prefill(findShip(id));
			modal.refresh();
		});
		f.el("ownShip").on("change", () => {
			const id = f.num("ownShip");
			f.set("shipId", id);
			prefill(findShip(id));
			modal.refresh();
		});
		f.el("shipId").on("change", () => {
			prefill(findShip(f.num("shipId")));
			modal.refresh();
		});
		f.el("hullId").on("change", () => {
			const hull = findHull(f.num("hullId"));
			const fit = (name, max) => f.set(name, Math.min(count(f.num(name)), max) || max);
			fit("beamCount", hull ? hull.beams : 0);
			fit("torpCount", hull ? hull.launchers : 0);
			modal.refresh();
		});
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: refit ship
	// =============================================================================================

	/**
	 * Plans a Super Refit: the ship's engines, beams and/or torp tubes are replaced with the highest
	 * tech parts the starbase can build, and the parts it doesn't already have (on the ship or in
	 * storage) are bought. Extra parts can also be built into storage; stock above the starbase's
	 * tech adds a tech upgrade (saved as an Upgrade Starbase order linked to the refit), which also
	 * raises what the refit installs.
	 */
	function openRefitDialog(planet, order) {
		const turnNow = currentTurn();
		const editingId = order ? order.id : null;
		const linkedUpgrade = order ? store.linkedOrders(order.id).find((o) => o.type === OrderType.UpgradeBase) || null : null;
		const parts = { Engine: stockParts("Engine"), Beam: stockParts("Beam"), Torp: stockParts("Torp") };
		// Ships at the world are split by whether they belong to the starbase's owner: another player's
		// ship can only be refitted once it changes hands (gsX, or surrendered to the starbase).
		const baseOwner = planet.ownerid > 0 ? planet.ownerid : playerId();
		const atWorld = (s) => s.x === planet.x && s.y === planet.y;
		const byId = (a, b) => a.id - b.id;
		// Ships already set to refit (at any starbase, from this turn on) are left out, except the one
		// this refit is for.
		const refitting = new Set(
			store
				.orders()
				.filter((o) => o.type === OrderType.Refit && o.shipId > 0 && o.turn >= turnNow && o.id !== editingId)
				.map((o) => o.shipId)
		);
		const ships = vgap.ships.filter((s) => !refitting.has(s.id) || (order && s.id === order.shipId));
		const here = ships.filter((s) => atWorld(s) && s.ownerid === baseOwner).sort(byId);
		const hereOther = ships.filter((s) => atWorld(s) && s.ownerid !== baseOwner).sort(byId);
		const elsewhere = ships.filter((s) => !atWorld(s) && s.ownerid === playerId()).sort(byId);
		const ownerName = (id) => {
			const p = findPlayer(id);
			return p && p.username ? p.username : id > 0 ? "player " + id : "unowned";
		};
		const shipOption = (s) => "<option value='" + s.id + "'>" + s.id + ": " + esc(s.name) + "</option>";
		const otherShipOption = (s) => "<option value='" + s.id + "'>" + s.id + ": " + esc(s.name) + " (" + esc(ownerName(s.ownerid)) + ")</option>";

		let html = "<div class='pf-row'><label>Turn <input type='number' data-f='turn' min='" + turnNow + "'></label>";
		html += "<label>Ship <select data-f='shipId'><option value=''>No ship (stock only)</option>";
		html += here.length ? "<optgroup label='At " + esc(planet.name) + ": starbase owner'>" + here.map(shipOption).join("") + "</optgroup>" : "";
		html += hereOther.length ? "<optgroup label='At " + esc(planet.name) + ": other players'>" + hereOther.map(otherShipOption).join("") + "</optgroup>" : "";
		html += elsewhere.length ? "<optgroup label='Elsewhere'>" + elsewhere.map(shipOption).join("") + "</optgroup>" : "";
		html += "</select></label></div>";
		html += "<div data-d='name'></div><p class='pf-note' data-d='tech'></p><div data-d='plans'></div>";
		html += "<div class='pf-section'>Build stock</div><div data-d='stock'></div>";
		html += "<button type='button' class='pf-button' data-addstock>Add stock</button>";
		html += "<div data-d='costs'></div><p class='pf-warn' data-d='sameTurn'></p><p class='pf-error' data-d='message'></p>";

		const kindOptions = (kind) => ["Engine", "Beam", "Torp"].map((k) => "<option value='" + k + "'" + (k === kind ? " selected" : "") + ">" + STOCK_LABELS[k] + "</option>").join("");
		const stockRowHtml = (row) =>
			"<div class='pf-row' data-stockrow><select data-sk>" + kindOptions(row.kind) + "</select>" +
			"<select data-sp>" + partOptions(parts[row.kind], row.partId, "Choose a part", true) + "</select>" +
			"<label>Count <input type='number' min='1' data-sc value='" + (row.count == null ? "" : row.count) + "'></label>" +
			"<span class='pf-icon' data-sremove title='Remove'>✕</span></div>";

		let selected = { engines: false, beams: false, torps: false };
		let selectionKey = null;
		let s = null;

		const update = () => {
			const f = fields(modal.body);
			const turn = f.num("turn");
			const ship = findShip(f.num("shipId"));
			const hull = ship ? findHull(ship.hullid) : null;
			const stockRows = modal.body
				.find("[data-stockrow]")
				.toArray()
				.map((el) => ({ kind: $(el).find("[data-sk]").val(), partId: num($(el).find("[data-sp]")), count: num($(el).find("[data-sc]")) }));
			const part = (row) => parts[row.kind].find((p) => p.id === row.partId);
			const builtStock = (stockType, partId) =>
				stockRows.filter((r) => STOCK_TYPES[r.kind] === stockType && r.partId === partId).reduce((sum, r) => sum + count(r.count), 0);

			// Tech the stock needs, and the tech the refit gets once it is raised.
			const start = startingTech(planet, turn == null ? turnNow : turn, linkedUpgrade ? linkedUpgrade.id : null);
			const required = {};
			for (const row of stockRows) {
				const p = part(row);
				if (p && count(row.count) > 0) {
					required[row.kind] = Math.max(required[row.kind] || 0, p.techlevel);
				}
			}
			const upgrades = techUpgradeLines(start, required);
			const tech = Object.assign({}, start);
			for (const u of upgrades) {
				tech[u.area] = u.to;
			}

			// One plan per area the hull has slots for. The refit installs the highest tech complete
			// set available: parts the starbase can build, or a part the ship and storage already hold
			// a complete set of, so a ship never gives up better parts than the starbase can build.
			const plans = [];
			if (ship && hull) {
				const add = (area, kind, slots, currentId, currentCount) => {
					if (slots <= 0) {
						return;
					}
					const stockType = STOCK_TYPES[kind];
					const held = (p) => (p.id === currentId ? currentCount : 0) + availableStock(planet, stockType, p.id) + builtStock(stockType, p.id);
					const target = parts[kind]
						.filter((p) => p.techlevel <= tech[kind] || held(p) >= slots)
						.sort((a, b) => b.techlevel - a.techlevel || b.id - a.id)[0];
					if (!target) {
						return;
					}
					const onShip = currentId === target.id ? Math.min(slots, currentCount) : 0;
					plans.push({
						area: area,
						label: REFIT_AREA_LABELS[area],
						slots: slots,
						current: currentId > 0 && currentCount > 0 ? parts[kind].find((p) => p.id === currentId) : undefined,
						currentCount: currentCount,
						target: target,
						onShip: onShip,
						stockType: stockType,
						upToDate: onShip >= slots,
					});
				};
				add("engines", "Engine", hull.engines, ship.engineid, hull.engines);
				add("beams", "Beam", hull.beams, ship.beamid, ship.beams);
				add("torps", "Torp", hull.launchers, ship.torpedoid, ship.torps);
			}

			// A new ship (or, for a new refit, a new turn) ticks every area that has something to upgrade.
			const key = (ship ? ship.id : 0) + "|" + (order ? "" : turn);
			if (key !== selectionKey) {
				if (selectionKey !== null || !order) {
					selected = {
						engines: plans.some((p) => p.area === "engines" && !p.upToDate),
						beams: plans.some((p) => p.area === "beams" && !p.upToDate),
						torps: plans.some((p) => p.area === "torps" && !p.upToDate),
					};
				}
				selectionKey = key;
			} else {
				modal.body.find("[data-area]").each(function () {
					selected[$(this).attr("data-area")] = $(this).prop("checked");
				});
			}

			let name = "";
			if (ship) {
				name = "<strong>" + esc(ship.name) + "</strong> <span class='pf-note'>(" + esc(hull ? hull.name : "") + ")</span>";
				if (ship.x !== planet.x || ship.y !== planet.y) {
					name += "<br><span class='pf-warn'>The ship is not at " + esc(planet.name) + " this turn; it must be there on turn " + esc(turn) + ".</span>";
				}
				if (ship.ownerid !== baseOwner) {
					name += "<br><span class='pf-warn'>The ship belongs to " + esc(ownerName(ship.ownerid)) + ", not the starbase's owner; it must be given to them (gsX) or surrender to the starbase before it can be refitted.</span>";
				}
			}
			modal.body.find("[data-d='name']").html(name);
			modal.body.find("[data-d='tech']").text(
				"Starbase tech on turn " + turn + ": Engine " + tech.Engine + ", Beam " + tech.Beam + ", Torp " + tech.Torp +
					(upgrades.length ? " (after the upgrades the stock needs)" : "") + "." +
					(plans.length ? " A Super Refit installs a complete set of the highest tech part available." : "")
			);

			let plansHtml = "";
			if (plans.length) {
				plansHtml = "<table class='pf-table'><thead><tr><th class='pf-left'></th><th class='pf-left'>Fitted now</th><th class='pf-left'>Refit to</th></tr></thead><tbody>";
				for (const p of plans) {
					plansHtml += "<tr><td class='pf-left'><label><input type='checkbox' data-area='" + p.area + "'" + (selected[p.area] ? " checked" : "") + "> " + p.label + "</label></td>";
					plansHtml += "<td class='pf-left'>" + (p.current ? p.currentCount + " × " + esc(p.current.name) : "<span class='pf-note'>None</span>") + "</td>";
					plansHtml += "<td class='pf-left'>" + p.slots + " × " + esc(p.target.name) + (p.upToDate ? " <span class='pf-note'>(already fitted)</span>" : "") + "</td></tr>";
				}
				plansHtml += "</tbody></table>";
			}
			modal.body.find("[data-d='plans']").html(plansHtml);

			const selectedPlans = plans.filter((p) => selected[p.area]);
			const stockLines = stockRows.filter((r) => part(r) && count(r.count) > 0).map((r) => costLine("Stock " + STOCK_LABELS[r.kind], count(r.count), 0, part(r)));
			const refitLines = selectedPlans
				.filter((p) => !p.upToDate)
				.map((p) => costLine(p.label, p.slots - p.onShip, availableStock(planet, p.stockType, p.target.id) + builtStock(p.stockType, p.target.id), p.target));
			const lines = stockLines.concat(refitLines);
			const total = costTotal(lines);
			let costs = "";
			if (lines.length || upgrades.length) {
				costs += costTableHtml(lines, Object.assign({ label: "Refit total" }, total), true, techFootRows(upgrades, total));
				if (refitLines.length) {
					costs += "<p class='pf-note'>Refit Qty leaves out matching parts already on the ship; Stock includes parts built above. Parts removed from the ship go into storage.</p>";
				}
				if (upgrades.length) {
					costs += "<p class='pf-note'>The tech upgrades (" + upgrades.reduce((sum, u) => sum + u.megacredits, 0) + " MC) are saved as an Upgrade Starbase order with the refit.</p>";
				}
			}
			if (stockRows.length) {
				costs += "<p class='pf-note'>Stock is built into starbase storage, and the refit uses parts in storage first. Stock above the starbase's tech adds a tech upgrade, which also raises what the refit installs.</p>";
			}
			modal.body.find("[data-d='costs']").html(costs);

			const sameTurnBuild = store.ordersForPlanet(planet.id).some((o) => o.type === OrderType.BuildShip && o.turn === turn);
			modal.body.find("[data-d='sameTurn']").text(
				sameTurnBuild ? "A ship is also being built here on turn " + turn + ". Ship building happens before the refit and may use these parts." : ""
			);

			let message = null;
			if (turn == null || turn < turnNow) {
				message = "The turn must be " + turnNow + " or later.";
			} else if (noStarbaseReason(turn, planet)) {
				message = noStarbaseReason(turn, planet);
			} else if (ship && !hull) {
				message = "The hull of ship " + ship.id + " was not found.";
			} else if (stockRows.some((r) => !part(r) || count(r.count) <= 0)) {
				message = "Choose a part and a count for each stock line, or remove it.";
			} else if (!selectedPlans.length && !stockRows.length) {
				message = ship ? "Choose engines, beams or torp tubes to refit, or add stock to build." : "Choose a ship to refit, or add stock to build.";
			}
			modal.body.find("[data-d='message']").text(message || "");
			s = { turn: turn, ship: ship, selectedPlans: selectedPlans, stockRows: stockRows, total: total, upgrades: upgrades };
			return message;
		};

		const save = () => {
			const refit = {
				id: editingId || store.nextId(),
				type: OrderType.Refit,
				planetId: planet.id,
				turn: s.turn,
				shipId: s.ship ? s.ship.id : 0,
				areas: s.selectedPlans.map((p) => ({ area: p.area, partId: p.target.id, from: p.current ? p.current.techlevel : 0, to: p.target.techlevel })),
				stock: s.stockRows.map((r) => ({ kind: r.kind, partId: r.partId, count: count(r.count) })),
				cost: s.total,
			};
			const orders = [refit];
			const remove = [];
			if (s.upgrades.length) {
				orders.push({ id: linkedUpgrade ? linkedUpgrade.id : null, type: OrderType.UpgradeBase, planetId: planet.id, turn: s.turn, upgrades: s.upgrades, linkedTo: refit.id });
			} else if (linkedUpgrade) {
				remove.push(linkedUpgrade.id);
			}
			store.saveOrders(orders, remove);
		};

		const modal = formDialog((order ? "Edit Ship Refit: " : "Refit Ship: ") + planet.name, 720, html, () => update(), save);
		const f = fields(modal.body);
		f.set("turn", order ? order.turn : defaultOrderTurn(planet));
		f.set("shipId", order ? order.shipId || "" : here.length ? here[0].id : "");
		if (order) {
			for (const a of order.areas) {
				selected[a.area] = true;
			}
			modal.body.find("[data-d='stock']").html(order.stock.map(stockRowHtml).join(""));
		}
		modal.body.on("click", "[data-addstock]", () => {
			modal.body.find("[data-d='stock']").append(stockRowHtml({ kind: "Beam", partId: null, count: 1 }));
			modal.refresh();
		});
		modal.body.on("click", "[data-sremove]", function () {
			$(this).closest("[data-stockrow]").remove();
			modal.refresh();
		});
		modal.body.on("change", "[data-sk]", function () {
			$(this).closest("[data-stockrow]").find("[data-sp]").html(partOptions(parts[$(this).val()], null, "Choose a part", true));
			modal.refresh();
		});
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: tax events
	// =============================================================================================

	/** Adds tax events on a turn, or edits the events on `editTurn`, with a preview of the turn. */
	function openTaxEventDialog(planet, editTurn) {
		const turnNow = currentTurn();
		const records = store.taxTurnsForPlanet(planet.id);
		let html = "<div class='pf-row'><label>Turn <input type='number' data-f='turn' min='" + turnNow + "'></label></div>";
		html += "<div class='pf-row'><label>Native tax % <input type='number' min='0' max='100' data-f='nativeTaxRate'></label>";
		html += "<button type='button' class='pf-button' data-ttg='native'>Tax To Growth</button><button type='button' class='pf-button' data-zero='nativeTaxRate'>Zero Tax</button></div>";
		html += "<div class='pf-row'><label>Colonist tax % <input type='number' min='0' max='100' data-f='colonistTaxRate'></label>";
		html += "<button type='button' class='pf-button' data-ttg='colonist'>Tax To Growth</button><button type='button' class='pf-button' data-zero='colonistTaxRate'>Zero Tax</button></div>";
		html += "<div class='pf-section'>Other events this turn</div>";
		html += "<div class='pf-row'><label>Hissing ships <input type='number' min='0' data-f='hissing'></label><label>Lady Royale MC/turn <input type='number' min='0' data-f='ladyRoyale'></label></div>";
		html += "<div class='pf-row'>" + OTHER_TAX_EVENTS.map((t) => "<label><input type='checkbox' data-f='event-" + t.id + "'> " + esc(t.name) + "</label>").join("") + "</div>";
		html += "<div data-d='preview'></div><p class='pf-warn' data-d='replacing'></p><p class='pf-error' data-d='message'></p>";

		/** Tax rates and Lady Royale income in effect on a turn before any of its own events. */
		const ratesBefore = (turn) => {
			const tax = taxForecastAt(planet, turn, null);
			return { nativeTaxRate: tax.nativeTaxRate, colonistTaxRate: tax.colonistTaxRate, ladyRoyale: tax.ladyRoyale };
		};

		/** The record this dialog would save on the turn. */
		const draft = (f) => {
			const turn = f.num("turn") == null ? turnNow : f.num("turn");
			const ladyRoyale = f.num("ladyRoyale") || 0;
			return {
				planetId: planet.id,
				turn: turn,
				nativeTaxRate: f.num("nativeTaxRate") || 0,
				colonistTaxRate: f.num("colonistTaxRate") || 0,
				hissing: count(f.num("hissing")),
				// Only a change to the Lady Royale income needs recording; otherwise it carries on.
				ladyRoyale: ladyRoyale !== ratesBefore(turn).ladyRoyale ? ladyRoyale : null,
				events: OTHER_TAX_EVENTS.filter((t) => f.bool("event-" + t.id)).map((t) => t.id),
			};
		};

		let record = null;
		const update = () => {
			const f = fields(modal.body);
			const turn = f.num("turn");
			let message = null;
			if (turn == null || turn < turnNow) {
				message = "The turn must be " + turnNow + " or later.";
			} else {
				for (const [label, rate] of [["Native", f.num("nativeTaxRate")], ["Colonist", f.num("colonistTaxRate")]]) {
					if (rate == null || rate < 0 || rate > 100) {
						message = label + " tax must be between 0 and 100.";
						break;
					}
				}
				if (!message && (f.num("ladyRoyale") == null || f.num("ladyRoyale") < 0)) {
					message = "Lady Royale MC must be 0 or more.";
				}
			}
			modal.body.find("[data-d='message']").text(message || "");

			let preview = "";
			if (!message) {
				record = draft(f);
				const p = taxForecastAt(planet, turn, record);
				const possible = p.megacreditsPossible > p.megacredits;
				preview = "<table class='pf-table'><thead><tr><th></th><th>Tax</th><th>ΔHappy</th><th>Happy</th></tr></thead><tbody>";
				preview += "<tr><td class='pf-left'>Natives</td><td>" + p.nativeTaxRate + "%</td><td>" + signed(p.nativeHappyChange) + "</td><td class='" + happinessClass(p.nativeHappy) + "'>" + p.nativeHappy + "</td></tr>";
				preview += "<tr><td class='pf-left'>Colonists</td><td>" + p.colonistTaxRate + "%</td><td>" + signed(p.colonistHappyChange) + "</td><td class='" + happinessClass(p.colonistHappy) + "'>" + p.colonistHappy + "</td></tr>";
				preview += "</tbody><tfoot><tr><td class='pf-left' colspan='3'>" + (possible ? "Credits produced / possible" : "Credits produced") + "</td><td class='" + (possible ? "pf-warn" : "") + "'>" +
					p.megacredits + (possible ? " / " + p.megacreditsPossible : "") + " MC</td></tr>";
				if (p.ladyRoyale) {
					preview += "<tr><td class='pf-left' colspan='3'>Lady Royale</td><td>" + p.ladyRoyale + " MC</td></tr>";
				}
				preview += "</tfoot></table>";
				if (possible) {
					preview += "<p class='pf-note'>Natives can pay at most one MC per colonist clan, so more colonists would raise " + (p.megacreditsPossible - p.megacredits) + " MC more.</p>";
				}
				if (p.nativeTaxRate !== record.nativeTaxRate || p.colonistTaxRate !== record.colonistTaxRate) {
					preview += "<p class='pf-note'>A rate shown as 0% is not collected because happiness is below 30.</p>";
				}
			}
			modal.body.find("[data-d='preview']").html(preview);

			const replacing = turn != null && turn !== editTurn ? records.some((r) => r.turn === turn) : false;
			modal.body.find("[data-d='replacing']").text(replacing ? "Saving replaces the tax events already on turn " + turn + "." : "");
			return message;
		};

		const save = () => {
			const turns = [record.turn];
			if (editTurn != null && editTurn !== record.turn) {
				turns.push(editTurn);
			}
			store.replaceTaxTurns(planet.id, turns, [record]);
		};

		const modal = formDialog((editTurn != null ? "Edit Tax Events: " : "Add Tax Event: ") + planet.name, 560, html, () => update(), save);
		const f = fields(modal.body);
		const turn = editTurn != null ? editTurn : defaultOrderTurn(planet);
		const existing = records.find((r) => r.turn === turn) || null;
		const before = ratesBefore(turn);
		f.set("turn", turn);
		f.set("nativeTaxRate", existing && existing.nativeTaxRate != null ? existing.nativeTaxRate : before.nativeTaxRate);
		f.set("colonistTaxRate", existing && existing.colonistTaxRate != null ? existing.colonistTaxRate : before.colonistTaxRate);
		f.set("hissing", existing ? existing.hissing || 0 : 0);
		f.set("ladyRoyale", existing && existing.ladyRoyale != null ? existing.ladyRoyale : before.ladyRoyale);
		for (const t of OTHER_TAX_EVENTS) {
			f.set("event-" + t.id, !!(existing && (existing.events || []).includes(t.id)));
		}
		// Tax To Growth: the highest rate that still lets the population grow after a turn untaxed.
		modal.body.on("click", "[data-ttg]", function () {
			const t = f.num("turn");
			if (t == null || t < turnNow) {
				return;
			}
			const group = $(this).attr("data-ttg");
			f.set(group === "native" ? "nativeTaxRate" : "colonistTaxRate", taxToGrowthAt(planet, t, draft(f), group));
			modal.refresh();
		});
		modal.body.on("click", "[data-zero]", function () {
			f.set($(this).attr("data-zero"), 0);
			modal.refresh();
		});
		modal.refresh();
	}

	// =============================================================================================
	// Dialog: bulk tax
	// =============================================================================================

	/** Sets tax rates over a range of turns from an auto-tax method, with a preview of each turn. */
	function openBulkTaxDialog(planet) {
		const turnNow = currentTurn();
		const hasNatives = planet.nativeclans > 0 && planet.nativetype !== NativeRace.Amorphous;
		let html = "<div class='pf-row'><span>Method</span>" + AUTO_TAX_METHODS.map((m, i) => "<label><input type='radio' name='pf-method' data-method='" + i + "'> " + esc(m.name) + "</label>").join("") + "</div>";
		html += "<div class='pf-row'><span>Apply to</span><label><input type='radio' name='pf-group' data-group='colonist'> Colonists</label>";
		html += "<label><input type='radio' name='pf-group' data-group='native'" + (hasNatives ? "" : " disabled") + "> Natives</label></div>";
		html += "<p class='pf-note' data-d='description'></p>";
		html += "<div class='pf-row'><label>From turn <input type='number' data-f='fromTurn' min='" + turnNow + "'></label><label>To turn <input type='number' data-f='toTurn'></label></div>";
		html += "<div data-d='preview'></div><p class='pf-error' data-d='message'></p>";

		let plan = null;
		let result = null;
		const update = () => {
			const f = fields(modal.body);
			const method = AUTO_TAX_METHODS[Number(modal.body.find("[data-method]:checked").attr("data-method")) || 0];
			const group = modal.body.find("[data-group]:checked").attr("data-group") || "colonist";
			const from = f.num("fromTurn");
			const to = f.num("toTurn");
			modal.body.find("[data-d='description']").text(method.description);

			let message = null;
			if (from == null || from < turnNow) {
				message = "The first turn must be " + turnNow + " or later.";
			} else if (to == null || to < from) {
				message = "The last turn must be on or after the first turn.";
			} else if (to - turnNow > 500) {
				message = "The last turn can be at most 500 turns ahead.";
			} else if (group === "native" && !hasNatives) {
				message = "This planet has no natives to tax.";
			}
			modal.body.find("[data-d='message']").text(message || "");

			let preview = "";
			if (!message) {
				plan = { method: method, group: group, fromTurn: from, toTurn: to };
				result = bulkTaxPlan(planet, plan);
				const native = group === "native";
				preview = "<div style='max-height: 320px; overflow: auto;'><table class='pf-table'><thead><tr><th>T#</th><th>Tax</th><th>ΔHappy</th><th>Happy</th><th>MC</th></tr></thead><tbody>";
				let totalMc = 0;
				for (const row of result.rows) {
					const happy = native ? row.nativeHappy : row.colonistHappy;
					totalMc += row.megacredits;
					preview += "<tr class='" + (result.eventTurns.includes(row.turn) ? "pf-highlight" : "") + "'><td>" + row.turn + "</td><td>" + (native ? row.nativeTaxRate : row.colonistTaxRate) + "%</td>";
					preview += "<td>" + signed(native ? row.nativeHappyChange : row.colonistHappyChange) + "</td><td class='" + happinessClass(happy) + "'>" + happy + "</td><td>" + row.megacredits + "</td></tr>";
				}
				preview += "</tbody><tfoot><tr><td class='pf-left' colspan='4'>Credits produced</td><td>" + totalMc + " MC</td></tr></tfoot></table></div>";
				preview += "<p class='pf-note'>Sets the rate on the " + result.eventTurns.length + " highlighted turn(s) where it changes. MC includes taxes from both colonists and natives.</p>";
				if (result.replacedEvents) {
					preview += "<p class='pf-warn'>Replaces the " + group + " rate on " + result.replacedEvents + " existing tax event(s) between turns " + from + " and " + to + ".</p>";
				}
			}
			modal.body.find("[data-d='preview']").html(preview);
			return message;
		};
		const save = () => {
			const r = bulkTaxPlan(planet, plan);
			store.replaceTaxTurns(planet.id, r.affectedTurns, r.records);
		};
		const modal = formDialog("Bulk Tax: " + planet.name, 560, html, () => update(), save);
		const f = fields(modal.body);
		modal.body.find("[data-method='0']").prop("checked", true);
		modal.body.find("[data-group='" + (hasNatives ? "native" : "colonist") + "']").prop("checked", true);
		f.set("fromTurn", defaultOrderTurn(planet));
		f.set("toTurn", turnNow + settings.get("turnsToForecast"));
		modal.refresh();
	}

	// =============================================================================================
	// Dashboard: deficits, starbases, ship orders and storage
	// =============================================================================================

	const DASH_VIEWS = [
		{ id: "deficits", label: "Deficits", icon: "triangle-exclamation" },
		{ id: "starbases", label: "Starbases", icon: "satellite" },
		{ id: "ships", label: "Ship Orders", icon: "shuttle-space" },
		{ id: "friendly", label: "Friendly Requests", icon: "handshake" },
		{ id: "storage", label: "Storage", icon: "database" },
	];

	/** Font Awesome icon of the Forecast dashboard menu item. */
	const FORECAST_ICON = "chart-line";

	/**
	 * Adds "Forecast" to the left dashboard menu, in the group of planets, starships and starbases.
	 * It is built with the client's own menu item, so it has the same icon, arrow and hover as the
	 * items around it. Safe to call again: the client rebuilds that group when its counts change.
	 */
	function addDashboardMenu() {
		$("#PlanetForecastMenuItem").remove();
		const open = () => {
			if (vgap.titleback) {
				vgap.titleback.show();
			}
			showDashboard(ui.dashView || "deficits");
		};
		const summary = $("#SummaryLeft");
		if (summary.length && $("#DashboardMenu .dashboard-link").length && vgap.dash && vgap.dash.addLeftMenuItem) {
			vgap.dash.addLeftMenuItem("Forecast", open, summary, FORECAST_ICON);
			summary.children("li").last().attr("id", "PlanetForecastMenuItem");
			return;
		}
		// Older dashboard menu: plain text items.
		const menu = summary.length ? summary : $("#DashboardMenu").children().eq(2);
		if (menu.length) {
			$("<li id='PlanetForecastMenuItem'>Forecast »</li>").tclick(open).appendTo(menu);
		}
	}

	/** The client rebuilds the planets/starships/starbases menu group when its counts change, dropping the item: add it back each time. */
	function watchDashboardMenu() {
		if (typeof vgapDashboard === "undefined" || !vgapDashboard.prototype.updateSummaryCounts || vgapDashboard.prototype.pfWatched) {
			return;
		}
		const updateSummaryCounts = vgapDashboard.prototype.updateSummaryCounts;
		vgapDashboard.prototype.pfWatched = true;
		vgapDashboard.prototype.updateSummaryCounts = function () {
			const result = updateSummaryCounts.apply(this, arguments);
			if ($("#DashboardMenu").length) {
				addDashboardMenu();
			}
			return result;
		};
	}

	/**
	 * Shows a plugin dashboard view: on the dashboard, below the view tabs like the client's own
	 * pages, or in the mobile style UI (which has no dashboard) as a full-screen page opened from the
	 * map menu.
	 */
	function showDashboard(view) {
		ensureLoaded();
		ui.dashView = view;
		if (ui.isNewUI()) {
			const content = dashboardContent(view);
			if (ui.overlayOpen() && ui.overlay.kind === "dash") {
				ui.overlay.inner.empty().append(content);
				ui.reflowOverlay();
			} else {
				ui.showOverlay("dash", "Forecast", (inner) => inner.append(content));
			}
			return;
		}
		vgap.playSound("button");
		vgap.closeSecond();
		vgap.dash.content.empty();
		const content = dashboardContent(view).appendTo(vgap.dash.content);
		content.find(".pf-dash").addClass("DashPane").css("height", $("#DashboardContent").height() - 70 + "px");
	}

	/** A dashboard view: the view tabs, then the view itself in a scrolling pane. */
	function dashboardContent(view) {
		const root = $("<div></div>");
		root.append(viewTabs("Forecast views", DASH_VIEWS, view, (id) => showDashboard(id)));
		const pane = $("<div class='pf-dash'></div>").appendTo(root);
		const body = $("<div></div>").appendTo(pane);
		if (!isLatestTurn() && view !== "storage") {
			body.append(olderTurnNote());
			return root;
		}
		if (view === "deficits") {
			dashDeficits(body);
		} else if (view === "starbases") {
			dashStarbases(body);
		} else if (view === "ships") {
			dashShipOrders(body);
		} else if (view === "friendly") {
			dashFriendlyRequests(body);
		} else {
			dashStorage(body);
		}
		bindOrderActions(body);
		return root;
	}

	/** Every planet with orders whose forecast runs short, at the first turn it does. */
	function dashDeficits(body) {
		const result = planetDeficits();
		let html = "";
		if (!result.deficits.length) {
			html += "<p class='pf-note'>None of the " + result.checked + " planet(s) with orders from turn " + currentTurn() + " on run a deficit.</p>";
		} else {
			html += "<p class='pf-note'>The first turn each planet's planned orders need more than it has on hand, and how much is missing that turn.</p>";
			html += "<table class='pf-table'><thead><tr><th>Turn</th><th class='pf-left'>Planet</th><th class='pf-left'>Orders that turn</th>" + RESOURCES.map((r) => "<th>" + r.label + "</th>").join("") + "</tr></thead><tbody>";
			for (const d of result.deficits) {
				html += "<tr><td>" + d.turn + "</td><td class='pf-left'>" + esc(d.planetName) + " <span class='pf-note'>#" + d.planetId + "</span></td><td class='pf-left pf-wrap'>" + esc(d.build) + "</td>";
				html += RESOURCES.map((r) => "<td class='pf-negcell'>" + (d.missing[r.key] > 0 ? "-" + d.missing[r.key] : "") + "</td>").join("") + "</tr>";
			}
			html += "</tbody></table>";
		}
		body.html(html);
	}

	/** The player's starbases and planets given starbase orders, with what each has planned. */
	function dashStarbases(body) {
		const summaries = starbaseSummaries();
		let html = "";
		if (!summaries.length) {
			html += "<p class='pf-note'>You have no starbases and none are planned.</p>";
		} else {
			html += "<table class='pf-table'><thead><tr><th class='pf-left'>Planet</th><th class='pf-left'>Status</th><th class='pf-left'>Tech</th><th class='pf-left'>Turn " + currentTurn() + "</th><th class='pf-left'>Next orders</th></tr></thead><tbody>";
			for (const sb of summaries) {
				html += "<tr><td class='pf-left'>" + esc(sb.planetName) + " <span class='pf-note'>#" + sb.planetId + "</span></td><td class='pf-left'>" + esc(sb.status) + "</td><td class='pf-left'>" + esc(sb.tech) + "</td>";
				html += "<td class='pf-left pf-wrap'>" + (sb.thisTurn ? esc(sb.thisTurn) : "<span class='pf-note'>Nothing planned</span>") + "</td>";
				html += "<td class='pf-left pf-wrap'>" + (sb.next ? "<span class='pf-note'>T" + sb.next.turn + ":</span> " + esc(sb.next.orders) : "") + "</td></tr>";
			}
			html += "</tbody></table>";
		}
		body.html(html);
	}

	/** Every ship with planned transfers, with its transfers, flagging turns at more than one planet. */
	function dashShipOrders(body) {
		const shipIds = Array.from(
			new Set(
				store
					.orders()
					.filter((o) => o.turn >= currentTurn() && (o.type === OrderType.ShipTransfer || o.type === OrderType.ShipToShip))
					.flatMap((o) => (o.type === OrderType.ShipToShip ? [o.shipId, o.fromShipId] : [o.shipId]))
					// Transfers set in the client to another player's ship, and planned alchemy.
					.concat(inGameShipTransfers(null).flatMap((o) => [o.shipId, o.fromShipId]))
					.concat(store.orders().filter((o) => o.type === OrderType.Alchemy && (o.toTurn != null ? o.toTurn : o.turn) >= currentTurn()).map((o) => o.shipId))
			)
		).sort((a, b) => a - b);
		let html = "";
		if (!shipIds.length) {
			html += "<p class='pf-note'>No ship transfers are planned from turn " + currentTurn() + " on.</p>";
		} else {
			html += "<p class='pf-note'>Amounts are the ship's view: positive is loaded onto the ship, negative is dropped off. Rows in red are turns where the ship has transfers at more than one planet. Rows shaded red are transfers the ship can't reach in time or that its course leaves in deep space.</p>";
			html += "<table class='pf-table'><thead><tr><th></th><th class='pf-left'>Ship</th><th>Turn</th><th class='pf-left'>Planet or ship</th>" + CARGO.map((c) => "<th>" + c.label + "</th>").join("") + "</tr></thead><tbody>";
			for (const shipId of shipIds) {
				const ship = findShip(shipId);
				for (const r of shipOrderRows(shipId)) {
					const tip = [r.ignored, r.location, r.note].filter((t) => !!t).join("\n");
					html += "<tr class='" + (r.ignored ? "pf-ignored" : r.conflict ? "pf-conflict" : "") + (r.location ? " pf-short" : "") + "' title='" + esc(tip) + "'><td class='pf-left'>" + (r.order ? orderActionsHtml(r.order) : "") + "</td>";
					html += "<td class='pf-left'>" + esc(ship ? ship.name : "Ship") + " <span class='pf-note'>#" + shipId + "</span></td>";
					html += "<td>" + r.turn + (r.atTurnEnd ? " end" : "") + "</td><td class='pf-left'>" + esc(r.place) + " <span class='pf-note'>" + esc(r.placeNote) + "</span></td>";
					html += CARGO.map((c) => "<td>" + signedOrBlank(r[c.key]) + "</td>").join("") + "</tr>";
				}
			}
			html += "</tbody></table>";
		}
		body.html(html);
	}

	/** "Freighter (S12)", with the owner when it isn't the player. */
	function shipLabel(id) {
		const ship = findShip(id);
		const owner = ship && ship.ownerid !== playerId() ? ", " + playerLabel(ship.ownerid) : "";
		return (ship ? ship.name : "Ship") + " (S" + id + owner + ")";
	}

	/** "S12", a ship's id as the Friendly Requests transfers show it. */
	function shipRef(id) {
		return "S" + id;
	}

	/** "P12", a planet's id as the Friendly Requests transfers show it. */
	function planetRef(id) {
		return "P" + id;
	}

	/** "Earth (#12)", with the owner when it isn't the player. */
	function planetLabel(id) {
		const planet = findPlanet(id);
		const owner = planet && planet.ownerid > 0 && planet.ownerid !== playerId() ? ", " + playerLabel(planet.ownerid) : "";
		return (planet ? planet.name : "Planet") + " (#" + id + owner + ")";
	}

	/**
	 * Why a planned transfer of this turn, for Friendly Requests, can't be completed, or "":
	 *  - the ship can't reach the planet, or its course leaves it in deep space (transferLocationProblem);
	 *  - a ship to ship transfer's ships aren't both in the turn, or aren't at the same place;
	 *  - after it, a ship whose cargo can be seen carries less than nothing, more than its hold,
	 *    more fuel than its tank or more than the most megacredits a ship holds.
	 */
	function plannedTransferProblem(order) {
		const reasons = [];
		const location = transferLocationProblem(order);
		if (location) {
			reasons.push(location);
		}
		const ids = order.type === OrderType.ShipToShip ? [order.fromShipId, order.shipId] : [order.shipId];
		if (order.type === OrderType.ShipToShip) {
			const a = findShip(order.fromShipId);
			const b = findShip(order.shipId);
			if (!a || !b) {
				reasons.push("Ship S" + (!a ? order.fromShipId : order.shipId) + " is not in this turn.");
			} else if (order.turn === currentTurn() && (a.x !== b.x || a.y !== b.y)) {
				reasons.push("S" + a.id + " and S" + b.id + " are not at the same place this turn.");
			}
		}
		for (const id of ids) {
			const ship = findShip(id);
			if (!ship || !cargoSeenFor(ship.ownerid)) {
				continue;
			}
			const hull = findHull(ship.hullid);
			const e = shipCargoTimeline(ship, id, null, null).find((x) => x.kind === "transfer" && x.order.id === order.id);
			if (!e || e.ignored) {
				continue;
			}
			const after = e.after;
			const short = CARGO.filter((c) => after[c.key] < 0).map((c) => -after[c.key] + " " + c.label);
			if (short.length) {
				reasons.push("S" + id + " doesn't carry enough for this transfer: " + short.join(", ") + " short.");
			}
			const weight = after.duranium + after.tritanium + after.molybdenum + after.supplies + after.clans + shipAmmo(ship);
			if (hull && weight > hull.cargo) {
				reasons.push("S" + id + " would carry " + weight + " kt, more than its " + hull.cargo + " kt hold.");
			}
			if (hull && after.neutronium > hull.fueltank) {
				reasons.push("S" + id + " would carry " + after.neutronium + " fuel, more than its " + hull.fueltank + " fuel tank.");
			}
			if (after.megacredits > MAX_SHIP_MEGACREDITS) {
				reasons.push("S" + id + " would carry " + after.megacredits + " MC, more than the " + MAX_SHIP_MEGACREDITS + " MC a ship holds.");
			}
		}
		return reasons.join(" ");
	}

	/** A player's name and race. */
	function playerLabel(id) {
		const player = findPlayer(id);
		const race = player && vgap.getRace ? vgap.getRace(player.raceid) : null;
		return (player && player.username ? player.username : "Player " + id) + (race ? " (" + race.shortname + ")" : "");
	}

	/**
	 * This turn's transfers between the player and other players, and between other players' ships
	 * and planets that the player has planned, grouped by the other player: { ownerId, transfers,
	 * builds, moves }. `builds` are the clones and Super Refits planned for this turn at that
	 * player's starbases or of that player's ships. A transfer is { from, to, cargo (positive amounts), source ("Set in client" or
	 * "Planned"), order, note }; a mixed transfer (some cargo each way) is split in two. Ships given
	 * away with gsX are listed too. Each group also gets the movement plans for that player's ships.
	 * Only players with at least one transfer this turn, or a clone or refit, are listed, ordered by
	 * player id.
	 */
	function friendlyRequests() {
		const turn = currentTurn();
		const groups = new Map();
		const group = (ownerId) => {
			if (!groups.has(ownerId)) {
				groups.set(ownerId, { ownerId: ownerId, transfers: [], gifts: [], builds: [], moves: [] });
			}
			return groups.get(ownerId);
		};
		const foreignOwners = (...things) =>
			Array.from(new Set(things.filter((t) => t && t.ownerid > 0 && t.ownerid !== playerId()).map((t) => t.ownerid)));
		const add = (owners, transfer) => {
			if (CARGO.some((c) => transfer.cargo[c.key] > 0)) {
				for (const id of owners) {
					group(id).transfers.push(transfer);
				}
			}
		};
		// Splits a cargo of signed amounts into what goes one way (positive) and the other (negative).
		const split = (cargo, sign) => {
			const part = emptyCargo();
			for (const c of CARGO) {
				part[c.key] = Math.max(0, sign * ((cargo && cargo[c.key]) || 0));
			}
			return part;
		};

		// Set in the client: cargo to another player's ship or planet.
		for (const s of vgap.ships.filter((x) => x.ownerid === playerId())) {
			if (s.transfertargettype !== TRANSFER_TO_SHIP && s.transfertargettype !== 1) {
				continue;
			}
			const toShip = s.transfertargettype === TRANSFER_TO_SHIP;
			const target = toShip ? findShip(s.transfertargetid) : findPlanet(s.transfertargetid);
			const cargo = {
				neutronium: s.transferneutronium, duranium: s.transferduranium, tritanium: s.transfertritanium, molybdenum: s.transfermolybdenum,
				supplies: s.transfersupplies, megacredits: s.transfermegacredits, clans: s.transferclans,
			};
			add(foreignOwners(target), {
				from: shipRef(s.id),
				to: toShip ? shipRef(s.transfertargetid) : planetRef(s.transfertargetid),
				cargo: split(cargo, 1),
				source: "Set in client",
				order: null,
				note: "",
			});
		}

		// Planned for this turn, where another player's ship or planet takes part.
		for (const o of store.orders().filter((x) => x.turn === turn)) {
			if (o.type === OrderType.ShipTransfer) {
				const ship = findShip(o.shipId);
				const planet = findPlanet(o.planetId);
				const owners = foreignOwners(ship, planet);
				if (!owners.length || (planet && ignoredReason(toTransfer(o), planet))) {
					continue;
				}
				const when = o.atTurnEnd ? "Planned, turn end" : "Planned";
				const note = plannedTransferProblem(o);
				add(owners, { from: shipRef(o.shipId), to: planetRef(o.planetId), cargo: split(o.cargo, 1), source: when, order: o, note: note });
				add(owners, { from: planetRef(o.planetId), to: shipRef(o.shipId), cargo: split(o.cargo, -1), source: when, order: o, note: note });
			} else if (o.type === OrderType.ShipToShip) {
				const owners = foreignOwners(findShip(o.shipId), findShip(o.fromShipId));
				if (!owners.length) {
					continue;
				}
				const when = o.atTurnEnd ? "Planned, turn end" : "Planned";
				const note = plannedTransferProblem(o);
				add(owners, { from: shipRef(o.fromShipId), to: shipRef(o.shipId), cargo: split(o.cargo, 1), source: when, order: o, note: note });
				add(owners, { from: shipRef(o.shipId), to: shipRef(o.fromShipId), cargo: split(o.cargo, -1), source: when, order: o, note: note });
			}
		}

		// Ships the player gives away with gsX.
		for (const s of vgap.ships.filter((x) => x.ownerid === playerId())) {
			const to = vgap.players.find((p) => p.id !== playerId() && isGiveCode(s, p.id));
			if (to) {
				const problem = giveShipProblem(s, to.id);
				group(to.id).gifts.push({
					shipId: s.id,
					from: playerLabel(playerId()),
					to: playerLabel(to.id),
					note: problem ? "The gsX won't go through: " + problem + "." : "",
				});
			}
		}

		// Clones and Super Refits planned for this turn at another player's starbase, or of another
		// player's ship, with why each can't be carried out (see shipBuildProblems).
		const problemsByPlanet = new Map();
		const buildOrders = store
			.orders()
			.filter((o) => o.turn === turn && (o.type === OrderType.Clone || o.type === OrderType.Refit))
			.sort((a, b) => a.id - b.id);
		for (const o of buildOrders) {
			const planet = findPlanet(o.planetId);
			const owners = foreignOwners(planet, o.shipId > 0 ? findShip(o.shipId) : null);
			if (!owners.length) {
				continue;
			}
			if (planet && !problemsByPlanet.has(planet.id)) {
				problemsByPlanet.set(planet.id, shipBuildProblems(planet));
			}
			const ship = o.shipId > 0 ? findShip(o.shipId) : null;
			const request = {
				order: o,
				type: ORDER_TYPE_NAMES[o.type],
				shipId: o.shipId > 0 ? o.shipId : "",
				ship: ship ? ship.name : o.shipName || "",
				at: planet ? planet.name + " (#" + planet.id + ")" : "Planet #" + o.planetId,
				// The Refit / Clones table says "Torps" for torp tubes, to keep its Details short.
				detail: (o.type === OrderType.Refit ? refitDescription(o) || "Build stock" : cloneDescription(o)).replace(/\bTorp tubes\b/g, "Torps").replace(/\bTorp tube\b/g, "Torp"),
				note: (planet && problemsByPlanet.get(planet.id).get(o.id)) || "",
			};
			for (const id of owners) {
				group(id).builds.push(request);
			}
		}

		// Planned movement of the listed players' ships.
		for (const plan of store.movePlans()) {
			const ship = findShip(plan.shipId);
			if (ship && groups.has(ship.ownerid)) {
				groups.get(ship.ownerid).moves.push({ ship: ship, plan: plan, steps: courseSteps(ship, turn + MAX_PLANNED_TURNS, true) || [] });
			}
		}
		return Array.from(groups.values()).sort((a, b) => a.ownerId - b.ownerId);
	}

	/**
	 * Friendly Requests: per other player, this turn's transfers to and from them (set in the client
	 * or planned), ships given to them, and the movement planned for their ships, to agree with them.
	 */
	function dashFriendlyRequests(body) {
		const groups = friendlyRequests();
		let html = "";
		if (!groups.length) {
			html += "<p class='pf-note'>No transfers, clones or Super Refits with other players this turn (turn " + currentTurn() + ").</p>";
			body.html(html);
			return;
		}
		html += "<p class='pf-note'>This turn's transfers with each other player: cargo set in the client to go to their ships or planets, transfers planned for this turn with their ships or planets, and ships given to them with gsX (in Transfer Ship). " +
			"This turn's clones and Super Refits at their starbases, or of their ships, are listed next, then the movement you have planned for their ships. Rows shaded red can't be completed; hover for why. " +
			"Each table shows 10 rows and scrolls past that. Copy puts a whole table on the clipboard, tab separated, to paste into a message or a spreadsheet.</p>";
		for (const g of groups) {
			html += "<div class='pf-section'>" + esc(playerLabel(g.ownerId)) + "</div>";
			if (g.transfers.length) {
				let table = "<table class='pf-table pf-fit'><thead><tr><th class='pf-left'>From</th><th class='pf-left'>To</th>" + CARGO.map((c) => "<th>" + c.label + "</th>").join("") + "</tr></thead><tbody>";
				for (const t of g.transfers) {
					table += "<tr class='" + (t.note ? "pf-short" : "") + "' title='" + esc(t.note) + "'>";
					table += "<td class='pf-left'>" + esc(t.from) + "</td><td class='pf-left'>" + esc(t.to) + "</td>";
					table += CARGO.map((c) => "<td>" + (t.cargo[c.key] || "") + "</td>").join("") + "</tr>";
				}
				html += copyableTableHtml("Ship Orders", table + "</tbody></table>");
			}
			if (g.gifts.length) {
				let table = "<table class='pf-table'><thead><tr><th>Ship ID</th><th class='pf-left'>From</th><th class='pf-left'>To</th></tr></thead><tbody>";
				for (const t of g.gifts) {
					table += "<tr class='" + (t.note ? "pf-short" : "") + "' title='" + esc(t.note) + "'><td>" + shipRef(t.shipId) + "</td>";
					table += "<td class='pf-left'>" + esc(t.from) + "</td><td class='pf-left'>" + esc(t.to) + "</td></tr>";
				}
				html += copyableTableHtml("Transfer Ship", table + "</tbody></table>");
			}
			if (g.builds.length) {
				let table = "<table class='pf-table pf-fit'><thead><tr><th class='pf-nocopy'></th><th class='pf-left'>Request</th><th class='pf-left'>Ship ID</th><th class='pf-left'>Ship</th><th class='pf-left'>At</th><th class='pf-left'>Details</th></tr></thead><tbody>";
				for (const b of g.builds) {
					table += "<tr class='" + (b.note ? "pf-short" : "") + "' title='" + esc(b.note) + "'><td class='pf-left pf-nocopy'>" + orderActionsHtml(b.order) + "</td>";
					table += "<td class='pf-left'>" + esc(b.type) + "</td><td class='pf-left'>" + b.shipId + "</td><td class='pf-left'>" + esc(b.ship) + "</td><td class='pf-left'>" + esc(b.at) + "</td>";
					table += "<td class='pf-left pf-wrap'>" + esc(b.detail) + "</td></tr>";
				}
				html += copyableTableHtml("Refit / Clones", table + "</tbody></table>");
				// The parts each planet's starbase needs to refit the ships, by planet and part.
				const needed = new Map();
				for (const b of g.builds.filter((x) => x.order.type === OrderType.Refit)) {
					for (const p of refitPartsNeeded(b.order)) {
						const key = b.order.planetId + "|" + p.kind + "|" + p.partId;
						const entry = needed.get(key) || { planetId: b.order.planetId, kind: p.kind, partId: p.partId, count: 0 };
						entry.count += p.count;
						needed.set(key, entry);
					}
				}
				if (needed.size) {
					const rows = Array.from(needed.values()).sort((x, y) => x.planetId - y.planetId || x.kind.localeCompare(y.kind) || x.partId - y.partId);
					let stock = "<table class='pf-table pf-fit'><thead><tr><th class='pf-left'>Planet ID</th><th class='pf-left'>Type</th><th class='pf-left'>Quantity</th></tr></thead><tbody>";
					for (const r of rows) {
						const part = stockParts(r.kind).find((x) => x.id === r.partId);
						stock += "<tr><td class='pf-left'>" + r.planetId + "</td><td class='pf-left'>" + esc(STOCK_LABELS[r.kind] + ": " + (part ? part.name : "?")) + "</td><td class='pf-left'>" + r.count + "</td></tr>";
					}
					html += copyableTableHtml("Refit Stock by Planet", stock + "</tbody></table>");
				}
			}
			if (g.moves.length) {
				let table = "<table class='pf-table'><thead><tr><th class='pf-left'>Ship</th><th>Warp</th><th class='pf-left'>Course</th><th class='pf-left'>Arrives</th></tr></thead><tbody>";
				for (const m of g.moves) {
					const wps = m.plan.waypoints || [];
					const last = m.steps.length ? m.steps[m.steps.length - 1] : null;
					const fuel = plannedFuel(m.ship, m.steps);
					const note = fuel && fuel.runsOut
						? "The ship runs out of fuel on the way to turn " + fuel.runsOut.turn + ": the course burns " + fuel.total + " fuel, and the ship can carry at most " + fuel.maxFuel + "."
						: "";
					table += "<tr class='" + (note ? "pf-short" : "") + "' title='" + esc(note) + "'><td class='pf-left'>" + esc(shipLabel(m.ship.id)) + "</td><td>" + m.plan.warp + "</td>";
					table += "<td class='pf-left pf-wrap'>" + (wps.length ? wps.map((wp) => esc(wp.x + ", " + wp.y + " " + placeName(wp.x, wp.y))).join(" → ") : "<span class='pf-note'>Stays put</span>") + "</td>";
					table += "<td class='pf-left'>" + (last ? "Turn " + last.turn + " at " + esc(placeName(last.x, last.y)) : "") + "</td></tr>";
				}
				html += copyableTableHtml("Planned Movement", table + "</tbody></table>");
			}
		}
		body.html(html);
		// Each table shows 10 rows and scrolls the rest; the page itself scrolls through the players.
		limitTurnRows(body, FRIENDLY_ROWS_SHOWN);
		body.on("click", "[data-copytable]", function () {
			const button = $(this);
			copyText(tableToTsv(button.closest("[data-copywrap]").find("table").first()), (ok) => {
				button.text(ok ? "Copied" : "Copy failed");
				setTimeout(() => button.text("Copy"), 1500);
			});
		});
	}

	/** Rows a Friendly Requests table shows before the rest scroll. */
	const FRIENDLY_ROWS_SHOWN = 10;

	/**
	 * A table under its title, with a Copy button beside the title (see tableToTsv). The table
	 * scrolls under its header once it has more rows than limitTurnRows lets it show.
	 */
	function copyableTableHtml(title, tableHtml) {
		return "<div data-copywrap><div class='pf-copy-bar'><span class='pf-table-title'>" + esc(title) + "</span>" +
			"<button type='button' class='pf-button' data-copytable title='Copy this table to the clipboard, tab separated'>Copy</button></div>" +
			"<div class='pf-turn-scroll'>" + tableHtml + "</div></div>";
	}

	/**
	 * A table as tab separated text, one line per row, header first. Cells marked pf-nocopy (the
	 * edit and delete links) are left out; tabs and line breaks inside a cell become spaces.
	 */
	function tableToTsv(table) {
		return table
			.find("tr")
			.toArray()
			.map((tr) =>
				$(tr)
					.children("th, td")
					.not(".pf-nocopy")
					.toArray()
					.map((cell) => String(cell.textContent || "").replace(/\s+/g, " ").trim())
					.join("\t")
			)
			.join("\n");
	}

	/** Puts text on the clipboard; `done(ok)` is called once it is there or has failed. */
	function copyText(text, done) {
		const fallback = () => {
			const area = $("<textarea></textarea>").val(text).css({ position: "fixed", top: "-1000px", left: "0" }).appendTo("body");
			area[0].select();
			let ok = false;
			try {
				ok = document.execCommand("copy");
			} catch (e) {
				ok = false;
			}
			area.remove();
			done(ok);
		};
		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(text).then(() => done(true), fallback);
		} else {
			fallback();
		}
	}

	/** Every game and player slot with plans in browser storage, with a way to delete them. */
	function dashStorage(body) {
		const entries = store.entries();
		let html = "";
		html += "<p class='pf-note'>Plans are kept in your browser's local storage, one entry per game and player slot. They are not shared between browsers or between subdomains such as mobile.planets.nu and planets.nu. " +
			"Orders and tax events for turns that have passed are removed whenever you load the game. Delete the plans of games that have ended to free space.</p>";
		if (!entries.length) {
			html += "<p class='pf-note'>No plans are stored.</p>";
		} else {
			let totalSize = 0;
			html += "<table class='pf-table'><thead><tr><th>Game</th><th class='pf-left'>Name</th><th>Slot</th><th class='pf-left'>Player</th><th class='pf-left'>Race</th><th>Turn</th><th>Orders</th><th>Tax turns</th><th>Size</th><th></th></tr></thead><tbody>";
			for (const e of entries) {
				totalSize += e.size;
				const current = e.key === store.key;
				html += "<tr class='" + (current ? "pf-highlight" : "") + "'><td>" + e.gameId + "</td><td class='pf-left'>" + esc(e.gameName) + (current ? " <span class='pf-note'>(this game)</span>" : "") + "</td>";
				html += "<td>" + e.slot + "</td><td class='pf-left'>" + esc(e.playerName) + "</td><td class='pf-left'>" + esc(e.raceName) + "</td><td>" + esc(e.turn) + "</td>";
				html += "<td>" + e.orders + "</td><td>" + e.taxTurns + "</td><td>" + formatSize(e.size) + "</td>";
				html += "<td><span class='pf-actions'><button type='button' class='pf-button' data-export='" + esc(e.key) + "' title='Save this game&#39;s plans to a file'>Export</button>";
				html += "<button type='button' class='pf-button' data-remove='" + esc(e.key) + "'>Delete</button></span></td></tr>";
			}
			html += "</tbody><tfoot><tr><td class='pf-left' colspan='8'>Total</td><td>" + formatSize(totalSize) + "</td>";
			html += "<td><button type='button' class='pf-button' data-removeall>Delete All</button></td></tr></tfoot></table>";
		}
		html += "<div class='pf-row'><button type='button' class='pf-button pf-primary' data-import>Import plans…</button>";
		html += "<span class='pf-note'>Loads a file saved with Export. The plans go back to the game and player slot they were exported from, replacing any plans stored for it.</span>";
		html += "<input type='file' accept='.json,application/json' data-importfile style='display:none'></div>";
		body.html(html);
		body.on("click", "[data-export]", function () {
			exportEntry($(this).attr("data-export"));
		});
		body.on("click", "[data-import]", () => body.find("[data-importfile]").val("").trigger("click"));
		body.on("change", "[data-importfile]", function () {
			const file = this.files && this.files[0];
			if (file) {
				importFile(file);
			}
		});
		body.on("click", "[data-remove]", function () {
			const entry = entries.find((e) => e.key === $(this).attr("data-remove"));
			if (entry && confirm("Delete the plans for game " + entry.gameId + " (" + entry.gameName + "), slot " + entry.slot + "? This can't be undone.")) {
				store.removeEntry(entry.key);
				ui.refresh();
			}
		});
		body.on("click", "[data-removeall]", () => {
			if (confirm("Delete the plans for every game? This can't be undone.")) {
				for (const e of entries) {
					store.removeEntry(e.key);
				}
				ui.refresh();
			}
		});
	}

	/**
	 * New UI: adds a Forecast tool to the map menu, which opens the dashboard views (the new UI has
	 * no dashboard). The menu is built with the map, so this is tried whenever the map may be ready.
	 */
	function addNewUIMapTool() {
		if (!ui.isNewUI() || typeof commonui === "undefined" || !commonui.mobiletools || commonui.mobiletools.find(".pf-maptool").length) {
			return;
		}
		commonui.addMapTool(
			"Forecast",
			"fa-chart-line pf-maptool",
			() => {
				// Close the menu and any open screen, as the client's own full-screen tools do.
				$("#MapToolsMobile .MapToolsMobileSet").hide();
				if (commonui.showAssistantIfAside) {
					commonui.showAssistantIfAside();
				}
				vgap.map.deselect();
				showDashboard(ui.dashView || "deficits");
			},
			commonui.mobiletools
		);
	}

	/** The file format Export writes and Import reads: one game and player slot's plans. */
	const EXPORT_FORMAT = "PlanetForecastPlugin.plans";

	/** Downloads one stored game's plans as a JSON file. */
	function exportEntry(key) {
		const match = /^PlanetForecastPlugin\.(\d+)\.(\d+)$/.exec(key || "");
		const raw = localStorage.getItem(key);
		if (!match || !raw) {
			alert("There are no plans stored for that game.");
			return;
		}
		let data;
		try {
			data = JSON.parse(raw);
		} catch (e) {
			alert("The plans stored for that game can't be read, so they can't be exported.");
			return;
		}
		const file = { format: EXPORT_FORMAT, version: STORAGE_VERSION, gameId: Number(match[1]), slot: Number(match[2]), exported: new Date().toISOString(), data: data };
		const blob = new Blob([JSON.stringify(file, null, 1)], { type: "application/json" });
		const url = URL.createObjectURL(blob);
		const name = String(data.gameName || "game").replace(/[^\w-]+/g, "_");
		const link = $("<a></a>").attr({ href: url, download: "forecast-" + match[1] + "-" + match[2] + "-" + name + "-turn" + (data.turn || "") + ".json" }).appendTo("body");
		link[0].click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	/**
	 * Reads a file saved with Export and stores its plans under the game and player slot they came
	 * from, after confirming, replacing what is stored there. When that is the loaded game, its plans
	 * are reloaded (and orders for turns that have passed dropped).
	 */
	function importFile(file) {
		const reader = new FileReader();
		reader.onload = () => {
			let parsed = null;
			try {
				parsed = JSON.parse(String(reader.result || ""));
			} catch (e) {
				parsed = null;
			}
			const valid =
				parsed && parsed.format === EXPORT_FORMAT && parsed.gameId > 0 && parsed.slot >= 0 &&
				parsed.data && Array.isArray(parsed.data.orders) && (parsed.data.taxTurns == null || Array.isArray(parsed.data.taxTurns));
			if (!valid) {
				alert("That file isn't a Forecast plans export.");
				return;
			}
			const key = STORAGE_PREFIX + parsed.gameId + "." + parsed.slot;
			const data = parsed.data;
			const existing = localStorage.getItem(key);
			const message =
				"Import " + data.orders.length + " order(s) and " + (data.taxTurns || []).length + " tax turn(s) for game " + parsed.gameId +
				(data.gameName ? " (" + data.gameName + ")" : "") + ", slot " + parsed.slot + (data.turn ? ", saved on turn " + data.turn : "") + "?" +
				(existing ? "\n\nThis replaces the plans already stored for that game and slot." : "");
			if (!confirm(message)) {
				return;
			}
			data.taxTurns = Array.isArray(data.taxTurns) ? data.taxTurns : [];
			// Ids must stay above every imported order's, so new orders never reuse one.
			data.nextId = Math.max(Number(data.nextId) || 1, data.orders.reduce((max, o) => Math.max(max, Number(o.id) || 0), 0) + 1);
			try {
				localStorage.setItem(key, JSON.stringify(data));
			} catch (e) {
				alert("The browser's local storage is full, so the plans could not be imported.\n\nDelete the plans of old games first.");
				return;
			}
			if (key === store.key) {
				store.load();
			}
			ui.refresh();
		};
		reader.onerror = () => alert("The file could not be read.");
		reader.readAsText(file);
	}

	function formatSize(bytes) {
		return bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + " MB" : (bytes / 1024).toFixed(1) + " KB";
	}

	// =============================================================================================
	// Plugin
	// =============================================================================================

	/** Loads the plans if the loaded game or player changed since they were last read. */
	function ensureLoaded() {
		if (store.key !== STORAGE_PREFIX + vgap.gameId + "." + playerId()) {
			store.load();
		} else {
			store.prune();
		}
	}

	/** Re-renders the panel when the client refreshes the screen it sits next to (e.g. after an order changes). */
	function watchScreen(screen, kind) {
		if (!screen || screen.pfWatched || typeof screen.refresh !== "function") {
			return;
		}
		screen.pfWatched = true;
		const refresh = screen.refresh;
		screen.refresh = function () {
			const result = refresh.apply(this, arguments);
			if (ui.subject && ui.subject.kind === kind) {
				// The client refreshes a screen while loading it, before the plugin hears which object
				// it shows; take the object from the screen so the view never belongs to the last one.
				const obj = kind === "ship" ? screen.ship : screen.planet;
				if (obj) {
					ui.subject = { kind: kind, id: obj.id };
				}
				// The client has just redrawn the Build Ship slot; fill it again at once so it doesn't flicker.
				if (kind === "starbase" && obj && !ui.isNewUI()) {
					showPlannedBuildInSpaceDock(obj);
				}
				ui.scheduleRefresh();
			}
			return result;
		};
	}

	/** Hides the panel with the client's side screen, and moves it aside when the client opens a side panel. */
	function watchClient() {
		if (vgap.pfWatched) {
			return;
		}
		vgap.pfWatched = true;
		const closeLeft = vgap.closeLeft;
		vgap.closeLeft = function () {
			ui.hide();
			return closeLeft.apply(this, arguments);
		};
		const showMore = vgap.showMore;
		vgap.showMore = function () {
			const result = showMore.apply(this, arguments);
			ui.position();
			return result;
		};
		const closeMore = vgap.closeMore;
		vgap.closeMore = function () {
			const result = closeMore.apply(this, arguments);
			// New UI: the plugin's full-screen page went with it.
			if (ui.overlay && !ui.overlayOpen()) {
				ui.overlay = null;
			}
			ui.position();
			return result;
		};
		$(window).on("resize", () => ui.position());
		// Other plugins can widen the side panel after it opens (the Ship Transfer Tracker's columns do),
		// so follow its size too.
		if (typeof ResizeObserver !== "undefined" && vgap.more && vgap.more[0]) {
			new ResizeObserver(() => ui.position()).observe(vgap.more[0]);
		}
	}

	const planetForecastPlugin = {
		version: plugin_version,
		store: store,

		/** A turn was loaded: the latest turn or an older one through the time machine. */
		processload: function () {
			addStyles();
			watchClient();
			watchMapClicks();
			watchDashboardMenu();
			ui.hide();
			ui.overlay = null;
			store.load();
			showQueueNotice(applyQueuedBuilds());
			addNewUIMapTool();
		},

		loadmap: function () {
			addNewUIMapTool();
		},

		loaddashboard: function () {
			addDashboardMenu();
		},

		/** After the client draws the map: the planned courses of other players' ships. */
		draw: function () {
			try {
				drawMovementPlans();
			} catch (e) {
				console.log("PlanetForecast: drawing planned courses failed.", e);
			}
		},

		showdashboard: function () {
			ui.render();
		},

		showmap: function () {
			addNewUIMapTool();
			if (ui.subject && vgap.lcOpen) {
				ui.render();
			}
		},

		loadplanet: function () {
			ensureLoaded();
			addNewUIMapTool();
			watchScreen(vgap.planetScreen, "planet");
			ui.show("planet", vgap.planetScreen.planet.id);
		},

		loadship: function () {
			ensureLoaded();
			addNewUIMapTool();
			watchScreen(vgap.shipScreen, "ship");
			ui.show("ship", vgap.shipScreen.ship.id);
		},

		loadstarbase: function () {
			ensureLoaded();
			addNewUIMapTool();
			watchScreen(vgap.starbaseScreen, "starbase");
			ui.show("starbase", vgap.starbaseScreen.planet.id);
		},
	};

	vgap.registerPlugin(planetForecastPlugin, PLUGIN);
} //wrapper for injection

var script = document.createElement("script");
script.type = "application/javascript";
script.textContent = "(" + wrapper + ")();";

document.body.appendChild(script);
document.body.removeChild(script);
