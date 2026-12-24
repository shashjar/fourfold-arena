// Fighters' bodies: third-person avatars, name plates and the first-person arms.

export { Avatar, type AvatarOptions } from './avatar';
export { Nameplate, type NameplateOptions } from './nameplate';
export { defaultMaterialFactory } from './materials';
export { LOOK_IDS, lookKey } from './looks';
export { POSE_IDS } from './actions';
export { EMOTE_COUNT, EMOTE_NAMES } from './stances';
export { createAvatarState, createFpState, statusBits } from './types';
export type { ActionPhaseName, AvatarDef, AvatarState, FpState, HitWeightName, MaterialFactory, MaterialOpts, Vec3Like } from './types';
export { FirstPersonRig, type FirstPersonOptions } from './firstperson';
