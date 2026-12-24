// Bots: brains that play any fighter kit from its definitions, on the host,
// inside the same simulation as the players.
//
//   const bots = createBotDriver(sim);            // what the match layer uses
//   bots.add(fighterId, seed); … bots.update(dt); // once per tick, before sim.step
//
// or, with more control:
//
//   const mgr = new BotManager(sim, { seed, skill: 0.5 });
//   const brain = mgr.add(fighterId, { temperament: 'kiter', skill: 0.7 });
//   brain.setGoal({ kind: 'defend', pos, radius: 12 });
//   mgr.update(dt);

export { BotBrain, DUMMY_ID, THINK_TICKS } from './brain';
export { BotManager, createBotDriver, TEMPERAMENT_LABELS, type BotAddOptions, type BotManagerOptions } from './manager';
export { BOT_NAMES } from './names';
export { TEMPERAMENTS, type BotDebug, type BotGoal, type BotOptions, type BotState, type Temperament } from './types';
export { kitInfo, type KitInfo, type SlotInfo } from './kit';
export { skillParams, type SkillParams } from './persona';
