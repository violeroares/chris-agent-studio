import { z } from 'zod';

export const PROFILE_GET_METHOD = 'profile.get';
export const PROFILE_SET_METHOD = 'profile.set';
export const PROFILE_PICK_AVATAR_METHOD = 'profile.pickAvatar';
export const PROFILE_REMOVE_AVATAR_METHOD = 'profile.removeAvatar';

/** Who the person is, for the interface only: none of it is sent to a model. */
export const userProfileSchema = z
  .object({
    fullName: z.string().max(120),
    preferredName: z.string().max(60),
    /** Greet by name on the home screen. */
    greeting: z.boolean(),
  })
  .strict();
export type UserProfile = z.infer<typeof userProfileSchema>;

export const EMPTY_PROFILE: UserProfile = { fullName: '', preferredName: '', greeting: true };

/** The preferred name, else the full one; null when neither was given. */
export function displayName(profile: UserProfile): string | null {
  return profile.preferredName.trim() || profile.fullName.trim() || null;
}

export const profileGetParamsSchema = z.object({}).strict();
export const profileSetParamsSchema = userProfileSchema;
/** `avatar` is the stored thumbnail as a data URL; never a path. */
export const profileResultSchema = z.object({
  profile: userProfileSchema,
  avatar: z.string().startsWith('data:image/png;base64,').nullable(),
});
export type ProfileResult = z.infer<typeof profileResultSchema>;
