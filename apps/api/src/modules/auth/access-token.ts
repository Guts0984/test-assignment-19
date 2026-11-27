import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

const claimsSchema = z.object({
  sub: z.string().regex(/^\d+$/),
  sid: z.number().int().positive(),
});

export interface AccessClaims {
  readonly userId: bigint;
  readonly sessionId: bigint;
}

export interface AccessTokens {
  readonly sign: (claims: AccessClaims, now: Date) => Promise<string>;
  /** Null for anything but a well signed, unexpired token of ours. */
  readonly verify: (token: string, now: Date) => Promise<AccessClaims | null>;
}

export const createAccessTokens = (secret: string, ttlSeconds: number): AccessTokens => {
  const key = new TextEncoder().encode(secret);
  return {
    sign: ({ userId, sessionId }, now) => {
      const issued = Math.floor(now.getTime() / 1000);
      return new SignJWT({ sid: Number(sessionId) })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(String(userId))
        .setIssuedAt(issued)
        .setExpirationTime(issued + ttlSeconds)
        .sign(key);
    },
    verify: async (token, now) => {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          currentDate: now,
          requiredClaims: ['exp', 'sub'],
        });
        const claims = claimsSchema.safeParse(payload);
        if (!claims.success) return null;
        return { userId: BigInt(claims.data.sub), sessionId: BigInt(claims.data.sid) };
      } catch {
        return null;
      }
    },
  };
};
