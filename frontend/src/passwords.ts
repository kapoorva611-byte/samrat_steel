export const MIN_PERSONAL_PASSWORD_LENGTH = 6;
export const MIN_TEMPORARY_PASSWORD_LENGTH = 10;

const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";

// Exclude look-alike characters so a temporary password is easier to read aloud.
export function generatePassword(length = 12) {
  const values = crypto.getRandomValues(new Uint32Array(length));
  return Array.from(values, (value) => alphabet[value % alphabet.length]).join("");
}
