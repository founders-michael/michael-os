import type { PresenceState } from "@/lib/ai/assistant-presence";

/**
 * Michael's mascot: the smiling chat-bubble bot, recoloured to the logo's
 * greens and the theme mint. `public/michael-bot-dark.png` and
 * `-light.png` hold its nine frames side by side (the light one a deeper
 * green, so the antenna still reads on white); `michael.css` plays them.
 *
 * It greets; it does not report. It plays only while Michael is idle or
 * listening, the states in which a smile is true, and otherwise holds its
 * first frame, so it never suggests work that is not happening. What Michael
 * is doing stays the orb's job (`MichaelPresence`). Under
 * `prefers-reduced-motion` it holds still. Always decorative: whoever renders
 * it supplies the words.
 */
export default function MichaelMascot({ state, className = "" }: { state: PresenceState; className?: string }) {
  const playing = state === "idle" || state === "listening";
  return <span className={`m-mascot ${className}`.trim()} data-playing={playing ? "true" : "false"} aria-hidden="true" />;
}
