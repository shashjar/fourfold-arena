// Mock data for the interface demo (dev/ui.html), written from the roster and
// world documents. Nothing in the game imports this file.

import type { AbilityDef, FighterDef, IconId, Slot } from '../../sim/types';
import type { AwardsData, RoomInfo, RosterRow, SongbookData } from '../api';

type Move = [name: string, icon: IconId, cooldown: number, text: string, charges?: number];
type MoveSlot = Exclude<Slot, 'guard'>;

interface Sheet {
  id: string; name: string; title: string; school: string; faction: FighterDef['faction']; role: string;
  difficulty: number; maxHp: number; element: FighterDef['element']; colors: [number, number, number];
  quote: string; bio: string;
  moves: Record<MoveSlot, Move>;
  guard: [name: string, icon: IconId, text: string];
  passive: [name: string, text: string];
}

function build(s: Sheet): FighterDef {
  const abilities = {} as Record<MoveSlot, AbilityDef>;
  for (const slot of Object.keys(s.moves) as MoveSlot[]) {
    const [name, icon, cooldown, text, charges] = s.moves[slot];
    abilities[slot] = { id: `${s.id}.${slot}`, name, text, slot, icon, cooldown, charges, steps: [] };
  }
  return {
    id: s.id, name: s.name, title: s.title, school: s.school, faction: s.faction, role: s.role, difficulty: s.difficulty,
    quote: s.quote, bio: s.bio, element: s.element, colors: s.colors, maxHp: s.maxHp,
    abilities,
    guard: { name: s.guard[0], icon: s.guard[1], text: s.guard[2] },
    passive: { name: s.passive[0], text: s.passive[1] },
  };
}

