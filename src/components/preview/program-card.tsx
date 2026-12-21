/*
  Copies the "Programs we run in-house" section of the public /corporate-training page.
  From lg the cards form a vertical stack. With a fine pointer, one card is open at a time:
  a closed card shows its title and summary along its bottom edge.
  The open card grows: its title and course overview move to the top left, its training outline to the top right,
  and its Inquire button to the bottom right.
  Below lg, or without a fine pointer, every card stays open, and below lg the cards form a horizontal rail.
*/
import { cn } from "cn";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import { Missing, PreviewImage } from "@/components/preview/placeholder";
import { PROGRAMS_SECTION } from "@/components/preview/sample-content";
import type { ProgramPreviewModel } from "@/features/preview/model";
import { toObjectPosition } from "@/features/shared/image-focus";

const STACK_QUERY = "(min-width: 1024px)";
const FINE_POINTER_QUERY = "(pointer: fine)";
const CARD_TRANSITION_MS = 420;
const EASE = "ease-[cubic-bezier(0.33,1,0.68,1)]";
const REVEAL_TRANSITION = `grid transition-[grid-template-rows,opacity] duration-[420ms] ${EASE} motion-reduce:transition-none`;
const STAGGER_OFFSETS = ["lg:mr-[7%] lg:w-[93%]", "lg:ml-[7%] lg:w-[93%]"];

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia(query);
    setMatches(mediaQuery.matches);

    const onChange = () => setMatches(mediaQuery.matches);
    mediaQuery.addEventListener("change", onChange);
    return () => mediaQuery.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

