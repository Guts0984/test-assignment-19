import type { ErrorCode } from '../errors/codes';
import { err, ok, type Result } from '../result/result';

export const ROLES = ['owner', 'admin', 'member'] as const;
export type Role = (typeof ROLES)[number];

export type Permission = Result<true, ErrorCode>;

export const allowed: Permission = ok(true);
export const denied = (code: ErrorCode = 'NOT_ALLOWED'): Permission => err(code);

export const isModeratorRole = (role: Role): boolean => role !== 'member';
