/**
 * Page containers. Phones (< 768 px) keep their old widths; tablets get 32 px sides; desktops 48 px
 * sides and 1360 px of content (1600 px from 1920 px wide).
 */
const WIDE = "md:max-w-none md:px-8 lg:max-w-[1456px] lg:px-12 3xl:max-w-[1696px]";

/** Pages that were a single ~560 px column on phones (wallet, ledger). */
export const PAGE_NARROW = `mx-auto w-full max-w-[560px] px-5 ${WIDE}`;

/** Pages that already used the full phone width (Position view, Watch room). */
export const PAGE = `mx-auto w-full px-5 ${WIDE}`;
