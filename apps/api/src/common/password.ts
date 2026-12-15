import argon2 from 'argon2';

// OWASP's minimum for argon2id: 19 MiB, 2 passes, 1 lane. argon2's defaults
// (64 MiB, 3 passes, 4 lanes) took 2.2 s per login on the free 0.1 CPU instance.
export const PASSWORD_HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19 * 1024,
  timeCost: 2,
  parallelism: 1,
} as const;

export const hashPassword = (password: string) =>
  argon2.hash(password, PASSWORD_HASH_OPTIONS);

/** Checks a password against a hash made with any argon2 settings. */
export const verifyPassword = (hash: string, password: string) =>
  argon2.verify(hash, password);

/** True when a hash was made with other settings, so it is replaced on login. */
export const needsNewHash = (hash: string) =>
  argon2.needsRehash(hash, PASSWORD_HASH_OPTIONS);
