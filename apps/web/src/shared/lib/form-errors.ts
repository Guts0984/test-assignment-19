import { isApiFailure } from '../api/fetcher';

export interface FieldErrors {
  /** Messages for named form fields. */
  readonly fields: Readonly<Record<string, string>>;
  /** A message for the form as a whole, when no field explains the failure. */
  readonly form: string | null;
}

/** Codes that concern one field even when the server names none. */
const FIELD_OF_CODE: Readonly<Record<string, string>> = {
  USERNAME_TAKEN: 'username',
  INVALID_CREDENTIALS: 'password',
};

export const errorText = (error: unknown): string => {
  if (!isApiFailure(error)) return 'No connection. Check your network and try again.';
  const wait = error.error.retryAfterSeconds;
  return wait ? `${error.error.message} (wait ${wait} s)` : error.error.message;
};

/** Maps a failed request onto the fields of a form. */
export const formErrors = (error: unknown, known: readonly string[]): FieldErrors => {
  if (!isApiFailure(error)) return { fields: {}, form: errorText(error) };
  const named = Object.entries(error.error.fields ?? {}).filter(([name]) => known.includes(name));
  const implied = FIELD_OF_CODE[error.error.code];
  if (named.length > 0) return { fields: Object.fromEntries(named), form: null };
  if (implied && known.includes(implied)) {
    return { fields: { [implied]: error.error.message }, form: null };
  }
  return { fields: {}, form: errorText(error) };
};
