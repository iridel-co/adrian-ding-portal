import { ImageIcon } from "lucide-react";
import { cn } from "cn";

type LogoTileProps = {
  logo: { url: string; alt: string } | null;
  /* xs for pickers and chips; sm for table rows; lg for the editor preview at logo wall size. */
  size: "xs" | "sm" | "lg";
};

const TILE_SIZES = {
  xs: "h-6 w-10 rounded-sm p-0.5",
  sm: "h-10 w-16 p-1.5 sm:w-24",
  lg: "h-20 w-40 p-3"
};

const ICON_SIZES = { xs: "size-3", sm: "size-4", lg: "size-6" };

/* A logo scaled to fit a fixed light tile, so transparent logos stay visible in dark mode. */
export function LogoTile({ logo, size }: LogoTileProps) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md border bg-white",
        TILE_SIZES[size]
      )}
    >
      {logo ? (
        <img src={logo.url} alt={logo.alt} className="max-h-full max-w-full object-contain" />
      ) : (
        <ImageIcon className={cn("text-neutral-400", ICON_SIZES[size])} aria-label="No logo" />
      )}
    </div>
  );
}
