/**
 * Who books on this phone: the name, phone number and email given the first
 * time, so the next booking only asks to confirm them. Kept on the phone
 * only; the server keeps what each booking was made with.
 */
export interface Me { name: string; phone: string; email: string }

const KEY = "plnt_me";

export function readMe(): Me | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    return v && typeof v.name === "string" && typeof v.phone === "string" ? { email: "", ...v } : null;
  } catch {
    return null;
  }
}

export function writeMe(me: Me): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(me));
  } catch {
    // Asked again next time, then.
  }
}