export const DEMO_FIGHTERS: FighterDef[] = [
  build({
    id: 'ines', name: 'Ines Varga', title: 'the Ferrywoman', school: 'Tidecaller', faction: 'Concord', role: 'All-rounder',
    difficulty: 1, maxHp: 200, element: 'water', colors: [0x1f8a8a, 0xe0b43a, 0x1b2a49],
    quote: 'Everyone crosses eventually. Sit down.',
    bio: 'River pilot of thirty years. Ines reads a fight like a current: she never stops it, only steers it somewhere it would rather not go.',
    moves: {
      strike: ['Rope Lash', 'whip', 0, 'A three-lash water whip out to seven metres; the third lash leaves the target Soaked.'],
      heavy: ['Sluice', 'jet', 0, 'A charged piercing jet that shoves whatever it hits four metres back.'],
      signature: ['Tow Line', 'pull', 6, 'A tether that drags the first fighter it catches five metres towards her.'],
      tech1: ['Bow Wave', 'wave', 9, 'A wave runs along the ground and launches whoever it meets.'],
      tech2: ['Bail Out', 'heal', 14, 'Heals her and nearby allies over three seconds and douses Burning.'],
      mobility: ['Wake', 'dash', 8, 'Surfs ten metres on a crest of water.'],
      ultimate: ['Spring Tide', 'flood', 0, 'Floods a wide circle for seven seconds, Slowing and Soaking, then crashes to launch everyone in it.'],
    },
    guard: ['Slack Water', 'veil', 'Swallows projectiles from the front; half of what it drinks feeds the next Sluice.'],
    passive: ['Undertow', 'Deals 15% more to Soaked targets.'],
  }),
  build({
    id: 'oskar', name: 'Oskar Brandvold', title: 'the Icecutter', school: 'Tidecaller · ice', faction: 'Ashen Court', role: 'Trap controller',
    difficulty: 2, maxHp: 200, element: 'ice', colors: [0xbfe9f5, 0x3a4e63, 0xf2f2f2],
    quote: 'You\'re not an enemy. You\'re inventory.',
    bio: 'Foreman of the ice harvest. Oskar lays the ground first and fights second, and by then the footing is his.',
    moves: {
      strike: ['Chips', 'shard', 0, 'Quick ice shards that Chill; three in a row Freeze for a second.'],
      heavy: ['Block Drop', 'boulder', 0, 'A charged block of ice lobbed in an arc; it bursts and Chills where it lands.'],
      signature: ['Flash Freeze', 'cone', 8, 'A cone of cold that Freezes anyone already Soaked.'],
      tech1: ['Rink', 'sheet', 12, 'Lays an ice sheet for eight seconds: enemies slide, he speeds up.'],
      tech2: ['Cold Storage', 'wall', 12, 'Raises a wall of ice six metres wide for six seconds.'],
      mobility: ['Skate', 'glide', 8, 'Glides ten metres, leaving ice behind.'],
      ultimate: ['Deep Winter', 'snow', 0, 'An eight-second blizzard that Chills again and again and cuts sight to ten metres.'],
    },
    guard: ['Frost Shell', 'shield', 'Rooted in place, he takes far less damage and Chills anyone who strikes him.'],
    passive: ['Clean Break', 'Hits on Frozen targets deal 30% more and end the freeze.'],
  }),
  build({
    id: 'ottoline', name: 'Ottoline "Nan" Brask', title: 'the Keystone', school: 'Stonecaller', faction: 'Concord', role: 'Anchor',
    difficulty: 1, maxHp: 250, element: 'earth', colors: [0xb5651d, 0x7a7f85, 0xf0e2c0],
    quote: 'I laid this wall before you were born.',
    bio: 'Master mason, sixty-seven and unhurried. Nan does not chase anyone; she builds the place where the fight ends.',
    moves: {
      strike: ['Brick Fists', 'fist', 0, 'Two heavy punches in stone gauntlets at arm\'s length.'],
      heavy: ['Lintel', 'slab', 0, 'Drops a slab on a marked spot; fully charged it Roots.'],
      signature: ['Hod Toss', 'boulder', 4, 'An arcing boulder that knocks its target three metres back.'],
      tech1: ['Buttress', 'pillar', 8, 'A pillar erupts to launch an enemy, or to lift her four metres.'],
      tech2: ['Mortar Grip', 'pull', 11, 'A ground wave that Roots and drags the target four metres in.'],
      mobility: ['Shoulder Through', 'dash', 10, 'An eight-metre charge that smashes constructs.'],
      ultimate: ['Keystone Ring', 'ring', 0, 'Raises a ring of pillars for seven seconds; inside it she takes far less damage.'],
    },
    guard: ['Garden Wall', 'wall', 'Carries a sturdy stone wall in front of her at half speed.'],
    passive: ['Bedrock', 'Cannot be knocked back or Launched.'],
  }),
  build({
    id: 'idris', name: 'Idris Sabbagh', title: 'the Sifter', school: 'Stonecaller · sand', faction: 'Ashen Court', role: 'Ambusher',
    difficulty: 3, maxHp: 175, element: 'earth', colors: [0xd9b26f, 0x7b3f2a, 0x2f6f6b],
    quote: 'Everything\'s buried treasure. Even you.',
    bio: 'A tomb-broker with a ready grin. Idris blinds, vanishes and comes up behind whoever looked away.',
    moves: {
      strike: ['Grit', 'dart', 0, 'A four-dart flurry of hardened sand.'],
      heavy: ['Sandblast', 'cone', 0, 'A charged cone of sand that Blinds.'],
      signature: ['Sinkhole', 'pit', 9, 'Opens soft ground that Slows and grinds whoever stands in it.'],
      tech1: ['Dust Devil', 'cloud', 13, 'A cloud that Blinds everyone inside; he still sees outlines.'],
      tech2: ['Glass Knife', 'slice', 7, 'A lunge that hits harder from behind, or against the Blinded and Slowed.'],
      mobility: ['Burrow', 'burrow', 10, 'Travels underground for nearly two seconds and strikes on the way up.'],
      ultimate: ['Great Erg', 'storm', 0, 'Turns a huge circle to quicksand: enemies are Slowed and his Burrow returns in two seconds.'],
    },
    guard: ['Veil', 'veil', 'Halves projectile damage and Blinds anyone who strikes him up close.'],
    passive: ['Soft Step', 'Silent footsteps; hits from behind deal 20% more.'],
  }),
  build({
    id: 'teo', name: 'Teo Ferreira', title: 'the Lamplighter', school: 'Embercaller', faction: 'Concord', role: 'Rushdown',
    difficulty: 1, maxHp: 200, element: 'fire', colors: [0xff7a1a, 0x2b2b33, 0xffd866],
    quote: 'Lights on! Somebody\'s about to look stupid.',
    bio: 'Nineteen, quick and sure of it. Teo gets in close, keeps hitting, and burns brighter the longer nobody stops him.',
    moves: {
      strike: ['Wick Jabs', 'fist', 0, 'Jab, jab, hook, kick: short fire bolts, the last of which sets the target Burning.'],
      heavy: ['Flare Up', 'flame', 0, 'A charged uppercut of flame that launches.'],
      signature: ['Spark Kick', 'orb', 2.5, 'A fast fireball on a short cooldown.'],
      tech1: ['Chain Lighter', 'dash', 8, 'Dashes through an enemy and sets them Burning; holds two charges.', 2],
      tech2: ['Stoke', 'buff', 14, 'Five seconds of faster attacks, at the price of taking more damage.'],
      mobility: ['Jet Step', 'leap', 6, 'A nine-metre hop that also works in the air.'],
      ultimate: ['Lamplight Mile', 'lance', 0, 'For six seconds every punch throws a piercing lance of fire; he is Slowed when it ends.'],
    },
    guard: ['Snap Flare', 'spark', 'A snap of fire that destroys projectiles and burns attackers who stand too close.'],
    passive: ['Kindling', 'Each hit adds 4% damage, up to five stacks.'],
  }),
  build({
    id: 'honoria', name: 'Honoria Morcant', title: 'the Verdict', school: 'Embercaller · lightning', faction: 'Ashen Court', role: 'Artillery',
    difficulty: 3, maxHp: 175, element: 'lightning', colors: [0x6a1b2e, 0xf4e04d, 0xc0c5ce],
    quote: 'I do not miss. I adjourn.',
    bio: 'A magistrate of the Ashen Court. Honoria stands still, takes her time, and ends arguments from sixty metres.',
    moves: {
      strike: ['Citation', 'bolt', 0, 'A long, fast spark; the third in a row Shocks.'],
      heavy: ['Summary Judgment', 'beam', 0, 'A long-charged beam with a visible aim line; devastating at full charge.'],
      signature: ['Arc Fence', 'trap', 12, 'Strings a line of lightning that Shocks whoever crosses it.'],
      tech1: ['Warrant', 'target', 10, 'Marks a distant circle that is struck a moment later.'],
      tech2: ['Ground Out', 'ring', 10, 'A burst around her that throws attackers six metres back.'],
      mobility: ['Recess', 'blink', 10, 'Blinks eight metres after a brief tell.'],
      ultimate: ['Capital Session', 'storm', 0, 'A five-second channel: every enemy she can see is struck once a second.'],
    },
    guard: ['Discharge', 'spark', 'A crackle that pops projectiles and Shocks melee attackers.'],
    passive: ['Standing Order', 'After a second of standing still her heavies charge 30% faster.'],
  }),
  build({
    id: 'miri', name: 'Miri Sandoval', title: 'Loose Thread', school: 'Galecaller', faction: 'Ashen Court', role: 'Skirmisher',
    difficulty: 2, maxHp: 175, element: 'air', colors: [0x7fe3c4, 0xf25f8b, 0xf7f3e8],
    quote: 'Was that yours? Sorry. Was.',
    bio: 'A court pickpocket with ribbons on her wrists. Miri is never where the blow lands and usually has something of yours.',
    moves: {
      strike: ['Paper Cuts', 'slice', 0, 'Three quick slices of air.'],
      heavy: ['Gale Palm', 'palm', 0, 'A charged gust that knocks its target far back.'],
      signature: ['Thermal', 'leap', 6, 'An updraft that lifts her six metres, or launches enemies beside her.'],
      tech1: ['Kite Line', 'buff', 10, 'Lays a lane of wind for five seconds; allies inside move much faster.'],
      tech2: ['Pickpocket', 'pull', 12, 'Yanks enemies in a cone towards her, strips shields and steals some ultimate charge.'],
      mobility: ['Skip', 'dash', 5, 'An air dash with two charges; hold jump to glide.', 2],
      ultimate: ['Kite Season', 'fly', 0, 'Eight seconds of free flight with piercing slices and a landing slam.'],
    },
    guard: ['Sidewind', 'veil', 'Projectiles curve away from her and melee attackers are pushed back.'],
    passive: ['Featherweight', 'Double jump, and 15% more damage while airborne.'],
  }),
  build({
    id: 'tobias', name: 'Tobias Grote', title: 'the Carillon', school: 'Galecaller · sound', faction: 'Concord', role: 'Bruiser',
    difficulty: 2, maxHp: 225, element: 'air', colors: [0xc98b2b, 0x3d5a80, 0xede6d6],
    quote: 'I\'ll ask quietly once.',
    bio: 'The gentlest man on Quire and its loudest. Tobias moves people: off ledges, into walls, out of the way.',
    moves: {
      strike: ['Clapper', 'palm', 0, 'Two palm shockwaves in a short cone.'],
      heavy: ['Toll', 'clap', 0, 'A charged clap that throws everyone in front of him far back.'],
      signature: ['Ring Out', 'orb', 7, 'A slow orb; press again to burst it and launch whoever is near.'],
      tech1: ['Damper', 'dome', 14, 'A dome that robs entering projectiles of most of their speed and damage.'],
      tech2: ['Rally Peal', 'buff', 13, 'Nearby allies gain a shield and shake off Slow, Root and Chill.'],
      mobility: ['Sound Barrier', 'dash', 9, 'A booming dash that shoves aside whoever it passes.'],
      ultimate: ['Grand Peal', 'bell', 0, 'A second under a great bell, then a blast that launches everyone near and levels constructs.'],
    },
    guard: ['Standing Wave', 'shield', 'Deflects projectiles and holds enemies three metres away.'],
    passive: ['Resonance', 'Enemies he throws into terrain take 20 extra damage.'],
  }),
  build({
    id: 'tamsin', name: 'Tamsin Okoro', title: 'the Bottler', school: 'Apothecary', faction: 'Concord', role: 'Trapper',
    difficulty: 2, maxHp: 200, element: 'neutral', colors: [0x8e5bd9, 0x3ec1a1, 0xe8d8b0],
    quote: 'Two for one! Second one\'s in your face.',
    bio: 'Not a Caller at all: a contractor with four elements in jars. Tamsin always has the right answer somewhere in the rack.',
    moves: {
      strike: ['Sling', 'dart', 0, 'An arcing sling pellet with long reach.'],
      heavy: ['Shaken Jar', 'jar', 0, 'Lobs the loaded jar: Tide soaks, Ember burns, Stone roots, Gale launches.'],
      signature: ['Swap', 'counter', 0.3, 'Cycles to the next jar in the rack.'],
      tech1: ['Doorstep', 'trap', 8, 'Plants the loaded jar as a trap; up to two at once.'],
      tech2: ['Tonic', 'tonic', 14, 'Heals over four seconds. Drink it, or throw it to an ally.'],
      mobility: ['Cork Pop', 'leap', 9, 'Pops her seven metres through the air.'],
      ultimate: ['Whole Rack', 'cloud', 0, 'Throws all four jars at once, each bursting in its own circle.'],
    },
    guard: ['Patent Umbrella', 'umbrella', 'A sturdy umbrella that shields her front.'],
    passive: ['Mixer', 'A second, different status on the same target deals 25 extra damage.'],
  }),
  build({
    id: 'ansel', name: 'Ansel Aldane', title: 'the Quiet', school: 'Warden', faction: 'Ashen Court', role: 'Anti-caster',
    difficulty: 2, maxHp: 225, element: 'neutral', colors: [0x6b6f76, 0xd8d2c4, 0x9b2d5e],
    quote: 'Shh. It\'s only the world going still.',
    bio: 'A warden who gave up Calling and took up taking it away. Around Ansel, constructs crumble and techniques simply do not answer.',
    moves: {
      strike: ['Dead Hand', 'palm', 0, 'Three palm strikes; the third strips shields.'],
      heavy: ['Snuff', 'fist', 0, 'A charged lunge that breaks constructs; fully charged it Hushes.'],
      signature: ['Censer', 'pull', 7, 'Throws a chained censer that pulls its target in.'],
      tech1: ['Null Field', 'null', 14, 'A field where projectiles fizzle and constructs crumble.'],
      tech2: ['Counter-Current', 'counter', 10, 'A brief stance that negates one ability and Hushes whoever used it.'],
      mobility: ['Grey Walk', 'blink', 9, 'A burst of speed that passes straight through constructs.'],
      ultimate: ['Dead Calm', 'dome', 0, 'After a second\'s warning every enemy in a wide circle is Hushed, ultimates included.'],
    },
    guard: ['Lead Veil', 'veil', 'Shrugs off most elemental damage, though fists land in full.'],
    passive: ['Stillness', 'Statuses on them end 40% sooner; nothing they do reaches past twelve metres.'],
  }),
];

