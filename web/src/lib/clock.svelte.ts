// One shared "now" for uptimes and "5 minutes ago", so a page full of services needs one timer.
export const clock = $state({ now: Date.now() });

if (typeof window !== "undefined") setInterval(() => (clock.now = Date.now()), 5000);
