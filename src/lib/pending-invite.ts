// Remembers the invitation being accepted while the person signs up or in, so that the token doesn't travel through
// page URLs, Google sign-in or the server's logs. The return path is then simply "/invite".
const KEY = "pending-invite";

export function savePendingInvite(token: string) {
  localStorage.setItem(KEY, token);
}

export function getPendingInvite(): string | null {
  return localStorage.getItem(KEY);
}

export function clearPendingInvite() {
  localStorage.removeItem(KEY);
}