export const DEMO_ROOM: RoomInfo = { code: 'QUIRE', link: 'https://fourfold.example/?room=QUIRE', isPublic: false };

export const DEMO_ROSTER: RosterRow[] = [
  { id: 1, name: 'Brass Heron', fighterId: 'teo', score: 9, kos: 8, deaths: 3, ping: -1, isHost: true, isBot: false },
  { id: 2, name: 'Salt Kettle', fighterId: 'miri', score: 11, kos: 9, deaths: 4, ping: 38, isHost: false, isBot: false, tag: 'Leader' },
  { id: 3, name: 'Mossy Finch', fighterId: 'ottoline', score: 6, kos: 6, deaths: 5, ping: 64, isHost: false, isBot: false },
  { id: 4, name: 'Quiet Gong', fighterId: 'honoria', score: 5, kos: 5, deaths: 6, ping: 142, isHost: false, isBot: false, tag: 'Second Wind' },
  { id: 5, name: 'Lantern Otter', fighterId: 'tobias', score: 4, kos: 4, deaths: 7, ping: 211, isHost: false, isBot: false },
  { id: 6, name: 'Pebble', fighterId: 'idris', score: 3, kos: 3, deaths: 6, ping: -1, isHost: false, isBot: true, tag: 'Cautious' },
  { id: 7, name: 'Thistle', fighterId: 'oskar', score: 2, kos: 2, deaths: 8, ping: -1, isHost: false, isBot: true, tag: 'Reckless' },
];

