import React from "react";
import { motion } from "motion/react";
import heroLogoArt from "../assets/images/awenet_hero_mesh_1797702336195.jpg";
import { buildAppIconDataUrl, type AppIconConfig } from "../core/appIconEngine";

export function AwenetAnimatedLogo({
  size = "md",
  showWordmark = false,
  brandTitle = "AWENET",
  badgeText = "NET",
  iconConfig,
  wordmarkClassName = "text-[#F3F7FC]",
  badgeClassName = "border-[#DFC07A]/40 bg-[#DFC07A]/15 text-[#DFC07A]",
  className = ""
}: {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  brandTitle?: string;
  badgeText?: string;
  iconConfig?: AppIconConfig | null;
  wordmarkClassName?: string;
  badgeClassName?: string;
  className?: string;
}) {
  const dim =
    size === "sm"
      ? "h-8 w-8 rounded-lg"
      : size === "lg"
        ? "h-12 w-12 rounded-2xl"
        : "h-9 w-9 rounded-xl";

  const useDynamicSvg = Boolean(
    iconConfig && (iconConfig.variant !== "default" || iconConfig.symbol !== "mesh")
  );
  const dynamicSrc = useDynamicSvg && iconConfig ? buildAppIconDataUrl(iconConfig) : heroLogoArt;

  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <motion.span
        whileHover={{ scale: 1.07, rotate: 4 }}
        transition={{ type: "spring", stiffness: 320, damping: 20 }}
        style={
          useDynamicSvg && iconConfig
            ? {
                borderColor: `${iconConfig.colorA}88`,
                boxShadow: `0 0 18px ${iconConfig.colorA}38`
              }
            : undefined
        }
        className={`aw-logo-frame relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-[#DFC07A]/55 bg-[#0A0F16] shadow-[0_0_20px_rgba(223,192,122,0.28)] ${dim}`}
      >
        <img
          src={dynamicSrc}
          alt={brandTitle}
          referrerPolicy="no-referrer"
          className="aw-logo-artwork h-full w-full object-cover"
        />
        <span className="aw-logo-orbit pointer-events-none absolute inset-0" aria-hidden="true" />
        <span className="aw-logo-shimmer pointer-events-none absolute inset-0" aria-hidden="true" />
      </motion.span>
      {showWordmark && (
        <span className="flex items-center gap-1.5">
          <span className={`font-display text-base font-bold tracking-[0.14em] ${wordmarkClassName}`}>
            {brandTitle}
          </span>
          {badgeText && (
            <span className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wider ${badgeClassName}`}>
              {badgeText}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
