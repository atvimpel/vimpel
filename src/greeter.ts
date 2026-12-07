
import { CFG } from "./theme.ts";

const cache: { bucket: number | null; text: string } = { bucket: null, text: "" };

const pick = (...xs: string[]) => xs[Math.floor(Math.random() * xs.length)];

export function ocGreeting(now?: Date): string {
  const hour = (now ?? new Date()).getHours();
  const bucket = Math.floor(hour / 2) + (hour === 17 ? 100 : 0);
  if (cache.bucket === bucket) return cache.text;

  const user = process.env.USER || process.env.LOGNAME || process.env.USERNAME || "you";
  let greet: string;
  if (hour < 2) greet = pick("Midnight oil burning", "Late night grind", "Still awake", "More cough medicine in my soda lime");
  else if (hour < 4) greet = pick("Deep night", "Still awake", "Ghost hour", "Up, down");
  else if (hour < 6) greet = pick("Early bird", "You're watching sport", "Pre-dawn productivity", "Dawn is coming", "Strategy and technique, ten-ten");
  else if (hour < 8) greet = pick("Good morning", "Rise and shine", "First light", "2194 be the home, be the best");
  else if (hour < 10) greet = pick("Morning hustle", "Coffee mode", "Start your engines", "I'm in it");
  else if (hour < 12) greet = pick("Late morning", "Peak focus", "It's brunch time", "Reach the final level, reach the final level");
  else if (hour < 14) greet = pick("High noon", "Mid-day break", "Good afternoon", "Icey, icey");
  else if (hour < 16) greet = pick("Afternoon slump", "Powering through", "Stay steady", "Kicking, kicking");
  else if (hour < 18) greet = hour === 17
    ? pick("17:00 sharp", "It's happy hour", "Nearly there", "New stylist, I don't do repeats", "Sunset approaching", "Golden hour coding", "Winding down work", "When I get home")
    : pick("Sunset approaching", "Golden hour coding", "Winding down work", "When I get home");
  else if (hour < 20) greet = pick("Good evening", "Twilight", "Dusk", "I got money, I'm knee deep");
  else if (hour < 22) greet = pick("Night mode", "Relaxing time", "Stars are out", "And I'll be more than you ever could dream of");
  else greet = pick("Late evening", "Final tasks", "Get ready for bed", "Sleep");
  const line1 = `${greet}, ${user}`;
  const d = now ?? new Date();
  const clock = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const line2 = `${CFG.brand} • vui-xl26 • ${clock}`;
  const line3 = "esc interrupt • / commands • ctrl+c exit";
  cache.bucket = bucket;
  cache.text = [line1, line2, line3].join("\n");
  return cache.text;
}

export function ocGreeterBlock(now?: Date): string {
  return ocGreeting(now)
    .split("\n")
    .map((l, i) => (i === 0 ? `\x1b[1m${l}\x1b[22m` : `\x1b[2m${l}\x1b[22m`))
    .join("\n");
}