export const DEMO_AWARDS: AwardsData = {
  modeName: 'Scramble',
  headline: 'Salt Kettle takes the Scramble',
  highlight: 'Longest launch: 84 m (Lantern Otter → Brass Heron)',
  roomCode: 'QUIRE',
  seconds: 20,
  awards: [
    { playerId: 2, name: 'Salt Kettle', fighterId: 'miri', title: 'Frequent Flyer', stat: '212 m airborne' },
    { playerId: 1, name: 'Brass Heron', fighterId: 'teo', title: 'Slow Roast', stat: '41 s spent setting people on fire', me: true },
    { playerId: 3, name: 'Mossy Finch', fighterId: 'ottoline', title: 'Immovable Object', stat: '0 m knocked back' },
    { playerId: 4, name: 'Quiet Gong', fighterId: 'honoria', title: 'Objection Sustained', stat: '7 beams, 6 on target' },
    { playerId: 5, name: 'Lantern Otter', fighterId: 'tobias', title: 'Gravity\'s Favourite', stat: '6 self ring-outs' },
    { playerId: 6, name: 'Pebble', fighterId: 'idris', title: 'Mole of the Match', stat: '58 s underground' },
    { playerId: 7, name: 'Thistle', fighterId: 'oskar', title: 'Human Popsicle', stat: 'Froze himself twice' },
  ],
  standings: [
    { place: 1, name: 'Salt Kettle', fighterId: 'miri', score: 15, kos: 12, deaths: 5 },
    { place: 2, name: 'Brass Heron', fighterId: 'teo', score: 12, kos: 11, deaths: 4, me: true },
    { place: 3, name: 'Mossy Finch', fighterId: 'ottoline', score: 8, kos: 8, deaths: 6 },
    { place: 4, name: 'Quiet Gong', fighterId: 'honoria', score: 7, kos: 7, deaths: 8 },
    { place: 5, name: 'Lantern Otter', fighterId: 'tobias', score: 5, kos: 5, deaths: 9 },
    { place: 6, name: 'Pebble', fighterId: 'idris', score: 4, kos: 4, deaths: 7 },
    { place: 7, name: 'Thistle', fighterId: 'oskar', score: 2, kos: 2, deaths: 10 },
  ],
};

