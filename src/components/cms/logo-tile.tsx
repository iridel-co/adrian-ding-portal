import { ImageIcon } from "lucide-react";
import { cn } from "cn";

type LogoTileProps = {
  logo: { url: string; alt: string } | null;
  /* sm for table rows; lg for the editor preview at logo wall size. */
  size: "sm" | "lg";
};

/* A logo scaled to fit a fixed light tile, so transparent logos stay visible in dark mode. */
export function LogoTile({ logo, size }: LogoTileProps) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md border bg-white",
        size === "sm" ? "h-10 w-16 p-1.5 sm:w-24" : "h-20 w-40 p-3"
      )}
    >
      {logo ? (
        <img src={logo.url} alt={logo.alt} className="max-h-full max-w-full object-contain" />
      ) : (
        <ImageIcon className={cn("text-neutral-400", size === "sm" ? "size-4" : "size-6")} aria-label="No logo" />
      )}
    </div>
  );
}