function Reveal({ isShown, className, children }: { isShown: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={cn(REVEAL_TRANSITION, isShown ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
      <div className={cn("min-h-0 overflow-hidden", className)}>{children}</div>
    </div>
  );
}

function CourseOverview({ model }: { model: ProgramPreviewModel }) {
  return (
    <p className="text-sm leading-relaxed text-white/90 xl:text-base">
      {model.overview ?? <Missing className="text-white">Add a course overview</Missing>}
    </p>
  );
}

function TrainingOutline({ model }: { model: ProgramPreviewModel }) {
  return (
    <>
      <p className="text-sm font-semibold text-white">Training outline</p>
      {model.usefulFor.length > 0 ? (
        <ul className="mt-2 space-y-1.5">
          {model.usefulFor.map((item, index) => (
            <li key={index} className="flex gap-2.5 text-sm leading-snug text-white/90">
              <Check className="mt-0.5 size-4 shrink-0 text-white/70" />
              {item}
            </li>
          ))}
        </ul>
      ) : (
        <Missing className="mt-2 text-white">Add a Training Outline item</Missing>
      )}
    </>
  );
}

function InquireButton() {
  return (
    <div className="flex justify-end">
      <span className="relative isolate inline-flex shrink-0 items-center gap-2 overflow-hidden rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-brand-foreground shadow-lg shadow-black/25">
        Inquire
        <ArrowRight className="size-4" />
      </span>
    </div>
  );
}

/* From lg, a spacer that grows pushes the content after it down, and its transition slides that content. */
function Spacer({ grows }: { grows: boolean }) {
  return (
    <div
      aria-hidden
      className={cn(
        `hidden basis-0 transition-[flex-grow] duration-[420ms] ${EASE} motion-reduce:transition-none lg:block`,
        grows ? "grow" : "grow-0"
      )}
    />
  );
}

type ProgramCardProps = {
  model: ProgramPreviewModel;
  index: number;
  isInteractive: boolean;
  isOpen: boolean;
  onOpen: () => void;
};

export function ProgramCard({ model, index, isInteractive, isOpen, onOpen }: ProgramCardProps) {
  const showsDetail = !isInteractive || isOpen;
  const title = model.title ?? <Missing>Add a title</Missing>;

  return (
    <div
      className={cn(
        "group relative isolate flex min-h-[28rem] w-[78vw] max-w-96 shrink-0 snap-start scroll-mt-[calc(var(--nav-h)+1rem)] flex-col justify-end overflow-hidden rounded-3xl lg:w-auto lg:max-w-none lg:shrink",
        `transition-[min-height] duration-[420ms] ${EASE} motion-reduce:transition-none`,
        showsDetail ? "lg:min-h-[27rem]" : "lg:min-h-[11.5rem]",
        STAGGER_OFFSETS[index % STAGGER_OFFSETS.length]
      )}
      onMouseEnter={() => isInteractive && onOpen()}
    >
      <PreviewImage
        image={model.image}
        objectPosition={toObjectPosition(model.imageFocus)}
        missingLabel="Add a card image"
        className="absolute inset-0 -z-10 size-full transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none"
      />
      <div
        className={cn(
          "absolute inset-0 -z-10 bg-linear-to-t transition-colors duration-300",
          showsDetail ? "from-black/60 via-black/28 to-black/8" : "from-black/65 via-black/35 to-black/15"
        )}
      />
      <div
        className={cn(
          "absolute inset-0 -z-10 bg-black/30 transition-opacity duration-300 motion-reduce:transition-none",
          showsDetail ? "opacity-100" : "opacity-0"
        )}
      />
      {isInteractive && (
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={`${model.title ?? "Program"}: course overview and training outline`}
          className="absolute inset-0 z-10 cursor-pointer rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-inset"
          onClick={onOpen}
          onFocus={onOpen}
        />
      )}
      <div className="pointer-events-none relative z-20 flex flex-col gap-4 p-5 sm:p-6 lg:flex-1 lg:flex-row lg:gap-8 lg:p-8 xl:gap-12">
        <div className="flex min-w-0 flex-col lg:flex-1">
          <Spacer grows={!showsDetail} />
          <h3
            className={cn(
              "text-xl leading-tight tracking-[-0.01em] text-balance text-white lg:text-[1.65rem]",
              isInteractive
                ? "font-semibold"
                : "mx-auto mb-2 max-w-[15.5rem] text-center font-extrabold lg:mx-0 lg:mb-0 lg:max-w-none lg:text-left"
            )}
          >
            {title}
          </h3>
          <Reveal isShown={showsDetail}>
            <div className="pt-4">
              <CourseOverview model={model} />
            </div>
          </Reveal>
        </div>
        <div className="flex w-full flex-col lg:max-w-sm">
          <Spacer grows={!showsDetail} />
          {isInteractive && (
            <Reveal isShown={!isOpen}>
              <p className="text-right text-sm leading-relaxed text-white/85 xl:text-base">
                {model.summary ?? <Missing>Add a summary</Missing>}
              </p>
            </Reveal>
          )}
          <Reveal isShown={showsDetail}>
            <TrainingOutline model={model} />
          </Reveal>
          <Spacer grows={showsDetail} />
          <Reveal isShown={showsDetail}>
            <div className="pt-5">
              <InquireButton />
            </div>
          </Reveal>
        </div>
      </div>
    </div>
  );
}

function useScrollEdges(railRef: RefObject<HTMLDivElement | null>) {
  const [edges, setEdges] = useState({ isAtStart: true, isAtEnd: false });

  const updateEdges = () => {
    const rail = railRef.current;
    if (!rail) return;

    setEdges({
      isAtStart: rail.scrollLeft <= 1,
      isAtEnd: rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1
    });
  };

  return { edges, updateEdges };
}

type ProgramSectionPreviewProps = {
  cards: ProgramPreviewModel[];
  editedIndex: number;
};

/* The section with its heading, intro and cards, with the edited card open and in view. */
export function ProgramSectionPreview({ cards, editedIndex }: ProgramSectionPreviewProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const isStacked = useMediaQuery(STACK_QUERY);
  const hasFinePointer = useMediaQuery(FINE_POINTER_QUERY);
  const isInteractive = isStacked && hasFinePointer;
  const [openIndex, setOpenIndex] = useState(editedIndex);
  const { edges, updateEdges } = useScrollEdges(railRef);

  useEffect(() => setOpenIndex(editedIndex), [editedIndex]);

  useEffect(() => {
    const rail = railRef.current;
    const firstCard = rail?.children[0];
    const editedCard = rail?.children[editedIndex];
    if (!rail || !(firstCard instanceof HTMLElement) || !(editedCard instanceof HTMLElement)) return;

    if (isStacked) {
      const scrollToEditedCard = () => editedCard.scrollIntoView({ block: "start" });
      scrollToEditedCard();

      /* The other cards collapse with a transition when hover turns on, which moves the edited card. */
      const timer = window.setTimeout(scrollToEditedCard, CARD_TRANSITION_MS);
      return () => window.clearTimeout(timer);
    }

    rail.scrollTo({ left: editedCard.offsetLeft - firstCard.offsetLeft });
  }, [editedIndex, isStacked, isInteractive]);

  const scrollByCard = (direction: 1 | -1) => {
    const rail = railRef.current;
    const firstCard = rail?.firstElementChild;
    if (!rail || !(firstCard instanceof HTMLElement)) return;

    const gap = parseFloat(getComputedStyle(rail).columnGap) || 0;
    rail.scrollBy({ left: direction * (firstCard.offsetWidth + gap), behavior: "smooth" });
  };

  return (
    <section className="bg-muted/40 py-24 lg:py-36">
      <div className="mx-auto w-full max-w-7xl px-6 sm:px-8">
        <div className="max-w-2xl">
          <h2 className="font-display text-[2.5rem] leading-[1.05] tracking-[-0.02em] lg:text-[3.5rem]">
            Programs <span className="text-brand">we run in-house</span>
          </h2>
          <p className="mt-5 text-lg leading-relaxed text-muted-foreground">
            {PROGRAMS_SECTION.intro}
            {isInteractive && ` ${PROGRAMS_SECTION.hoverHint}`}
          </p>
        </div>
        <div
          ref={railRef}
          onScroll={updateEdges}
          className="no-scrollbar -mx-6 mt-12 flex snap-x snap-mandatory scroll-px-6 gap-3 overflow-x-auto px-6 pb-1 sm:-mx-8 sm:scroll-px-8 sm:px-8 lg:mx-0 lg:snap-none lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0"
        >
          {cards.map((card, index) => (
            <ProgramCard
              key={index}
              model={card}
              index={index}
              isInteractive={isInteractive}
              isOpen={openIndex === index}
              onOpen={() => setOpenIndex(index)}
            />
          ))}
        </div>
        <div className="mt-5 flex items-center justify-end gap-2.5 lg:hidden">
          <span className="mr-auto text-sm text-muted-foreground">More programs</span>
          <ScrollButton label="Previous programs" isDisabled={edges.isAtStart} onClick={() => scrollByCard(-1)}>
            <ArrowLeft className="size-5" />
          </ScrollButton>
          <ScrollButton label="Next programs" isDisabled={edges.isAtEnd} onClick={() => scrollByCard(1)}>
            <ArrowRight className="size-5" />
          </ScrollButton>
        </div>
      </div>
    </section>
  );
}

type ScrollButtonProps = {
  label: string;
  isDisabled: boolean;
  onClick: () => void;
  children: ReactNode;
};

function ScrollButton({ label, isDisabled, onClick, children }: ScrollButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={isDisabled}
      onClick={onClick}
      className="flex size-11 items-center justify-center rounded-full border border-border/80 text-foreground transition-colors hover:border-foreground hover:bg-foreground hover:text-background disabled:cursor-default disabled:opacity-25 disabled:hover:border-border/80 disabled:hover:bg-transparent disabled:hover:text-foreground"
    >
      {children}
    </button>
  );
}