const INSCRIPTIONS = [
  'Four to sing. One to keep silent. Do not ask which.',
  'We tuned the water first. It was the easiest to persuade.',
  'A bell struck in anger rings the same. Remember that.',
  'The Rest is not broken. The Rest is waiting.',
  'Leave a seed where the road was kind to you.',
  'Stone keeps time. Wind only borrows it.',
  'Count the flues. If there are nine, go home.',
  'What you hear in the Grove is what the Grove kept.',
  'The fen sighs for the ones who rang too early.',
  'Glass remembers the fire. Walk softly.',
  'Low tide shows the way. High tide keeps the secret.',
  'When the lake leaves, do not follow it down alone.',
];
const STONE_PLACES = ['Tuning Green', 'Scale Terraces', 'the Round', 'the Rest', 'Reedcrown', 'Drumhead', 'the Bellows', 'Hush Grove', 'Sighing Fen', 'Kiln Chorus', 'the Tines', 'the Bowl'];
const STONES_FOUND = new Set([0, 1, 2, 4, 5, 9]);

export const DEMO_SONGBOOK: SongbookData = {
  seeds: { found: 17, total: 40 },
  places: [
    { id: 'green', name: 'Tuning Green', region: 'South-west shelf', note: 'The hub: gong, duel ring, lesson stones and the pier.', found: true },
    { id: 'bowl', name: 'The Bowl', region: 'Centre', note: 'A crater lake, deeper than it has any right to be.', found: true },
    { id: 'rest', name: 'The Rest', region: 'Centre', note: 'A ninety-metre basalt needle with a cracked, silent bell.', found: true },
    { id: 'round', name: 'The Round', region: 'Ring road', note: 'The road that circles the lake. Every path meets it.', found: true },
    { id: 'reedcrown', name: 'Reedcrown', region: 'North', note: 'Pale karst pinnacles, Tremolo Falls and the Treble Stair.', found: true },
    { id: 'bellows', name: 'The Bellows', region: 'North-east', note: 'A gorge that breathes out every half minute.', found: false },
    { id: 'kiln', name: 'Kiln Chorus', region: 'East', note: 'Basalt terraces, a lava rift and the Glasswalk bridges.', found: true },
    { id: 'terraces', name: 'Scale Terraces', region: 'South', note: 'Eight stepped pools falling to the sea.', found: true },
    { id: 'fen', name: 'Sighing Fen', region: 'South-east', note: 'A marsh that answers when the wind drops.', found: false },
    { id: 'tines', name: 'The Tines', region: 'Offshore', note: 'Sea stacks reached by a causeway at low tide.', found: false },
    { id: 'drumhead', name: 'Drumhead', region: 'West', note: 'Mesas, canyons, the Knuckles and Half-Cast Quarry.', found: true },
    { id: 'grove', name: 'Hush Grove', region: 'North-west', note: 'Sound does not carry here. Nobody knows why.', found: false },
    { id: 'strings', name: 'The Strings', region: 'Four rivers', note: 'Four rivers running from the lake to the sea.', found: true },
    { id: 'fifth', name: 'The Fifth Voice', region: 'Beneath the Bowl', note: 'A chamber the lake only shows when all four Voices ring.', found: false },
  ],
  voices: [
    { id: 'air', element: 'air', name: 'The High Voice', place: 'Reedcrown', found: true, rung: true },
    { id: 'fire', element: 'fire', name: 'The Bright Voice', place: 'Kiln Chorus', found: true, rung: false },
    { id: 'water', element: 'water', name: 'The Long Voice', place: 'Scale Terraces', found: true, rung: true },
    { id: 'earth', element: 'earth', name: 'The Low Voice', place: 'Drumhead', found: false, rung: false },
  ],
  waystones: INSCRIPTIONS.map((text, i) => ({ id: `w${i + 1}`, index: i + 1, place: STONE_PLACES[i], text, found: STONES_FOUND.has(i) })),
  records: [
    { id: 'launch', label: 'Longest launch', value: '84 m', detail: 'as Tobias, in Scramble', set: true },
    { id: 'air', label: 'Longest flight', value: '31.4 s', detail: 'as Miri, free roam', set: true },
    { id: 'streak', label: 'Best KO streak', value: '6', detail: 'as Teo, in Scramble', set: true },
    { id: 'ledge', label: 'Ledgefall wins', value: '9', detail: 'most as Ottoline', set: true },
    { id: 'turns', label: 'Turns in one match', value: '11', detail: 'as Ansel, in Duel Ring', set: true },
    { id: 'lantern', label: 'Last Lantern', value: 'Wave 7', detail: 'with three friends', set: true },
    { id: 'colossus', label: 'Longest as Colossus', value: '', set: false },
    { id: 'reaction', label: 'Reactions in one match', value: '23', detail: 'as Tamsin, in Scramble', set: true },
    { id: 'round', label: 'Lap of the Round', value: '', set: false },
  ],
};
