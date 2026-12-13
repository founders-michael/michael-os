import type { CSSProperties, Ref } from "react";
import type { PresenceMotion } from "@/components/michael/presence-motion";

export type OrbSize = "sm" | "md" | "lg" | "xl";

/**
 * Sizes are set in `michael.css` by `data-size` (20, 34, 64 and 136px), not
 * inline, so a layout can resize an orb responsively — Home shrinks its hero
 * orb on a phone. That is the footprint; the bot is drawn at 1.45× it so its
 * body fills it, and the glow, rings and dots extend past it.
 */

/**
 * Michael's figure — markup only. The body is his bot: the nine frames of
 * `public/michael-bot-{dark,light}.png` (`-hd` at the largest size), the
 * recoloured chatbot in the logo's greens. Around it, the aura, rings and
 * orbiting dots carry the state. `MichaelPresence` decides which motion it
 * plays and when it pauses; this component just draws one row of
 * `PRESENCE_MOTION`. It is always decorative: whoever renders it supplies the
 * accessible name.
 */
export default function MichaelOrb({ motion, size, paused = false, className = "", ref }: {
  motion: PresenceMotion;
  size: OrbSize;
  paused?: boolean;
  className?: string;
  ref?: Ref<HTMLSpanElement>;
}) {
  const style = {
    "--mo-core-s": `${motion.coreSeconds}s`,
    "--mo-ring-s": `${motion.ringSeconds}s`,
    "--mo-glow": motion.glow,
  } as CSSProperties;

  return (
    <span
      ref={ref}
      className={`michael-orb ${className}`.trim()}
      data-size={size}
      data-tone={motion.tone}
      data-core={motion.core}
      data-ring={motion.ring}
      data-frames={motion.frames}
      data-orbit={motion.orbit && size !== "sm" ? "on" : "off"}
      data-paused={paused ? "true" : "false"}
      style={style}
      aria-hidden="true"
    >
      <span className="mo-aura" />
      <span className="mo-ring" />
      <span className="mo-ring mo-ring-late" />
      <span className="mo-core"><span className="mo-bot"><i /></span></span>
      {size !== "sm" && <span className="mo-orbit"><i /><i /><i /></span>}
    </span>
  );
}
