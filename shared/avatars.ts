/**
 * Profile pictures: a tree in a circle, on the player's colour.
 *
 * Players pick one of these built-in trees instead of uploading a photo: nothing to store, no
 * third-party images, and no way to upload an adult picture (the clean-language rule applies to
 * pictures too). The server only accepts these ids; the drawings are in client/src/components/Avatar.tsx.
 */
export const AVATARS = [
  'oak', 'pine', 'palm', 'cactus', 'birch', 'blossom', 'autumn', 'snowpine', 'baobab', 'bonsai', 'willow', 'cypress',
] as const;

export type AvatarId = (typeof AVATARS)[number];

export const DEFAULT_AVATAR: AvatarId = 'oak';

export function isAvatar(v: unknown): v is AvatarId {
  return typeof v === 'string' && (AVATARS as readonly string[]).includes(v);
}

/** A new player's first tree, derived from their wallet address (changeable on the profile page). */
export function avatarFor(seed: number): AvatarId {
  return AVATARS[Math.abs(seed) % AVATARS.length];
}
