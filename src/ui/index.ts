// Public entry of the 2D interface.
//
//   const ui = new GameUi(document.getElementById('ui')!, { settings, input });
//   ui.setFighters(defs, settings.get('lastFighter'));
//   ui.show('title');
//   ui.on('play', ({ how, name, code }) => …);
//   // every frame:
//   ui.setHud(state); ui.setNameplates(plates); ui.update(dt);
//   input.uiCapture = ui.capturesInput;
//   if (ui.wantsPointer) input.exitLock();

export { GameUi } from './ui';
export * from './api';
export { ELEMENT_COLOR, fighterEmblem, fighterTextColor, gameEmblem } from './emblem';
export { abilityIcon, statusIcon, uiIcon } from './icons';
export { renderResultCard } from './resultcard';
